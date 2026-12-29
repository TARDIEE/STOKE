import { batch, q, q1 } from "./db";
import { uid } from "./util";
import { calendarDay, SCOPED_EXAM_ID } from "../exam-plan";

export interface ScheduleItem {
  id: string;
  day: string;
  kind: "learn" | "review" | "revision";
  chapterId: string;
  subjectId: string;
  title: string;
  status: "open" | "done";
  completedAt: number | null;
  estimateMin: number;
}

export function dayKey(ts: number) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function dayStr(ts: number) {
  return dayKey(ts);
}

export function addDays(day: string, n: number) {
  const d = new Date(day + "T12:00:00");
  d.setDate(d.getDate() + n);
  return dayStr(d.getTime());
}

export function daysLeft(examDate: number, now: number) {
  return Math.max(0, Math.ceil((examDate - now) / 86400000));
}

function toItem(r: Record<string, unknown>): ScheduleItem {
  return {
    id: String(r.id), day: String(r.day), kind: (r.kind === "review" || r.kind === "revision" ? r.kind : "learn") as ScheduleItem["kind"],
    chapterId: String(r.chapter_id || ""), subjectId: String(r.subject_id || ""),
    title: String(r.title), status: r.status as "open" | "done",
    completedAt: (r.completed_at as number | null) ?? null,
    estimateMin: Number(r.estimate_min ?? 0),
  };
}

/**
 * Spread the student's chapters across the days left until the exam.
 *
 * No single day demands a whole heavy chapter: each chapter is scheduled as
 * its day-size subtopics (one per day, e.g. "Magnetism — EMI & Lenz's law"),
 * falling back to weight-split parts for chapters without stored topics.
 * Reviews still anchor to the chapter's final unit.
 *
 * A real study day covers ~3 DIFFERENT subjects (hardest first), not one chapter:
 *  - First pass: up to 3 new parts per day, each from a different subject,
 *    highest-weight (highest-yield) chapters first.
 *  - Spaced reviews: every learned chapter automatically returns after
 *    +1, +4, +11 and +25 days (expanding intervals — the core of spaced
 *    repetition), capped at 4 items per day.
 *  - The final stretch (up to 7 days) is reserved for full revision + mocks.
 */
