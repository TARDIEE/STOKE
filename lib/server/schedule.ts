import { batch, q, q1 } from "./db";
import { uid } from "./util";

export interface ScheduleItem {
  id: string;
  day: string;
  kind: "learn" | "review" | "revision";
  chapterId: string;
  subjectId: string;
  title: string;
  status: "open" | "done";
  completedAt: number | null;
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
  const user = await q1<{ exam_date: number }>("SELECT exam_date FROM users WHERE id = ?", userId);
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

export interface CatchUpMove { id: string; title: string; fromDay: string; toDay: string; }
export interface CatchUpPreview { moves: CatchUpMove[]; remaining: number; }

/** Spread missed work into free slots before the exam, leaving backlogged work visible. */
export async function previewCatchUp(userId: string, now: number): Promise<CatchUpPreview> {
  const today = dayStr(now);
  const missed = (await q(
    "SELECT * FROM schedule WHERE user_id = ? AND day < ? AND status = 'open' ORDER BY day, created_at, id",
    userId, today
  )).map(toItem);
  if (!missed.length) return { moves: [], remaining: 0 };
  const user = await q1<{ exam_date: number }>("SELECT exam_date FROM users WHERE id = ?", userId);
  const deadline = user?.exam_date ? dayStr(Number(user.exam_date)) : null;
  const upcoming = await q<{ day: string; n: number }>(
    "SELECT day, COUNT(*) AS n FROM schedule WHERE user_id = ? AND day >= ? AND status = 'open' GROUP BY day",
    userId, today
  );
  const load = new Map(upcoming.map((entry) => [entry.day, Number(entry.n)]));
  const moves: CatchUpMove[] = [];
  let offset = 1;
  for (const item of missed) {
    while (offset <= 365) {
      const target = addDays(today, offset);
      if (deadline && target >= deadline) break;
      const count = load.get(target) ?? 0;
      if (count >= 4) { offset++; continue; }
      moves.push({ id: item.id, title: item.title, fromDay: item.day, toDay: target });
      load.set(target, count + 1);
      break;
    }
    if (moves.length === 0 || moves[moves.length - 1].id !== item.id) break;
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
  const deadline = user?.exam_date ? dayStr(Number(user.exam_date)) : null;
  if (deadline && targetDay >= deadline) return 0;
  const fromDay = String(item.day);
  if (fromDay === targetDay) return 0;
  const deltaDays = Math.round((new Date(targetDay + "T12:00:00").getTime() - new Date(fromDay + "T12:00:00").getTime()) / 86400000);
  const stmts: { sql: string; args: unknown[] }[] = [
    { sql: "UPDATE schedule SET day = ? WHERE user_id = ? AND id = ?", args: [targetDay, userId, id] },
  ];
  if (item.kind === "learn" && item.chapter_id) {
    // Shift this chapter's spaced reviews by the same delta, keeping them after the learn day.
    const sibs = await q("SELECT * FROM schedule WHERE user_id = ? AND kind = 'review' AND status = 'open' AND chapter_id = ? AND id != ?", userId, String(item.chapter_id), id);
    for (const s of sibs) {
      const shifted = addDays(String(s.day), deltaDays);
      const earliest = addDays(targetDay, 1);
      const reviewDay = shifted < earliest ? earliest : shifted;
      if (deadline && reviewDay >= deadline) return 0;
      stmts.push({ sql: "UPDATE schedule SET day = ? WHERE id = ? AND status = 'open'", args: [reviewDay, String(s.id)] });
    }
  }
  await batch(stmts);
  return 1;
}

export async function missedCount(userId: string, now: number): Promise<number> {
  const row = await q1<{ n: number }>(
    "SELECT COUNT(*) AS n FROM schedule WHERE user_id = ? AND day < ? AND status = 'open'",
    userId, dayStr(now)
  );
  return row?.n ?? 0;
}
