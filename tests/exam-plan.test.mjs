import assert from "node:assert/strict";
import test from "node:test";
import { buildExamPlan, calendarDay, examDayTimestamp, parseChapterEntries, taskKey, validDay } from "../lib/exam-plan.ts";

const input = { startDay: "2026-12-29", examDay: "2027-01-28", dailyMinutes: 45 };
const chapters = [
  { id: "electricity", title: "Electrostatics", subject: "Physics", subjectId: "physics", blocks: 2 },
  { id: "calculus", title: "Differentiation", subject: "Maths", subjectId: "maths", blocks: 2 },
];

test("a terminal exam includes only the selected chapters and reserves practice and catch-up", () => {
  const result = buildExamPlan({ ...input, chapters });
  assert.equal(result.fittedChapters, 2);
  assert.deepEqual([...new Set(result.tasks.filter(t => t.chapterId).map(t => t.chapterId))], ["electricity", "calculus"]);
  const load = new Map();
  for (const task of result.tasks) {
    assert.ok(task.day < input.examDay);
    load.set(task.day, (load.get(task.day) ?? 0) + task.minutes);
    assert.ok(load.get(task.day) <= input.dailyMinutes);
  }
  assert.equal(result.tasks.at(-1).kind, "revision");
  assert.equal(result.bufferDays.length, 2);
  assert.ok(result.bufferDays.every(day => !load.has(day)));
  for (const chapter of chapters) {
    const learned = result.tasks.filter(t => t.chapterId === chapter.id && t.kind === "learn");
    const review = result.tasks.find(t => t.chapterId === chapter.id && t.kind === "review");
    assert.ok(review.day > learned.at(-1).day);
  }
});

test("a tight deadline shows the whole chapter as not fitting instead of publishing a partial plan", () => {
  const result = buildExamPlan({ ...input, examDay: "2026-12-30", dailyMinutes: 45, chapters });
  assert.equal(result.fittedChapters, 0);
  assert.equal(result.unscheduled.length, 2);
  assert.deepEqual(result.tasks, []);
});

test("an update skips completed parts and counts time already spent that day", () => {
  const first = buildExamPlan({ ...input, chapters: chapters.slice(0, 1) });
  const item = first.tasks[0];
  const updated = buildExamPlan({ ...input, chapters: chapters.slice(0, 1), completed: new Set([taskKey(item)]), existingMinutes: { [input.startDay]: 25 } });
  assert.equal(updated.fittedChapters, 1);
  assert.equal(updated.tasks.filter(task => task.kind === "learn").length, 1);
  assert.ok(updated.tasks.find(task => task.kind === "learn").day > input.startDay);
});

test("accepts mixed-subject lists and preserves calendar dates across time zones", () => {
  assert.deepEqual(parseChapterEntries("1. Physics: Electrostatics\n- Differentiation", "Maths"),
    [{ subject: "Physics", title: "Electrostatics" }, { subject: "Maths", title: "Differentiation" }]);
  assert.equal(validDay("2027-02-29"), false);
  for (const zone of ["Asia/Kathmandu", "America/Los_Angeles", "Pacific/Auckland", "Pacific/Kiritimati"]) {
    assert.equal(calendarDay(examDayTimestamp(input.examDay, zone), zone), input.examDay);
  }
});
