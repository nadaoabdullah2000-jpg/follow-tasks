import test from "node:test";
import assert from "node:assert/strict";
import {
  carryForwardTask,
  formatWeek,
  motivationalLine,
  shiftWeek,
  sortTasks,
  summarize,
  weekStartKey
} from "./domain.js";

test("weekStartKey returns Monday for each weekday, including Sunday", () => {
  assert.equal(weekStartKey(new Date(2026, 11, 7)), "2026-12-07");
  assert.equal(weekStartKey(new Date(2026, 11, 13)), "2026-12-07");
});

test("shiftWeek crosses month and year boundaries", () => {
  assert.equal(shiftWeek("2026-12-28", 1), "2027-01-04");
  assert.equal(shiftWeek("2027-01-04", -1), "2026-12-28");
});

test("formatWeek presents a readable Monday-to-Sunday range", () => {
  assert.match(formatWeek("2026-12-28", "en-US"), /Dec 28.*Jan 3, 2027/);
});

test("summary separates task states, overdue work, review work, and percent", () => {
  const tasks = [
    { status: "completed", reviewStatus: "not_reviewed", ownerUid: "employee" },
    { status: "completed", reviewStatus: "approved", ownerUid: "employee" },
    { status: "in_progress", deadline: "2026-12-03" },
    { status: "blocked", deadline: "2026-12-10" },
    { status: "not_started" }
  ];

  assert.deepEqual(summarize(tasks, "2026-12-04"), {
    total: 5,
    completed: 2,
    inProgress: 1,
    notStarted: 1,
    blocked: 1,
    overdue: 1,
    needsReview: 1,
    percentage: 40
  });
});

test("task sorting prioritizes open work, earlier dates, then higher priority", () => {
  const tasks = [
    { id: "done", status: "completed", deadline: "2026-12-01", priority: "high" },
    { id: "low", status: "not_started", deadline: "2026-12-08", priority: "low" },
    { id: "high", status: "in_progress", deadline: "2026-12-08", priority: "high" },
    { id: "soon", status: "blocked", deadline: "2026-12-05", priority: "low" }
  ];
  assert.deepEqual(sortTasks(tasks).map(task => task.id), ["soon", "high", "low", "done"]);
});

test("carry-forward preserves the source link but resets completion and review state", () => {
  assert.deepEqual(carryForwardTask({
    id: "task-1",
    ownerUid: "employee",
    title: "Finish the brief",
    description: "Draft and share it",
    priority: "high",
    deadline: "2026-12-10",
    status: "in_progress",
    completionNote: "First pass is done",
    reviewStatus: "approved"
  }, "2026-12-07"), {
    ownerUid: "employee",
    title: "Finish the brief",
    description: "Draft and share it",
    priority: "high",
    deadline: "2026-12-10",
    status: "in_progress",
    completionNote: "",
    reviewStatus: "not_reviewed",
    weekStart: "2026-12-07",
    carriedFrom: "task-1"
  });
});

test("motivational copy adapts to a clear week and a completed week", () => {
  assert.equal(motivationalLine(summarize([])), "A fresh page. The plot is yours.");
  assert.equal(motivationalLine(summarize([{ status: "completed" }])), "A full sweep. Please accept this tiny parade.");
});