export async function generateSchedule(userId: string, now: number): Promise<ScheduleItem[]> {
  const user = await q1<{ exam_date: number; exam_id: string }>("SELECT exam_date, exam_id FROM users WHERE id = ?", userId);
  // A chapter-scoped plan is created via its preview/save flow, not the all-library generator.
  if (user?.exam_id === SCOPED_EXAM_ID) return listSchedule(userId);
  const left = daysLeft(Number(user?.exam_date) || 0, now);
  if (!left) return [];

  const PER_DAY_TARGET = 3;
  const PER_DAY_MAX = 4;
  const REVIEW_OFFSETS = [1, 4, 11, 25];

  const completed = (await listSchedule(userId)).filter((item) => item.status === "done");
  const taskKey = (item: { kind: string; chapterId: string; title: string }) =>
    JSON.stringify([item.kind, item.chapterId, item.title]);
  const doneCounts = new Map<string, number>();
  for (const item of completed) {
    const key = taskKey(item);
    doneCounts.set(key, (doneCounts.get(key) ?? 0) + 1);
  }
  const chapters = await q(
    `SELECT ch.*, s.created_at AS sub_created FROM chapters ch LEFT JOIN subjects s ON s.id = ch.subject_id
     WHERE ch.user_id = ? ORDER BY s.created_at, ch.ord`,
    userId
  );
  const subjects = await q("SELECT * FROM subjects WHERE user_id = ? ORDER BY created_at", userId);
  const subName = new Map(subjects.map((s) => [String(s.id), String(s.name)]));
  if (!chapters.length) {
    await batch([{ sql: "DELETE FROM schedule WHERE user_id = ? AND status = 'open'", args: [userId] }]);
    return completed;
  }

  const revisionDays = Math.min(7, Math.max(1, Math.floor(left * 0.15)));
  const learnDays = Math.max(1, left - revisionDays);
  const today = dayStr(now);

  // One learn unit per subtopic (one day each). Chapters without stored
  // topics fall back to weight-split parts (1 part per ~2h of estimated work).
  interface Unit { row: Record<string, unknown>; label: string }
  const topicsOf = (c: Record<string, unknown>): string[] => {
    try {
      const t = JSON.parse(String(c.topics ?? "[]"));
      return Array.isArray(t) ? t.filter((x): x is string => typeof x === "string" && x.length > 0) : [];
    } catch {
      return [];
    }
  };
  const unitsFor = (c: Record<string, unknown>): Unit[] => {
    const ts = topicsOf(c);
    if (ts.length) return ts.map((t) => ({ row: c, label: t }));
    const n = Math.max(1, Math.round(Number(c.weight ?? 3) * 0.75));
    return Array.from({ length: n }, (_, i) => ({ row: c, label: n > 1 ? `Part ${i + 1}/${n}` : "" }));
  };
  const unitList: Unit[] = [];
  for (const c of chapters) unitList.push(...unitsFor(c));

  // Queue units per subject, highest weight first (hard subjects first).
  // Stable sort keeps one chapter's units adjacent and in order.
  const queues = new Map<string, Unit[]>();
  for (const u of unitList) {
    const sid = String(u.row.subject_id);
    if (!queues.has(sid)) queues.set(sid, []);
    queues.get(sid)!.push(u);
  }
  for (const qq of queues.values()) qq.sort((a, b) => Number(b.row.weight ?? 3) - Number(a.row.weight ?? 3));

  type Placed = { kind: "learn" | "review"; chapterId: string; subjectId: string; title: string };
  const days: Placed[][] = Array.from({ length: learnDays }, () => []);
  const learnOffset = new Map<string, number>();
  const titleOf = (u: Unit) => {
    const s = subName.get(String(u.row.subject_id)) ?? "";
    const base = `Learn: ${s ? s + " · " : ""}${String(u.row.name)}`;
    return u.label ? `${base} — ${u.label}` : base;
  };

  // First pass: deal up to 3 units/day from distinct subjects, hardest first.
  // Units of one chapter queue behind each other, so subtopics land on consecutive days.
  let remaining = unitList.length;
  for (let d = 0; d < learnDays && remaining > 0; d++) {
    const order = [...queues.entries()]
      .filter(([, qq]) => qq.length > 0)
      .sort((a, b) => Number(b[1][0].row.weight ?? 3) - Number(a[1][0].row.weight ?? 3));
    const slots = Math.min(PER_DAY_TARGET, order.length, remaining);
    for (let k = 0; k < slots; k++) {
      const [, qq] = order[k];
      const u = qq.shift()!;
      remaining--;
      days[d].push({ kind: "learn", chapterId: String(u.row.id), subjectId: String(u.row.subject_id), title: titleOf(u) });
      // Last unit dealt wins: reviews anchor to chapter completion.
      learnOffset.set(String(u.row.id), d);
    }
  }
  // If units outnumber the days, pack the overflow onto the last days.
  if (remaining > 0) {
    const flat = [...queues.values()].flat();
    let d = learnDays - 1;
    for (const u of flat) {
      while (d >= 0 && days[d].length >= PER_DAY_MAX) d--;
      if (d < 0) d = learnDays - 1;
      days[d].push({ kind: "learn", chapterId: String(u.row.id), subjectId: String(u.row.subject_id), title: titleOf(u) });
      learnOffset.set(String(u.row.id), d);
    }
  }

  // Spaced reviews: each learned chapter returns at expanding intervals.
  for (const [chapterId, o] of learnOffset) {
    const c = chapters.find((x) => String(x.id) === chapterId)!;
    const s = subName.get(String(c.subject_id)) ?? "";
    for (const off of REVIEW_OFFSETS) {
      const d = o + off;
      if (d >= learnDays) continue;
      if (days[d].length >= PER_DAY_MAX) continue;
      if (days[d].some((x) => x.chapterId === chapterId)) continue;
      days[d].push({
        kind: "review", chapterId, subjectId: String(c.subject_id),
        title: `Review: ${s ? s + " · " : ""}${String(c.name)}`,
      });
    }
  }

  const base = Date.now();
  let i = 0;
  const stmts: { sql: string; args: unknown[] }[] = [
    { sql: "DELETE FROM schedule WHERE user_id = ? AND status = 'open'", args: [userId] },
  ];
  days.forEach((items, dayOffset) => {
    for (const p of items) {
      const key = taskKey(p);
      const done = doneCounts.get(key) ?? 0;
      if (done > 0) {
        doneCounts.set(key, done - 1);
        continue;
      }
      stmts.push({
        sql: "INSERT INTO schedule (id, user_id, day, kind, chapter_id, subject_id, title, status, created_at, completed_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
        args: [uid(), userId, addDays(today, dayOffset), p.kind, p.chapterId, p.subjectId, p.title, "open", base + i, null],
      });
      i++;
    }
  });
  for (let r = 0; r < revisionDays; r++) {
    const title = r === revisionDays - 1 ? "Final revision + mock test" : "Full-course revision + weak areas";
    const day = addDays(today, learnDays + r);
    if (completed.some((item) => item.kind === "revision" && item.title === title && item.day === day)) continue;
    stmts.push({
      sql: "INSERT INTO schedule (id, user_id, day, kind, chapter_id, subject_id, title, status, created_at, completed_at) VALUES (?,?,?,?,?,?,?,?,?,?)",
      args: [uid(), userId, day, "revision", "", "", title,
        "open", base + 10000 + r, null],
    });
  }
  await batch(stmts);
  return listSchedule(userId);
}

