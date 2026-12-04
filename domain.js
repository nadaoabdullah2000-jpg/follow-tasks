export const STATUSES = ["not_started", "in_progress", "completed", "blocked"];
export const PRIORITIES = ["high", "medium", "low"];

function dateFromKey(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

function toKey(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function weekStartKey(date = new Date()) {
  const monday = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
  return toKey(monday);
}

export function shiftWeek(key, amount) {
  const date = dateFromKey(key);
  date.setDate(date.getDate() + amount * 7);
  return toKey(date);
}

export function formatWeek(key, locale) {
  const start = dateFromKey(key);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  const options = { month: "short", day: "numeric" };
  const first = new Intl.DateTimeFormat(locale, options).format(start);
  const last = new Intl.DateTimeFormat(locale, { ...options, year: "numeric" }).format(end);
  return `${first} – ${last}`;
}

export function summarize(tasks, todayKey = toKey(new Date())) {
  const counts = {
    total: tasks.length,
    completed: 0,
    inProgress: 0,
    notStarted: 0,
    blocked: 0,
    overdue: 0,
    needsReview: 0
  };

  for (const task of tasks) {
    if (task.status === "completed") counts.completed += 1;
    else if (task.status === "in_progress") counts.inProgress += 1;
    else if (task.status === "blocked") counts.blocked += 1;
    else counts.notStarted += 1;

    if (task.deadline && task.deadline < todayKey && task.status !== "completed") {
      counts.overdue += 1;
    }

    if (task.status === "completed" &&
        task.reviewStatus !== "approved" &&
        task.ownerUid) {
      counts.needsReview += 1;
    }
  }

  counts.percentage = counts.total ? Math.round((counts.completed / counts.total) * 100) : 0;
  return counts;
}

export function motivationalLine(summary) {
  if (!summary.total) return "A fresh page. The plot is yours.";
  if (summary.percentage === 100) return "A full sweep. Please accept this tiny parade.";
  if (summary.percentage >= 70) return "Look at you, making the list nervous.";
  if (summary.overdue > 0) return "One honest next step beats six guilty reminders.";
  if (summary.completed > 0) return "Every checked box is a tiny parade.";
  return "Progress beats pretending everything is done.";
}

export function sortTasks(tasks) {
  const priorityRank = { high: 0, medium: 1, low: 2 };
  return [...tasks].sort((a, b) => {
    if (a.status === "completed" && b.status !== "completed") return 1;
    if (b.status === "completed" && a.status !== "completed") return -1;
    const aDeadline = a.deadline || "9999-12-31";
    const bDeadline = b.deadline || "9999-12-31";
    if (aDeadline !== bDeadline) return aDeadline.localeCompare(bDeadline);
    return (priorityRank[a.priority] ?? 3) - (priorityRank[b.priority] ?? 3);
  });
}

export function carryForwardTask(task, weekStart) {
  return {
    ownerUid: task.ownerUid,
    title: task.title,
    description: task.description || "",
    priority: task.priority,
    deadline: task.deadline || "",
    status: task.status,
    completionNote: "",
    reviewStatus: "not_reviewed",
    weekStart,
    carriedFrom: task.id
  };
}

export function friendlyDate(key, locale) {
  if (!key) return "No deadline";
  const date = dateFromKey(key);
  const today = toKey(new Date());
  if (key === today) return "Today";
  const tomorrow = new Date(date);
  tomorrow.setDate(tomorrow.getDate() - 1);
  if (key === toKey(tomorrow)) return "Tomorrow";
  return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(date);
}
