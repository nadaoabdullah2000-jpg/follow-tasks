import { initializeApp } from "https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-firestore.js";
import {
  getMessaging,
  isSupported,
  onRegistered,
  register,
  unregister
} from "https://www.gstatic.com/firebasejs/13.4.0/firebase-messaging.js";
import {
  carryForwardTask,
  formatWeek,
  friendlyDate,
  motivationalLine,
  shiftWeek,
  sortTasks,
  summarize,
  weekStartKey
} from "./domain.js";

const $ = id => document.getElementById(id);
const appSettings = globalThis.FOLLOW_TASKS_CONFIG || {};
const config = appSettings.firebase || {};
const vapidKey = appSettings.vapidKey || "";
const placeholderConfig = ["apiKey", "authDomain", "projectId", "appId"].some(key =>
  !config[key] || config[key].startsWith("YOUR_")
);
const authView = $("auth-view");
const appView = $("app-view");
const loginForm = $("login-form");
const authStatus = $("auth-status");
const setupNotice = $("setup-notice");
let currentWeek = weekStartKey();
const locale = navigator.language || "en";

let auth;
let db;
let firebaseApp;
let currentUser = null;
let member = null;
let role = null;
let managerUid = null;
let employeeUid = null;
let tasks = [];
let notifications = [];
let activeWeek = currentWeek;
let reviewOnly = false;
let firstTaskSnapshot = true;
let firstNotificationSnapshot = true;
let taskUnsubscribe = null;
let notificationUnsubscribe = null;
let commentUnsubscribe = null;
let selectedTask = null;
let toastSequence = 0;
let pushEnabled = false;
let serviceWorkerRegistrationPromise = Promise.resolve(null);

const statusNames = {
  not_started: "Not started",
  in_progress: "In progress",
  completed: "Completed",
  blocked: "Blocked"
};
const priorityNames = { high: "High", medium: "Medium", low: "Low" };

function showAuthMessage(message, isError = true) {
  authStatus.textContent = message;
  authStatus.style.color = isError ? "var(--red)" : "var(--mint)";
}

function showToast(message, isError = false) {
  const toast = document.createElement("div");
  toast.className = `toast${isError ? " error" : ""}`;
  toast.textContent = message;
  toast.dataset.toastId = String(++toastSequence);
  $("toast-region").append(toast);
  window.setTimeout(() => toast.remove(), 4200);
}

function setBusy(form, busy, submitLabel) {
  const button = form.querySelector('button[type="submit"]');
  if (!button) return;
  button.disabled = busy;
  if (submitLabel) button.querySelector("span").textContent = submitLabel;
}

function readableError(error) {
  const messages = {
    "auth/invalid-credential": "That email and password don’t match.",
    "auth/user-disabled": "This account has been disabled.",
    "auth/too-many-requests": "Too many sign-in attempts. Try again in a little while.",
    "permission-denied": "Your account doesn’t have permission for that action."
  };
  return messages[error.code] || error.message || "Something went wrong. Please try again.";
}

function configIsReady() {
  return !placeholderConfig;
}

if (!configIsReady()) {
  setupNotice.hidden = false;
  loginForm.querySelectorAll("input, button").forEach(control => { control.disabled = true; });
  showAuthMessage("Firebase setup is needed before anyone can sign in.", false);
} else {
  firebaseApp = initializeApp(config);
  auth = getAuth(firebaseApp);
  db = getFirestore(firebaseApp);
  onAuthStateChanged(auth, user => {
    if (user) {
      enterWorkspace(user).catch(error => {
        showAuthMessage(readableError(error));
        showView("auth");
      });
    } else {
      leaveWorkspace();
    }
  });
}

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  serviceWorkerRegistrationPromise = navigator.serviceWorker.register("./service-worker.js").catch(error => {
    console.warn("Offline app shell could not be cached:", error);
    return null;
  });
}

loginForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (!auth) return;
  setBusy(loginForm, true, "Signing in…");
  showAuthMessage("", false);
  try {
    const email = $("email").value.trim();
    await signInWithEmailAndPassword(auth, email, $("password").value);
  } catch (error) {
    showAuthMessage(readableError(error));
  } finally {
    setBusy(loginForm, false, "Sign in");
  }
});

$("sign-out").addEventListener("click", async () => {
  try {
    await signOut(auth);
  } catch (error) {
    showToast(`Could not sign out: ${readableError(error)}`, true);
  }
});

function showView(view) {
  const isApp = view === "app";
  authView.hidden = isApp;
  appView.hidden = !isApp;
}

function closeLiveListeners() {
  if (taskUnsubscribe) taskUnsubscribe();
  if (notificationUnsubscribe) notificationUnsubscribe();
  if (commentUnsubscribe) commentUnsubscribe();
  taskUnsubscribe = null;
  notificationUnsubscribe = null;
  commentUnsubscribe = null;
}

function leaveWorkspace() {
  closeLiveListeners();
  currentUser = null;
  member = null;
  role = null;
  managerUid = null;
  employeeUid = null;
  tasks = [];
  notifications = [];
  selectedTask = null;
  if ($("task-dialog").open) $("task-dialog").close();
  showView("auth");
}

