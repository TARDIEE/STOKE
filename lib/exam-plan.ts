export const SCOPED_EXAM_ID = "study-plan";
export const MIN_DAILY_MINUTES = 15;
export const MAX_DAILY_MINUTES = 240;
export const MAX_CHAPTERS = 80;
export const MAX_EXAM_DAYS = 366;
const DAY_MS = 86_400_000;

export type ExamDraft = {
  title: string;
  examDay: string;
  timeZone: string;
  dailyMinutes: number;
  chapterIds: string[];
  pastedSubject: string;
  pastedChapters: string;
};

export type PlanChapter = { id: string; title: string; subject: string; subjectId: string; blocks: number };
export type PlannedSession = {
  day: string; kind: "learn" | "review" | "revision"; title: string;
  chapterId: string; subjectId: string; minutes: number;
};
export type ExamPreview = {
  startDay: string; examDay: string; dailyMinutes: number; totalChapters: number;
  fittedChapters: number; unscheduled: { title: string; subject: string }[];
  tasks: PlannedSession[]; bufferDays: string[]; estimatedMinutes: number;
};

export function validDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const date = new Date(day + "T00:00:00Z");
  return !Number.isNaN(+date) && date.toISOString().slice(0, 10) === day;
}

export function shiftDay(day: string, offset: number) {
  return new Date(Date.parse(day + "T00:00:00Z") + offset * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(start: string, end: string) {
  return (Date.parse(end + "T00:00:00Z") - Date.parse(start + "T00:00:00Z")) / DAY_MS;
}

export function calendarDay(ts: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone }).formatToParts(ts);
  const value = (name: string) => parts.find((p) => p.type === name)?.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

/** Keep the exam's exact date when viewed in the planner's chosen time zone. */
export function examDayTimestamp(day: string, timeZone: string) {
  let timestamp = Date.parse(day + "T12:00:00Z");
  const current = calendarDay(timestamp, timeZone);
  if (current !== day) timestamp += daysBetween(current, day) * DAY_MS;
  return timestamp;
}

export function taskKey(task: Pick<PlannedSession, "kind" | "title" | "chapterId">) {
  return JSON.stringify([task.kind, task.chapterId, task.title]);
}

export function parseChapterLines(value: string) {
  return Array.from(new Map(value.split(/\r?\n/).map((line) => line.replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/, "").trim().slice(0, 100))
    .filter(Boolean).map((title) => [title.toLowerCase(), title])).values());
}

export function parseChapterEntries(value: string, defaultSubject: string) {
  return parseChapterLines(value).map((line) => {
    const colon = line.indexOf(":");
    return colon > 0 && line.slice(colon + 1).trim()
      ? { subject: line.slice(0, colon).trim(), title: line.slice(colon + 1).trim() }
      : { subject: defaultSubject.trim(), title: line };
  });
}

/** Fit full chapters, including at least one review, without crossing the exam or the daily budget. */
export function buildExamPlan(input: {
  startDay: string; examDay: string; dailyMinutes: number; chapters: PlanChapter[];
  completed?: ReadonlySet<string>; existingMinutes?: Readonly<Record<string, number>>;
}): ExamPreview {
  const { startDay, examDay, dailyMinutes, chapters, completed = new Set<string>(), existingMinutes = {} } = input;
  const n = Math.max(0, Math.min(MAX_EXAM_DAYS, daysBetween(startDay, examDay)));
  const days = Array.from({ length: n }, (_, index) => shiftDay(startDay, index));
  const reserve = n >= 14 ? 3 : n >= 5 ? 2 : n >= 3 ? 1 : 0;
  const studyDays = days.slice(0, n - reserve);
  const bufferDays = reserve > 1 ? days.slice(n - reserve, n - 1) : [];
  const loads = new Map(days.map((day) => [day, Math.max(0, existingMinutes[day] ?? 0)]));
  const tasks: PlannedSession[] = [];
  const unscheduled: ExamPreview["unscheduled"] = [];
  const revisits: { chapter: PlanChapter; prefix: string; after: number }[] = [];

  for (const chapter of chapters) {
    const candidate = new Map(loads);
    const additions: PlannedSession[] = [];
    const prefix = chapter.subject ? `${chapter.subject} · ${chapter.title}` : chapter.title;
    const blocks = Math.max(1, Math.min(4, Math.round(chapter.blocks)));
    const place = (task: Omit<PlannedSession, "day">, after: number) => {
      if (completed.has(taskKey(task))) return after;
      for (let index = Math.max(0, after); index < studyDays.length; index++) {
        const day = studyDays[index], used = candidate.get(day) ?? 0;
        if (used + task.minutes > dailyMinutes) continue;
        candidate.set(day, used + task.minutes);
        additions.push({ ...task, day });
        return index;
      }
      return -1;
    };
    const info = { chapterId: chapter.id, subjectId: chapter.subjectId };
    let index = 0;
    for (let part = 1; part <= blocks; part++) {
      index = place({ ...info, kind: "learn", title: `Learn: ${prefix}${blocks > 1 ? ` — Part ${part}/${blocks}` : ""}`, minutes: Math.min(25, dailyMinutes) }, index);
      if (index < 0) break;
    }
    let reviewIndex = -1;
    if (index >= 0) {
      const review = { ...info, kind: "review" as const, title: `Review: ${prefix}`, minutes: 10 };
      // Prefer a later day, but allow a same-day recap when the deadline is tight.
      reviewIndex = place(review, index + 1);
      if (reviewIndex < 0) reviewIndex = place(review, index);
      if (reviewIndex < 0) index = -1;
    }
    if (index < 0) {
      unscheduled.push({ title: chapter.title, subject: chapter.subject });
      continue;
    }
    for (const [day, minutes] of candidate) loads.set(day, minutes);
    tasks.push(...additions);
    revisits.push({ chapter, prefix, after: reviewIndex });
  }

  // Add spaced revisits only after every required first pass has had its chance to fit.
  for (const { chapter, prefix, after } of revisits) {
    let previous = after;
    for (const [label, start] of [
      ["Review again", after + 7],
      ["Final review", Math.max(after + 14, studyDays.length - 7)],
    ] as const) {
      if (start >= studyDays.length) continue;
      const task = { kind: "review" as const, title: `${label}: ${prefix}`, chapterId: chapter.id, subjectId: chapter.subjectId, minutes: 10 };
      if (completed.has(taskKey(task))) continue;
      for (let index = Math.max(start, previous + 5); index < studyDays.length; index++) {
        const day = studyDays[index], used = loads.get(day) ?? 0;
        if (used + task.minutes > dailyMinutes) continue;
        loads.set(day, used + task.minutes);
        tasks.push({ ...task, day });
        previous = index;
        break;
      }
    }
  }

  const practice: PlannedSession = { day: days[n - 1], kind: "revision", title: "Practice test and weak areas", minutes: Math.min(30, dailyMinutes), chapterId: "", subjectId: "" };
  if (reserve && !completed.has(taskKey(practice)) && (loads.get(practice.day) ?? 0) + practice.minutes <= dailyMinutes) tasks.push(practice);
  tasks.sort((a, b) => a.day.localeCompare(b.day)); // stable: learn before same-day review
  return {
    startDay, examDay, dailyMinutes, totalChapters: chapters.length, fittedChapters: chapters.length - unscheduled.length,
    unscheduled, tasks, bufferDays, estimatedMinutes: tasks.reduce((total, task) => total + task.minutes, 0),
  };
}
