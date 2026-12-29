import { NextResponse } from "next/server";
import { q, q1 } from "@/lib/server/db";
import { currentUser } from "@/lib/server/auth";
import { calendarDay, daysBetween, SCOPED_EXAM_ID } from "@/lib/exam-plan";
import { activeExamSettings, dayKey, daysLeft, generateSchedule, listSchedule, missedCount } from "@/lib/server/schedule";

/**
 * Calendar data: the exam deadline, the day-by-day chapter plan for the
 * requested month, per-day study stats, and how many plan items were missed.
 */
export async function GET(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const url = new URL(req.url);
  const now = Date.now();

  const row = await q1<{
    exam_id: string; exam_name: string; exam_date: number;
  }>("SELECT exam_id, exam_name, exam_date FROM users WHERE id = ?", user.id);
  const settings = row?.exam_id === SCOPED_EXAM_ID ? await activeExamSettings(user.id) : null;
  const remainingDays = settings ? Math.max(0, daysBetween(calendarDay(now, settings.timeZone), settings.examDay)) : daysLeft(Number(row?.exam_date ?? 0), now);
  const exam = row?.exam_date ? { id: row.exam_id, name: row.exam_name, date: Number(row.exam_date), daysLeft: remainingDays } : null;

  const monthParam = url.searchParams.get("month"); // YYYY-MM
  const base = monthParam ? new Date(monthParam + "-01T12:00:00") : new Date();
  const y = base.getFullYear(), mo = base.getMonth();

  // Auto-build the chapter plan the first time an exam with a date exists.
  let items = await listSchedule(user.id);
  if (exam && items.length === 0) items = await generateSchedule(user.id, now);

  if (url.searchParams.get("all") === "1") {
    const byDay: Record<string, typeof items> = {};
    for (const i of items) {
      (byDay[i.day] ??= []).push(i);
    }
    return NextResponse.json({ exam, plan: byDay });
  }

  const inMonth = items.filter((i) => {
    const d = new Date(i.day + "T12:00:00");
    return d.getFullYear() === y && d.getMonth() === mo;
  });

  // Per-day study activity for the heatmap.
  const sessions = await q("SELECT * FROM study_sessions WHERE user_id = ? AND kind = 'focus'", user.id);
  const logs = await q<{ at: number }>("SELECT at FROM review_logs WHERE user_id = ?", user.id);
  const perDay: Record<string, { sec: number; pomos: number; reviews: number }> = {};
  for (const s of sessions) {
    const k = dayKey(Number(s.start));
    const e = perDay[k] ?? { sec: 0, pomos: 0, reviews: 0 };
    e.sec += Number(s.duration_sec);
    if (s.completed === 1) e.pomos++;
    perDay[k] = e;
  }
  for (const l of logs) {
    const k = dayKey(Number(l.at));
    const e = perDay[k] ?? { sec: 0, pomos: 0, reviews: 0 };
    e.reviews++;
    perDay[k] = e;
  }

  const byDay: Record<string, typeof inMonth> = {};
  for (const i of inMonth) {
    (byDay[i.day] ??= []).push(i);
  }

  return NextResponse.json({
    exam,
    serverNow: now,
    month: `${y}-${String(mo + 1).padStart(2, "0")}`,
    plan: byDay,
    perDay,
    missed: await missedCount(user.id, now),
    totalPlanned: items.length,
    totalDone: items.filter((i) => i.status === "done").length,
  });
}