async function enterWorkspace(user) {
  closeLiveListeners();
  currentUser = user;
  const memberSnapshot = await getDoc(doc(db, "members", user.uid));
  if (!memberSnapshot.exists()) {
    await signOut(auth);
    throw new Error("Your login is not assigned to this workspace yet. Ask the workspace owner to add your member role.");
  }

  member = { uid: user.uid, ...memberSnapshot.data() };
  if (member.role !== "employee" && member.role !== "manager") {
    await signOut(auth);
    throw new Error("This account has an invalid workspace role.");
  }
  role = member.role;
  activeWeek = currentWeek;
  reviewOnly = false;
  firstTaskSnapshot = true;
  firstNotificationSnapshot = true;
  showView("app");
  $("profile-name").textContent = member.displayName || user.email || "Workspace member";
  $("profile-role").textContent = role === "manager" ? "Manager" : "Team member";
  $("avatar-initials").textContent = initials(member.displayName || user.email || "FT");
  $("top-week").textContent = `Week of ${formatWeek(currentWeek, locale)}`;
  $("nav-main-label").textContent = role === "manager" ? "Manager Review" : "My Tasks";
  $("dashboard-title").textContent = role === "manager" ? "Manager Review" : "My Tasks";
  $("dashboard-subtitle").textContent = role === "manager"
    ? "The week’s work, with space for useful feedback."
    : "A plan is just a to-do list with better PR.";
  $("view-kicker").textContent = role === "manager" ? "THE TEAM CHECK-IN" : "YOUR WEEK, AT A GLANCE";
  $("nav-note").textContent = role === "manager"
    ? "Review progress, leave feedback, and approve completed work."
    : "Your tasks stay yours. Your manager can review and leave feedback.";
  $("task-list-caption").textContent = role === "manager"
    ? "A clear view of what moved, what’s stuck, and what needs a nod."
    : "The important bits, minus the spreadsheet archaeology.";
  $("add-task").hidden = role !== "employee";
  $("review-card").hidden = role !== "manager";
  $("carry-forward").hidden = role !== "employee";
  $("nav-main").classList.add("active");
  pushEnabled = false;
  renderPhoneAlerts();

  try {
    const membersSnapshot = await getDocs(collection(db, "members"));
    for (const memberDoc of membersSnapshot.docs) {
      const person = memberDoc.data();
      if (person.role === "manager") managerUid = memberDoc.id;
      if (person.role === "employee") employeeUid = memberDoc.id;
    }
  } catch (error) {
    showToast(`Could not load workspace members: ${readableError(error)}`, true);
  }

  listenForTasks();
  listenForNotifications();
  renderDashboard();
  refreshPhoneAlerts();
}

function initials(name) {
  const words = String(name).split(/[\s@._-]+/).filter(Boolean);
  return words.slice(0, 2).map(word => word[0].toUpperCase()).join("") || "FT";
}

function listenForTasks() {
  const tasksRef = collection(db, "tasks");
  const taskQuery = role === "employee"
    ? query(tasksRef, where("ownerUid", "==", currentUser.uid))
    : query(tasksRef);
  taskUnsubscribe = onSnapshot(taskQuery, snapshot => {
    const oldCompleted = tasks.filter(task => task.weekStart === activeWeek && task.status === "completed").length;
    tasks = snapshot.docs.map(taskDoc => ({ id: taskDoc.id, ...taskDoc.data() }));
    const newCompleted = tasks.filter(task => task.weekStart === activeWeek && task.status === "completed").length;
    if (!firstTaskSnapshot && newCompleted > oldCompleted && activeWeek === currentWeek) {
      celebrateCompletion();
    }
    firstTaskSnapshot = false;
    renderDashboard();
  }, error => showToast(`Live task updates stopped: ${readableError(error)}`, true));
}

function listenForNotifications() {
  const notificationQuery = query(
    collection(db, "notifications"),
    where("recipientUid", "==", currentUser.uid)
  );
  notificationUnsubscribe = onSnapshot(notificationQuery, snapshot => {
    const nextNotifications = snapshot.docs
      .map(notificationDoc => ({ id: notificationDoc.id, ...notificationDoc.data() }))
      .sort((a, b) => timestampMillis(b.createdAt) - timestampMillis(a.createdAt));
    if (!firstNotificationSnapshot) {
      const oldIds = new Set(notifications.map(notification => notification.id));
      const arrivals = nextNotifications.filter(notification =>
        !oldIds.has(notification.id) && notification.actorUid !== currentUser.uid
      );
      arrivals.slice(0, 2).forEach(notification => showToast(notification.summary || "A new update is waiting."));
    }
    notifications = nextNotifications;
    firstNotificationSnapshot = false;
    renderNotifications();
  }, error => showToast(`Could not sync your inbox: ${readableError(error)}`, true));
}

function timestampMillis(timestamp) {
  return timestamp && typeof timestamp.toMillis === "function" ? timestamp.toMillis() : 0;
}

function formatTime(timestamp) {
  if (!timestamp || typeof timestamp.toDate !== "function") return "Just now";
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    .format(timestamp.toDate());
}

function allWeeks() {
  const keys = new Set([currentWeek, ...tasks.map(task => task.weekStart).filter(Boolean)]);
  const oldest = [...keys].sort()[0];
  const weeks = [];
  let cursor = currentWeek;
  while (cursor >= oldest) {
    weeks.push(cursor);
    cursor = shiftWeek(cursor, -1);
  }
  return weeks;
}