export async function listSchedule(userId: string): Promise<ScheduleItem[]> {
  return (await q("SELECT * FROM schedule WHERE user_id = ? ORDER BY day, created_at", userId)).map(toItem);
}

export async function activeExamSettings(userId: string) {
  const row = await q1<{ settings: string }>(
    "SELECT p.settings FROM exam_plans p JOIN users u ON u.id = p.user_id WHERE p.user_id = ? AND u.exam_id = ?", userId, SCOPED_EXAM_ID
  );
  return row ? JSON.parse(row.settings) as { examDay: string; dailyMinutes: number; timeZone: string } : null;
}

export interface CatchUpMove { id: string; title: string; fromDay: string; toDay: string; }
export interface CatchUpPreview { moves: CatchUpMove[]; remaining: number; }

/** Spread missed work into free slots before the exam, leaving backlogged work visible. */
export async function previewCatchUp(userId: string, now: number): Promise<CatchUpPreview> {
  const settings = await activeExamSettings(userId);
  const today = settings ? calendarDay(now, settings.timeZone) : dayStr(now);
  const missed = (await q(
    "SELECT * FROM schedule WHERE user_id = ? AND day < ? AND status = 'open' ORDER BY day, created_at, id",
    userId, today
  )).map(toItem);
  if (!missed.length) return { moves: [], remaining: 0 };
  const user = await q1<{ exam_date: number }>("SELECT exam_date FROM users WHERE id = ?", userId);
  const deadline = settings?.examDay ?? (user?.exam_date ? dayStr(Number(user.exam_date)) : null);
  const upcoming = await q<{ day: string; n: number; minutes: number }>(
    "SELECT day, SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS n, COALESCE(SUM(estimate_min), 0) AS minutes FROM schedule WHERE user_id = ? AND day >= ? AND (status = 'open' OR estimate_min > 0) GROUP BY day",
    userId, today
  );
  const load = new Map(upcoming.map((entry) => [entry.day, settings ? Number(entry.minutes) : Number(entry.n)]));
  const limit = settings?.dailyMinutes ?? 4;
  const moves: CatchUpMove[] = [];
  const movedDays = new Map<string, string>();
  const linked = settings ? await listSchedule(userId) : [];
  for (const item of missed) {
    const siblings = settings && item.chapterId ? linked.filter((task) => task.id !== item.id && task.chapterId === item.chapterId && task.status === "open") : [];
    const futureReview = item.kind === "learn" ? siblings.filter((task) => task.kind === "review" && task.day >= today)
      .map((task) => movedDays.get(task.id) ?? task.day).sort()[0] : undefined;
    const learnDays = item.kind === "review" ? siblings.filter((task) => task.kind === "learn")
      .map((task) => movedDays.get(task.id) ?? task.day) : [];
    // If a prerequisite chapter part stayed overdue, this review stays overdue too.
    if (learnDays.some((day) => day < today)) continue;
    const earliestReview = learnDays.sort().at(-1);
    const cost = settings ? Math.max(10, item.estimateMin) : 1;
    for (let offset = 1; offset <= 365; offset++) {
      const target = addDays(today, offset);
      if ((deadline && target >= deadline) || (futureReview && target > futureReview)) break;
      if ((earliestReview && target < earliestReview) || (load.get(target) ?? 0) + cost > limit) continue;
      moves.push({ id: item.id, title: item.title, fromDay: item.day, toDay: target });
      movedDays.set(item.id, target);
      load.set(target, (load.get(target) ?? 0) + cost);
      break;
    }
  }
  return { moves, remaining: missed.length - moves.length };
}