function renderWeekPicker() {
  const weekSelect = $("week-select");
  const weeks = allWeeks();
  weekSelect.replaceChildren();
  for (const key of weeks) {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = key === currentWeek
      ? `This week · ${formatWeek(key, locale)}`
      : `Week of ${formatWeek(key, locale)}`;
    weekSelect.append(option);
  }
  if (!weeks.includes(activeWeek)) activeWeek = currentWeek;
  weekSelect.value = activeWeek;
  const index = weeks.indexOf(activeWeek);
  $("week-previous").disabled = index === weeks.length - 1;
  $("week-next").disabled = activeWeek === currentWeek;
  $("week-help").textContent = activeWeek === currentWeek
    ? "The current week. History stays right where you left it."
    : "Past week · saved history, no time machine required.";
}

function renderDashboard() {
  if (!currentUser || !role) return;
  renderWeekPicker();
  const weekTasks = sortTasks(tasks.filter(task => task.weekStart === activeWeek));
  const visibleTasks = reviewOnly
    ? weekTasks.filter(task => task.status === "completed" && task.reviewStatus !== "approved")
    : weekTasks;
  const summary = summarize(weekTasks);
  const canEdit = role === "employee" && activeWeek === currentWeek;
  const currentLabel = activeWeek === currentWeek ? "This week’s work" : `Week of ${formatWeek(activeWeek, locale)}`;

  $("task-list-heading").textContent = reviewOnly ? "Waiting for a review" : currentLabel;
  $("show-all-tasks").hidden = !reviewOnly;
  $("task-total").textContent = `${weekTasks.length} ${weekTasks.length === 1 ? "task" : "tasks"}`;
  $("nav-task-count").textContent = String(weekTasks.length);
  $("summary-completed").textContent = String(summary.completed);
  $("summary-progress").textContent = String(summary.inProgress);
  $("summary-pending").textContent = String(summary.notStarted);
  $("summary-blocked").textContent = String(summary.blocked);
  $("progress-percent").textContent = `${summary.percentage}%`;
  $("progress-track").setAttribute("aria-valuenow", String(summary.percentage));
  $("progress-fill").style.width = `${summary.percentage}%`;
  $("progress-message").textContent = motivationalLine(summary);
  $("sticker-emoji").textContent = summary.percentage === 100 ? "✦" : summary.percentage >= 50 ? "✿" : "☀";
  $("sticker-copy").innerHTML = summary.percentage === 100 ? "week<br>conquered" : summary.percentage >= 50 ? "good<br>momentum" : "one step<br>at a time";
  $("add-task").hidden = !canEdit;
  $("carry-forward").hidden = !canEdit || carriedSources().length === 0;
  $("review-card").hidden = role !== "manager";
  $("review-count").textContent = String(summary.needsReview);
  $("weekly-note-title").textContent = summary.overdue
    ? `${summary.overdue} task${summary.overdue === 1 ? " is" : "s are"} past due.`
    : summary.percentage >= 70 ? "Momentum looks good." : "Keep the list human-sized.";
  $("weekly-note-copy").textContent = summary.overdue
    ? "Name the next step. Guilt is a terrible project manager."
    : summary.percentage >= 70
      ? "The week is moving. Try not to become unbearable about it."
      : "A good week is made of clear next steps, not heroic all-nighters.";

  renderTaskCards(visibleTasks, canEdit);
  renderDeadlines(weekTasks);
}

function carriedSources() {
  const previousWeek = shiftWeek(currentWeek, -1);
  const copied = new Set(tasks
    .filter(task => task.weekStart === currentWeek && task.carriedFrom)
    .map(task => task.carriedFrom));
  return tasks.filter(task =>
    task.weekStart === previousWeek &&
    task.status !== "completed" &&
    !copied.has(task.id)
  );
}

function renderTaskCards(visibleTasks, canEdit) {
  const taskList = $("task-list");
  taskList.replaceChildren();
  $("empty-state").hidden = visibleTasks.length > 0;
  if (!visibleTasks.length) {
    $("empty-title").textContent = reviewOnly ? "All caught up on reviews." : "A suspiciously clear week.";
    $("empty-copy").textContent = role === "manager"
      ? "No work to review yet. Your inbox can remain dramatic in peace."
      : activeWeek === currentWeek
        ? "Add the first task and give future-you a head start."
        : "No tasks were recorded for this week. Past weeks stay saved.";
  }

  visibleTasks.forEach((task, index) => {
    const card = document.createElement("article");
    card.className = `task-card${task.status === "completed" ? " completed" : ""}`;
    card.style.animationDelay = `${Math.min(index * 35, 210)}ms`;

    const priorityBar = document.createElement("span");
    priorityBar.className = `task-priority-bar ${task.priority || "medium"}`;
    priorityBar.setAttribute("aria-hidden", "true");

    const check = document.createElement("button");
    check.type = "button";
    check.className = "task-check";
    check.disabled = !canEdit;
    check.setAttribute("aria-pressed", String(task.status === "completed"));
    check.setAttribute("aria-label", task.status === "completed" ? `Reopen ${task.title}` : `Mark ${task.title} complete`);
    check.innerHTML = '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="m3.3 8.2 3 3 6.4-6.5" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    if (canEdit) check.addEventListener("click", () => toggleCompletion(task));

    const main = document.createElement("div");
    main.className = "task-main";
    const titleRow = document.createElement("div");
    titleRow.className = "task-title-row";
    const title = document.createElement("span");
    title.className = "task-title";
    title.textContent = task.title;

    const priority = document.createElement("span");
    priority.className = `priority-chip ${task.priority}`;
    priority.textContent = priorityNames[task.priority] || "Medium";
    const status = document.createElement("span");
    status.className = `status-chip ${task.status}`;
    status.textContent = statusNames[task.status] || "Not started";
    titleRow.append(title, priority, status);
    if (task.reviewStatus && task.reviewStatus !== "not_reviewed") {
      const review = document.createElement("span");
      review.className = `review-chip ${task.reviewStatus}`;
      review.textContent = task.reviewStatus === "approved" ? "Approved" : "Changes requested";
      titleRow.append(review);
    } else if (role === "manager" && task.status === "completed") {
      const review = document.createElement("span");
      review.className = "review-chip pending";
      review.textContent = "Needs review";
      titleRow.append(review);
    }

    const description = document.createElement("p");
    description.className = "task-description";
    description.textContent = task.description || task.completionNote || "No details added. A rare moment of clarity.";
    main.append(titleRow, description);
    const meta = document.createElement("div");
    meta.className = "task-meta";
    const due = document.createElement("span");
    due.textContent = task.deadline
      ? `${task.deadline < getTodayKey() && task.status !== "completed" ? "Overdue · " : "Due · "}${friendlyDate(task.deadline, locale)}`
      : "No deadline";
    const week = document.createElement("span");
    week.textContent = task.carriedFrom ? "Carried forward" : role === "manager" ? "Team task" : "My task";
    meta.append(due, week);
    main.append(meta);

    const open = document.createElement("button");
    open.type = "button";
    open.className = "task-open";
    open.setAttribute("aria-label", `Open ${task.title}`);
    open.textContent = "↗";
    open.addEventListener("click", () => openTask(task));
    card.append(priorityBar, check, main, open);
    taskList.append(card);
  });
}

function renderDeadlines(weekTasks) {
  const deadlineList = $("deadline-list");
  deadlineList.replaceChildren();
  const dueTasks = weekTasks
    .filter(task => task.deadline && task.status !== "completed")
    .sort((a, b) => a.deadline.localeCompare(b.deadline))
    .slice(0, 4);
  $("deadline-empty").hidden = dueTasks.length > 0;
  dueTasks.forEach(task => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "deadline-item";
    const indicator = document.createElement("span");
    const todayKey = getTodayKey();
    indicator.className = `deadline-indicator${task.deadline < todayKey ? " overdue" : ""}`;
    const copy = document.createElement("span");
    const title = document.createElement("strong");
    title.textContent = task.title;
    const due = document.createElement("small");
    due.textContent = `${task.deadline < todayKey ? "Overdue · " : "Due · "}${friendlyDate(task.deadline, locale)}`;
    copy.append(title, due);
    row.append(indicator, copy);
    row.addEventListener("click", () => openTask(task));
    deadlineList.append(row);
  });
}

function renderNotifications() {
  const list = $("notification-list");
  list.replaceChildren();
  const unread = notifications.filter(notification => !notification.readAt);
  $("notification-badge").hidden = unread.length === 0;
  $("notification-badge").title = `${unread.length} unread notifications`;
  $("notification-empty").hidden = notifications.length > 0;

  notifications.slice(0, 25).forEach(notification => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `notification-item${notification.readAt ? "" : " unread"}`;
    const title = document.createElement("strong");
    title.textContent = notification.taskTitle || "Workspace update";
    const summary = document.createElement("span");
    summary.textContent = notification.summary || "There’s a new update waiting.";
    const time = document.createElement("time");
    time.textContent = formatTime(notification.createdAt);
    button.append(title, summary, time);
    button.addEventListener("click", () => handleNotification(notification));
    list.append(button);
  });
}

function phoneAlertPreferenceKey(uid) {
  return `follow-tasks:phone-alerts:${uid}`;
}

function phoneAlertDeviceKey(uid) {
  return `follow-tasks:phone-alert-device:${uid}`;
}

function isIosHomeScreenRequired() {
  const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const isStandalone = navigator.standalone === true
    || window.matchMedia("(display-mode: standalone)").matches;
  return isIos && !isStandalone;
}

function renderPhoneAlerts() {
  const controls = $("phone-alerts");
  const button = $("phone-alerts-toggle");
  const status = $("phone-alerts-status");
  controls.hidden = role !== "manager";
  if (role !== "manager") return;

  button.hidden = false;
  button.disabled = false;
  if (!("Notification" in window) || !("PushManager" in window) || !("serviceWorker" in navigator)) {
    status.textContent = "Phone alerts aren't supported in this browser.";
    button.hidden = true;
  } else if (isIosHomeScreenRequired()) {
    status.textContent = "On iPhone, add Follow Tasks to your Home Screen first.";
    button.hidden = true;
  } else if (!vapidKey || vapidKey.startsWith("YOUR_")) {
    status.textContent = "Phone alerts need the Firebase Web Push key to be configured.";
    button.disabled = true;
    button.textContent = "Not set up yet";
  } else if (Notification.permission === "denied") {
    status.textContent = "Notifications are blocked in this browser's settings.";
    button.disabled = true;
    button.textContent = "Blocked";
  } else if (pushEnabled) {
    status.textContent = "New-task alerts are enabled on this phone.";
    button.textContent = "Turn off on this phone";
  } else if (
    currentUser
    && localStorage.getItem(phoneAlertPreferenceKey(currentUser.uid)) === "enabled"
  ) {
    status.textContent = "Connecting this phone to task alerts…";
    button.disabled = true;
    button.textContent = "Connecting…";
  } else {
    status.textContent = "Get an alert here when a new task is added.";
    button.textContent = "Enable on this phone";
  }
}