/** Reject a stale preview rather than silently applying different dates. */
export async function rescheduleMissed(userId: string, now: number, expected: unknown) {
  const preview = await previewCatchUp(userId, now);
  const dates = preview.moves.map(({ id, fromDay, toDay }) => [id, fromDay, toDay]);
  if (JSON.stringify(expected) !== JSON.stringify(dates)) return null;
  await batch(preview.moves.map((move) => ({
    sql: "UPDATE schedule SET day = ? WHERE user_id = ? AND id = ? AND day = ? AND status = 'open'",
    args: [move.toDay, userId, move.id, move.fromDay],
  })));
  return { moved: preview.moves.length, remaining: preview.remaining };
}

/**
 * Move one schedule item to another day. Moving it removes it from its old
 * (far) day — nothing is duplicated. When a LEARN item moves, its spaced
 * review siblings for the same chapter shift by the same number of days so
 * the expanding intervals (+1/+4/+11/+25) stay intact.
 */
export async function moveScheduleItem(userId: string, id: string, targetDay: string): Promise<number> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDay) || addDays(targetDay, 0) !== targetDay) return 0;
  const item = await q1("SELECT * FROM schedule WHERE user_id = ? AND id = ?", userId, id);
  if (!item || item.status !== "open") return 0;
  const user = await q1<{ exam_date: number }>("SELECT exam_date FROM users WHERE id = ?", userId);
  const settings = await activeExamSettings(userId);
  const deadline = settings?.examDay ?? (user?.exam_date ? dayStr(Number(user.exam_date)) : null);
  if (deadline && targetDay >= deadline) return 0;
  const fromDay = String(item.day);
  if (fromDay === targetDay) return 0;
  const deltaDays = Math.round((new Date(targetDay + "T12:00:00").getTime() - new Date(fromDay + "T12:00:00").getTime()) / 86400000);
  const changes = [{ id, day: targetDay, currentDay: fromDay, minutes: Number(item.estimate_min ?? 0) }];
  if (item.kind === "learn" && item.chapter_id && !settings) {
    // Shift this chapter's spaced reviews by the same delta, keeping them after the learn day.
    const sibs = await q("SELECT * FROM schedule WHERE user_id = ? AND kind = 'review' AND status = 'open' AND chapter_id = ? AND id != ?", userId, String(item.chapter_id), id);
    for (const s of sibs) {
      const shifted = addDays(String(s.day), deltaDays);
      const earliest = addDays(targetDay, 1);
      const reviewDay = shifted < earliest ? earliest : shifted;
      if (deadline && reviewDay >= deadline) return 0;
      changes.push({ id: String(s.id), day: reviewDay, currentDay: String(s.day), minutes: Number(s.estimate_min ?? 0) });
    }
  }
  if (settings) {
    const minutes = await q1<{ used: number }>(
      "SELECT COALESCE(SUM(estimate_min), 0) AS used FROM schedule WHERE user_id = ? AND day = ? AND id != ?", userId, targetDay, id
    );
    if (Number(minutes?.used ?? 0) + Math.max(10, changes[0].minutes) > settings.dailyMinutes) return 0;
    // A review for a scoped chapter is linked to its last learn block, not to every part.
    if (item.kind === "learn" && item.chapter_id) {
      const review = await q1<{ day: string }>(
        "SELECT MIN(day) AS day FROM schedule WHERE user_id = ? AND plan_id = ? AND chapter_id = ? AND kind = 'review' AND status = 'open'",
        userId, item.plan_id, item.chapter_id
      );
      if (review?.day && targetDay > review.day) return 0;
    }
    if (item.kind === "review" && item.chapter_id) {
      const learn = await q1<{ day: string }>(
        "SELECT MAX(day) AS day FROM schedule WHERE user_id = ? AND plan_id = ? AND chapter_id = ? AND kind = 'learn'",
        userId, item.plan_id, item.chapter_id
      );
      if (learn?.day && targetDay < learn.day) return 0;
    }
  }
  await batch(changes.map((change) => ({
    sql: "UPDATE schedule SET day = ? WHERE user_id = ? AND id = ? AND day = ? AND status = 'open'",
    args: [change.day, userId, change.id, change.currentDay],
  })));
  return 1;
}

export async function missedCount(userId: string, now: number): Promise<number> {
  const settings = await activeExamSettings(userId);
  const row = await q1<{ n: number }>(
    "SELECT COUNT(*) AS n FROM schedule WHERE user_id = ? AND day < ? AND status = 'open'",
    userId, settings ? calendarDay(now, settings.timeZone) : dayStr(now)
  );
  return row?.n ?? 0;
}