async function hashPushToken(token) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

async function registerPhonePush() {
  if (!currentUser || role !== "manager") throw new Error("Sign in as the manager to enable phone alerts.");
  if (!vapidKey || vapidKey.startsWith("YOUR_")) throw new Error("The Firebase Web Push key has not been configured.");
  if (!await isSupported()) throw new Error("This browser doesn't support Firebase phone alerts.");

  const serviceWorkerRegistration = await serviceWorkerRegistrationPromise;
  if (!serviceWorkerRegistration) throw new Error("The app service worker isn't ready. Reload the page and try again.");

  const messaging = getMessaging(firebaseApp);
  const fid = await new Promise((resolve, reject) => {
    const unsubscribe = onRegistered(messaging, installationId => {
      unsubscribe();
      resolve(installationId);
    });
    register(messaging, {
      vapidKey,
      serviceWorkerRegistration
    }).catch(error => {
      unsubscribe();
      reject(error);
    });
  });
  if (!fid) throw new Error("Firebase did not return a phone installation ID.");

  const deviceId = await hashPushToken(fid);
  const deviceRef = doc(db, "members", currentUser.uid, "devices", deviceId);
  const previousDeviceId = localStorage.getItem(phoneAlertDeviceKey(currentUser.uid));
  await setDoc(deviceRef, { fid, updatedAt: serverTimestamp() });
  localStorage.setItem(phoneAlertDeviceKey(currentUser.uid), deviceId);
  localStorage.setItem(phoneAlertPreferenceKey(currentUser.uid), "enabled");
  if (previousDeviceId && previousDeviceId !== deviceId) {
    await deleteDoc(doc(db, "members", currentUser.uid, "devices", previousDeviceId));
  }
  pushEnabled = true;
}

async function refreshPhoneAlerts() {
  if (
    role !== "manager"
    || !currentUser
    || !vapidKey
    || !("Notification" in window)
    || Notification.permission !== "granted"
    || localStorage.getItem(phoneAlertPreferenceKey(currentUser.uid)) !== "enabled"
  ) {
    return;
  }
  try {
    await registerPhonePush();
  } catch (error) {
    showToast(`Could not reconnect phone alerts: ${readableError(error)}`, true);
  } finally {
    renderPhoneAlerts();
  }
}

async function togglePhoneAlerts() {
  const button = $("phone-alerts-toggle");
  button.disabled = true;
  try {
    if (pushEnabled) {
      const deviceId = localStorage.getItem(phoneAlertDeviceKey(currentUser.uid));
      if (deviceId) {
        await deleteDoc(doc(db, "members", currentUser.uid, "devices", deviceId));
      }
      localStorage.removeItem(phoneAlertDeviceKey(currentUser.uid));
      localStorage.setItem(phoneAlertPreferenceKey(currentUser.uid), "disabled");
      pushEnabled = false;
      if (await isSupported()) await unregister(getMessaging(firebaseApp));
      showToast("Phone alerts are off on this device.");
      return;
    }

    if (!vapidKey || vapidKey.startsWith("YOUR_")) {
      throw new Error("The Firebase Web Push key has not been configured yet.");
    }
    if (!await isSupported()) throw new Error("This browser doesn't support Firebase phone alerts.");
    if (Notification.permission === "denied") {
      throw new Error("Allow notifications for Follow Tasks in this browser's settings first.");
    }
    if (Notification.permission !== "granted") {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        showToast("Phone alerts were not enabled because permission wasn't granted.", true);
        return;
      }
    }

    await registerPhonePush();
    showToast("Phone alerts are on for this device.");
  } catch (error) {
    showToast(`Could not update phone alerts: ${readableError(error)}`, true);
  } finally {
    button.disabled = false;
    renderPhoneAlerts();
  }
}

async function handleNotification(notification) {
  try {
    if (!notification.readAt) {
      await updateDoc(doc(db, "notifications", notification.id), { readAt: serverTimestamp() });
    }
    const task = tasks.find(candidate => candidate.id === notification.taskId);
    if (task) {
      activeWeek = task.weekStart;
      reviewOnly = false;
      renderDashboard();
      openTask(task);
    }
    $("notification-popover").hidden = true;
    $("notification-toggle").setAttribute("aria-expanded", "false");
  } catch (error) {
    showToast(`Could not open that notification: ${readableError(error)}`, true);
  }
}

async function markAllRead() {
  const unread = notifications.filter(notification => !notification.readAt);
  try {
    for (let index = 0; index < unread.length; index += 400) {
      const batch = writeBatch(db);
      unread.slice(index, index + 400).forEach(notification => {
        batch.update(doc(db, "notifications", notification.id), { readAt: serverTimestamp() });
      });
      await batch.commit();
    }
  } catch (error) {
    showToast(`Could not clear the inbox: ${readableError(error)}`, true);
  }
}

function notificationData(recipientUid, type, task, summary, extras = {}) {
  return {
    recipientUid,
    actorUid: currentUser.uid,
    type,
    taskId: task.id,
    taskTitle: task.title,
    weekStart: task.weekStart,
    summary,
    readAt: null,
    createdAt: serverTimestamp(),
    ...extras
  };
}

async function toggleCompletion(task) {
  const nextStatus = task.status === "completed" ? "in_progress" : "completed";
  await saveEmployeeTask(task, { status: nextStatus }, "task_updated",
    nextStatus === "completed" ? "Marked this task complete." : "Reopened this task.");
}

async function saveEmployeeTask(existingTask, fields, eventType, summary) {
  if (role !== "employee") return;
  if (!managerUid) {
    showToast("The manager account is not set up yet. Ask the workspace owner to add it.", true);
    return;
  }

  const taskRef = existingTask
    ? doc(db, "tasks", existingTask.id)
    : doc(collection(db, "tasks"));
  const priorReview = existingTask?.reviewStatus || "not_reviewed";
  const resetReview = existingTask && priorReview !== "not_reviewed" ? "not_reviewed" : priorReview;
  const update = {
    ...fields,
    updatedAt: serverTimestamp()
  };
  if (existingTask && resetReview !== priorReview) update.reviewStatus = resetReview;
  const nextTask = {
    ...(existingTask || {}),
    ...fields,
    id: taskRef.id,
    ownerUid: currentUser.uid,
    weekStart: existingTask?.weekStart || activeWeek,
    title: fields.title || existingTask?.title || "",
    reviewStatus: resetReview
  };
  const batch = writeBatch(db);

  if (existingTask) {
    batch.update(taskRef, update);
  } else {
    batch.set(taskRef, {
      ownerUid: currentUser.uid,
      title: fields.title,
      description: fields.description || "",
      priority: fields.priority || "medium",
      deadline: fields.deadline || "",
      status: fields.status || "not_started",
      completionNote: fields.completionNote || "",
      reviewStatus: "not_reviewed",
      weekStart: activeWeek,
      carriedFrom: fields.carriedFrom || "",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
    nextTask.reviewStatus = "not_reviewed";
  }

  const notificationRef = doc(collection(db, "notifications"));
  batch.set(notificationRef, notificationData(
    managerUid,
    eventType,
    nextTask,
    summary
  ));

  $("save-task").disabled = true;
  try {
    await batch.commit();
    showToast(existingTask ? "Task updated. Your manager’s inbox is on it." : "Task added. Your manager has a note in their inbox.");
    $("task-dialog").close();
  } catch (error) {
    showToast(`Could not save your task: ${readableError(error)}`, true);
  } finally {
    $("save-task").disabled = false;
  }
}

async function carryOpenTasks() {
  const sources = carriedSources();
  if (!sources.length) {
    showToast("Nothing open from last week. Look at that.");
    return;
  }
  if (!managerUid) {
    showToast("The manager account is not set up yet.", true);
    return;
  }
  const button = $("carry-forward");
  button.disabled = true;
  try {
    for (let index = 0; index < sources.length; index += 200) {
      const batch = writeBatch(db);
      sources.slice(index, index + 200).forEach(source => {
        const taskRef = doc(collection(db, "tasks"));
        const carried = carryForwardTask(source, currentWeek);
        batch.set(taskRef, {
          ...carried,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp()
        });
        const notificationRef = doc(collection(db, "notifications"));
        batch.set(notificationRef, notificationData(
          managerUid,
          "task_created",
          { ...carried, id: taskRef.id },
          `Carried forward: ${source.title}`
        ));
      });
      await batch.commit();
    }
    activeWeek = currentWeek;
    reviewOnly = false;
    showToast(`${sources.length} open task${sources.length === 1 ? "" : "s"} carried forward. Their old-week records are still there.`);
  } catch (error) {
    showToast(`Could not carry tasks forward: ${readableError(error)}`, true);
  } finally {
    button.disabled = false;
  }
}

function openTask(task = null) {
  selectedTask = task;
  if (commentUnsubscribe) commentUnsubscribe();
  commentUnsubscribe = null;
  const taskForm = $("task-form");
  const isManager = role === "manager";
  const editable = role === "employee" && activeWeek === currentWeek;
  taskForm.reset();
  taskForm.classList.toggle("read-only", !editable);
  $("dialog-title").textContent = task ? task.title : "A new task";
  $("dialog-eyebrow").textContent = task ? "TASK DETAILS" : "NEW TASK";
  $("task-title").value = task?.title || "";
  $("task-description").value = task?.description || "";
  $("task-priority").value = task?.priority || "medium";
  $("task-deadline").value = task?.deadline || "";
  $("task-status").value = task?.status || "not_started";
  $("task-completion-note").value = task?.completionNote || "";
  $("task-fields").querySelectorAll("input, textarea, select").forEach(field => {
    field.disabled = !editable;
  });
  $("save-task").hidden = !editable;
  $("delete-task").hidden = true;
  $("review-actions").hidden = !(isManager && task && task.status === "completed" && task.reviewStatus !== "approved");
  $("review-banner").hidden = !task || !task.reviewStatus || task.reviewStatus === "not_reviewed";
  $("review-banner").textContent = task?.reviewStatus === "approved"
    ? "Approved. The work has received its official nod."
    : task?.reviewStatus === "changes_requested"
      ? "Changes requested. Check the manager’s feedback below."
      : "";
  $("comment-input").value = "";
  $("comment-input").disabled = !isManager && !editable;
  $("submit-comment").disabled = !isManager && !editable;
  $("submit-comment").textContent = isManager ? "Send feedback" : "Add progress note";
  $("comment-list").replaceChildren();
  $("comments-empty").hidden = false;
  $("comment-count").textContent = "0 notes";
  if (task) listenForComments(task);
  $("task-dialog").showModal();
  if (editable && !task) $("task-title").focus();
}

function listenForComments(task) {
  const commentsQuery = query(
    collection(db, "tasks", task.id, "comments"),
    orderBy("createdAt", "asc")
  );
  commentUnsubscribe = onSnapshot(commentsQuery, snapshot => {
    const comments = snapshot.docs.map(commentDoc => ({ id: commentDoc.id, ...commentDoc.data() }));
    renderComments(comments, task.id);
  }, error => showToast(`Could not load task notes: ${readableError(error)}`, true));
}

function renderComments(comments, taskId) {
  const list = $("comment-list");
  list.replaceChildren();
  $("comment-count").textContent = `${comments.length} ${comments.length === 1 ? "note" : "notes"}`;
  $("comments-empty").hidden = comments.length > 0;
  comments.forEach(comment => {
    const item = document.createElement("article");
    item.className = `comment-note ${comment.kind}`;
    const header = document.createElement("div");
    header.className = "comment-note-head";
    const author = document.createElement("strong");
    author.textContent = comment.authorUid === currentUser.uid
      ? "You"
      : comment.kind === "feedback" ? "Manager" : "Team member";
    const meta = document.createElement("span");
    meta.className = "comment-note-meta";
    const time = document.createElement("time");
    time.textContent = formatTime(comment.createdAt);
    meta.append(time);
    if (role === "manager") {
      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "comment-delete";
      deleteButton.textContent = "Delete";
      deleteButton.setAttribute("aria-label", "Permanently delete this comment");
      deleteButton.addEventListener("click", () => deleteComment(taskId, comment));
      meta.append(deleteButton);
    }
    header.append(author, meta);
    const text = document.createElement("p");
    text.textContent = comment.text;
    item.append(header, text);
    list.append(item);
  });
  list.scrollTop = list.scrollHeight;
}

async function deleteComment(taskId, comment) {
  if (role !== "manager") return;
  if (!window.confirm("Permanently delete this comment? This cannot be undone.")) return;

  try {
    await deleteDoc(doc(db, "tasks", taskId, "comments", comment.id));
    showToast("Comment deleted.");
  } catch (error) {
    showToast(`Could not delete the comment: ${readableError(error)}`, true);
  }
}

async function submitComment() {
  if (!selectedTask || !currentUser) return;
  const text = $("comment-input").value.trim();
  if (!text) {
    $("comment-input").focus();
    return;
  }
  if (role === "employee" && activeWeek !== currentWeek) {
    showToast("Past weeks are read-only, so history stays tidy.", true);
    return;
  }
  const recipientUid = role === "manager" ? selectedTask.ownerUid : managerUid;
  if (!recipientUid) {
    showToast("The other workspace account is not set up yet.", true);
    return;
  }
  const kind = role === "manager" ? "feedback" : "progress";
  const commentRef = doc(collection(db, "tasks", selectedTask.id, "comments"));
  const noticeRef = doc(collection(db, "notifications"));
  const batch = writeBatch(db);
  batch.set(commentRef, {
    authorUid: currentUser.uid,
    kind,
    text,
    createdAt: serverTimestamp()
  });
  batch.set(noticeRef, notificationData(
    recipientUid,
    role === "manager" ? "manager_comment" : "progress_note",
    selectedTask,
    role === "manager" ? "Your manager left feedback." : "A progress note was added.",
    { commentId: commentRef.id }
  ));
  $("submit-comment").disabled = true;
  try {
    await batch.commit();
    $("comment-input").value = "";
    showToast(role === "manager" ? "Feedback sent. Your teammate’s inbox has a note." : "Progress note shared with your manager.");
  } catch (error) {
    showToast(`Could not send the note: ${readableError(error)}`, true);
  } finally {
    $("submit-comment").disabled = false;
  }
}

async function reviewTask(reviewStatus) {
  if (!selectedTask || role !== "manager") return;
  if (selectedTask.reviewStatus === reviewStatus) return;
  $("approve-task").disabled = true;
  $("request-changes").disabled = true;
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, "tasks", selectedTask.id), {
      reviewStatus,
      reviewerUid: currentUser.uid,
      reviewedAt: serverTimestamp()
    });
    const noticeRef = doc(collection(db, "notifications"));
    batch.set(noticeRef, notificationData(
      selectedTask.ownerUid,
      "task_reviewed",
      selectedTask,
      reviewStatus === "approved" ? "Your manager approved this task." : "Your manager requested a follow-up."
    ));
    await batch.commit();
    selectedTask = { ...selectedTask, reviewStatus };
    $("review-banner").hidden = false;
    $("review-banner").textContent = reviewStatus === "approved"
      ? "Approved. The work has received its official nod."
      : "Changes requested. Check the manager’s feedback below.";
    $("review-actions").hidden = reviewStatus === "approved";
    showToast(reviewStatus === "approved" ? "Task approved. A tiny green flag has been raised." : "Follow-up requested. Your teammate has an inbox note.");
  } catch (error) {
    showToast(`Could not save the review: ${readableError(error)}`, true);
  } finally {
    $("approve-task").disabled = false;
    $("request-changes").disabled = false;
  }
}

function celebrateCompletion() {
  const layer = $("confetti-layer");
  layer.replaceChildren();
  for (let index = 0; index < 19; index += 1) {
    const piece = document.createElement("i");
    piece.className = "confetti-piece";
    piece.style.left = `${8 + ((index * 37) % 86)}%`;
    piece.style.animationDelay = `${(index % 7) * 32}ms`;
    layer.append(piece);
  }
  window.setTimeout(() => layer.replaceChildren(), 1400);
}

function announceView() {
  $("dashboard-title").textContent = role === "manager" ? "Manager Review" : "My Tasks";
}

$("add-task").addEventListener("click", () => {
  reviewOnly = false;
  openTask();
});
$("task-form").addEventListener("submit", event => {
  event.preventDefault();
  if (role !== "employee" || activeWeek !== currentWeek) return;
  const title = $("task-title").value.trim();
  if (!title) {
    $("task-title").focus();
    return;
  }
  const fields = {
    title,
    description: $("task-description").value.trim(),
    priority: $("task-priority").value,
    deadline: $("task-deadline").value,
    status: $("task-status").value,
    completionNote: $("task-completion-note").value.trim()
  };
  saveEmployeeTask(selectedTask, fields, selectedTask ? "task_updated" : "task_created",
    selectedTask ? "Updated a task." : "Added a new task.");
});
$("submit-comment").addEventListener("click", submitComment);
$("comment-input").addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") submitComment();
});
$("close-dialog").addEventListener("click", () => $("task-dialog").close());
$("approve-task").addEventListener("click", () => reviewTask("approved"));
$("request-changes").addEventListener("click", () => reviewTask("changes_requested"));
$("carry-forward").addEventListener("click", carryOpenTasks);
$("week-select").addEventListener("change", event => {
  activeWeek = event.target.value;
  reviewOnly = false;
  renderDashboard();
});
$("week-previous").addEventListener("click", () => {
  const weeks = allWeeks();
  const index = weeks.indexOf(activeWeek);
  if (index >= 0 && index < weeks.length - 1) {
    activeWeek = weeks[index + 1];
    reviewOnly = false;
    renderDashboard();
  }
});
$("week-next").addEventListener("click", () => {
  const weeks = allWeeks();
  const index = weeks.indexOf(activeWeek);
  if (index > 0) {
    activeWeek = weeks[index - 1];
    reviewOnly = false;
    renderDashboard();
  }
});
$("nav-main").addEventListener("click", () => {
  reviewOnly = false;
  announceView();
  renderDashboard();
});
$("show-review").addEventListener("click", () => {
  reviewOnly = true;
  renderDashboard();
  $("task-list-heading").textContent = "Waiting for a review";
});
$("show-all-tasks").addEventListener("click", () => {
  reviewOnly = false;
  renderDashboard();
});
$("notification-toggle").addEventListener("click", () => {
  const popover = $("notification-popover");
  popover.hidden = !popover.hidden;
  $("notification-toggle").setAttribute("aria-expanded", String(!popover.hidden));
});
$("phone-alerts-toggle").addEventListener("click", togglePhoneAlerts);
$("mark-all-read").addEventListener("click", markAllRead);
document.addEventListener("click", event => {
  if (!$("notification-popover").hidden &&
      !event.target.closest("#notification-popover") &&
      !event.target.closest("#notification-toggle")) {
    $("notification-popover").hidden = true;
    $("notification-toggle").setAttribute("aria-expanded", "false");
  }
});
$("task-dialog").addEventListener("close", () => {
  if (commentUnsubscribe) commentUnsubscribe();
  commentUnsubscribe = null;
  selectedTask = null;
});

function getTodayKey() {
  const now = new Date();
  const localNoon = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12);
  return `${localNoon.getFullYear()}-${String(localNoon.getMonth() + 1).padStart(2, "0")}-${String(localNoon.getDate()).padStart(2, "0")}`;
}

function refreshWeekBoundary() {
  const nextWeek = weekStartKey();
  if (nextWeek === currentWeek) return;
  const wasCurrentWeek = activeWeek === currentWeek;
  currentWeek = nextWeek;
  if (wasCurrentWeek) activeWeek = nextWeek;
  $("top-week").textContent = `Week of ${formatWeek(currentWeek, locale)}`;
  renderDashboard();
}

window.addEventListener("focus", refreshWeekBoundary);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) refreshWeekBoundary();
});
window.addEventListener("beforeunload", closeLiveListeners);
