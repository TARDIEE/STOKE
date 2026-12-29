import { NextResponse } from "next/server";
import { currentUser } from "@/lib/server/auth";
import { batch, q, q1 } from "@/lib/server/db";
import { uid } from "@/lib/server/util";
import {
  buildExamPlan, calendarDay, daysBetween, examDayTimestamp, MAX_CHAPTERS, MAX_DAILY_MINUTES,
  MAX_EXAM_DAYS, MIN_DAILY_MINUTES, parseChapterEntries, SCOPED_EXAM_ID, taskKey, validDay,
  type ExamDraft, type ExamPreview, type PlanChapter, type PlannedSession,
} from "@/lib/exam-plan";

type Saved = { title: string; examDay: string; dailyMinutes: number; timeZone: string; chapterIds: string[] };
type ChapterRow = { id: string; name: string; subject_id: string; subject_name: string; weight: number; topics: string };
type SubjectRow = { id: string; name: string };
type Statement = { sql: string; args: unknown[] };

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

async function savedPlan(userId: string) {
  const row = await q1<{ id: string; settings: string }>(
    "SELECT p.id, p.settings FROM exam_plans p JOIN users u ON u.id = p.user_id WHERE p.user_id = ? AND u.exam_id = ?",
    userId, SCOPED_EXAM_ID
  );
  return row ? { id: row.id, config: JSON.parse(row.settings) as Saved } : null;
}

export async function GET() {
  const user = await currentUser();
  if (!user) return bad("Not signed in.", 401);
  const plan = await savedPlan(user.id);
  return NextResponse.json({ plan: plan?.config ?? null });
}

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return bad("Not signed in.", 401);
  const body = await req.json().catch(() => null);
  const input = body?.draft as Partial<ExamDraft> | undefined;
  if (!input || !["preview", "save"].includes(body?.action)) return bad("Choose the exam, chapters and study time first.");

  const title = typeof input.title === "string" ? input.title.trim() : "";
  if (!title || title.length > 80) return bad("Enter an exam name of 1–80 characters.");
  const examDay = typeof input.examDay === "string" ? input.examDay : "";
  if (!validDay(examDay)) return bad("Enter a valid exam date.");
  const timeZone = typeof input.timeZone === "string" && input.timeZone.length <= 80 ? input.timeZone : "";
  const now = Date.now();
  let today: string;
  try { today = calendarDay(now, timeZone); }
  catch { return bad("Couldn’t read your time zone. Reload the page and try again."); }
  const availableDays = daysBetween(today, examDay);
  if (availableDays < 1 || availableDays > MAX_EXAM_DAYS) return bad("Choose an exam date from tomorrow through the next year.");
  const dailyMinutes = input.dailyMinutes;
  if (typeof dailyMinutes !== "number" || !Number.isInteger(dailyMinutes) || dailyMinutes < MIN_DAILY_MINUTES || dailyMinutes > MAX_DAILY_MINUTES) {
    return bad(`Choose ${MIN_DAILY_MINUTES}–${MAX_DAILY_MINUTES} minutes per day.`);
  }
  if (!Array.isArray(input.chapterIds) || input.chapterIds.length > MAX_CHAPTERS || !input.chapterIds.every((id) => typeof id === "string" && id.length < 128)) {
    return bad(`Select up to ${MAX_CHAPTERS} chapters.`);
  }
  const pasted = typeof input.pastedChapters === "string" ? input.pastedChapters : "";
  if (pasted.length > 12_000) return bad("The pasted chapter list is too long.");
  const pastedSubject = typeof input.pastedSubject === "string" ? input.pastedSubject.trim() : "";
  const pastedEntries = parseChapterEntries(pasted, pastedSubject);
  if (pastedEntries.some((entry) => !entry.subject || entry.subject.length > 80)) return bad("Give each pasted chapter a subject, or add a default subject.");

  const [library, subjects, oldPlan] = await Promise.all([
    q<ChapterRow>(`SELECT c.id, c.name, c.subject_id, c.weight, c.topics, s.name AS subject_name
                  FROM chapters c JOIN subjects s ON s.id = c.subject_id AND s.user_id = c.user_id
                  WHERE c.user_id = ? ORDER BY s.created_at, c.ord, c.created_at`, user.id),
    q<SubjectRow>("SELECT id, name FROM subjects WHERE user_id = ? ORDER BY created_at", user.id),
    savedPlan(user.id),
  ]);
  const byId = new Map(library.map((chapter) => [chapter.id, chapter]));
  const requested = [...new Set(input.chapterIds)];
  if (requested.some((id) => !byId.has(id))) return bad("A selected chapter is no longer in your library. Refresh and choose chapters again.", 409);
  const asChapter = (row: ChapterRow): PlanChapter => {
    let topics = 0;
    try { const parsed: unknown = JSON.parse(row.topics); if (Array.isArray(parsed)) topics = parsed.filter((v) => typeof v === "string" && v.trim()).length; }
    catch { /* fall back to chapter weight */ }
    return { id: row.id, title: row.name, subject: row.subject_name, subjectId: row.subject_id, blocks: Math.min(4, Math.max(1, Math.ceil(topics / 2), Math.ceil(Number(row.weight || 1) / 2))) };
  };
  const selection = new Map(requested.map((id) => [id, asChapter(byId.get(id)!)]));
  const subjectsByName = new Map(subjects.map((subject) => [subject.name.toLowerCase(), subject]));
  const pendingSubjects = new Map<string, SubjectRow>();
  const pastedUnique = new Set<string>();
  for (const [index, entry] of pastedEntries.entries()) {
    const subjectKey = entry.subject.toLowerCase();
    const key = JSON.stringify([subjectKey, entry.title.toLowerCase()]);
    if (pastedUnique.has(key)) continue;
    pastedUnique.add(key);
    const subject = subjectsByName.get(subjectKey);
    const existing = subject && library.find((row) => row.subject_id === subject.id && row.name.toLowerCase() === entry.title.toLowerCase());
    if (existing) selection.set(existing.id, asChapter(existing));
    else {
      const newSubject = subject ?? pendingSubjects.get(subjectKey) ?? { id: `__subject_${index}`, name: entry.subject };
      if (!subject) pendingSubjects.set(subjectKey, newSubject);
      const id = `__pasted_${index}`;
      selection.set(id, { id, title: entry.title, subject: newSubject.name, subjectId: newSubject.id, blocks: 1 });
    }
  }
  if (!selection.size || selection.size > MAX_CHAPTERS) return bad(`Choose between 1 and ${MAX_CHAPTERS} chapters.`);
  const continuePlan = oldPlan && oldPlan.config.examDay >= today ? oldPlan : null;
  const done = continuePlan ? await q<{ day: string; kind: PlannedSession["kind"]; title: string; chapter_id: string; estimate_min: number }>(
    "SELECT day, kind, title, chapter_id, estimate_min FROM schedule WHERE user_id = ? AND plan_id = ? AND status = 'done'",
    user.id, continuePlan.id
  ) : [];
  const existingMinutes: Record<string, number> = {};
  for (const task of done) existingMinutes[task.day] = (existingMinutes[task.day] ?? 0) + Number(task.estimate_min);
  const preview = buildExamPlan({
    startDay: today, examDay, dailyMinutes, chapters: [...selection.values()],
    completed: new Set(done.map((task) => taskKey({ ...task, chapterId: task.chapter_id }))), existingMinutes,
  });
  const signature = signatureOf(preview, [...selection.keys()]);
  if (body.action === "preview") return NextResponse.json({ preview, signature });
  if (signature !== body.signature) return bad("The plan changed since you previewed it. Review the new dates before saving.", 409);
  if (!preview.fittedChapters) return bad("No complete chapters fit yet. Increase study time, move the date, or choose fewer chapters.");

  const planId = continuePlan?.id ?? uid();
  const statements: Statement[] = [];
  const newChapters = [...selection.values()].filter((item) => item.id.startsWith("__pasted_"));
  const subjectIds = new Map<string, string>();
  for (const subject of pendingSubjects.values()) {
    const id = uid();
    subjectIds.set(subject.id, id);
    statements.push({
      sql: "INSERT INTO subjects (id, user_id, name, created_at) VALUES (?, ?, ?, ?)",
      args: [id, user.id, subject.name, now],
    });
  }
  const identities = new Map<string, string>();
  for (const [index, chapter] of newChapters.entries()) {
    const id = uid();
    identities.set(chapter.id, id);
    statements.push({
      sql: "INSERT INTO chapters (id, user_id, subject_id, name, ord, weight, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      args: [id, user.id, subjectIds.get(chapter.subjectId) ?? chapter.subjectId, chapter.title, library.length + index, 1, now + index],
    });
  }
  // This replaces only the open calendar. The library and completed study history are untouched.
  statements.push({ sql: "DELETE FROM schedule WHERE user_id = ? AND status = 'open'", args: [user.id] });
  for (const [index, task] of preview.tasks.entries()) statements.push({
    sql: "INSERT INTO schedule (id, user_id, day, kind, chapter_id, subject_id, title, status, created_at, plan_id, estimate_min) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)",
    args: [uid(), user.id, task.day, task.kind, identities.get(task.chapterId) ?? task.chapterId,
      subjectIds.get(task.subjectId) ?? task.subjectId, task.title, now + index, planId, task.minutes],
  });
  const config: Saved = { title, examDay, dailyMinutes, timeZone, chapterIds: [...selection.keys()].map((id) => identities.get(id) ?? id) };
  statements.push({
    sql: "INSERT INTO exam_plans (user_id, id, settings) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET id = excluded.id, settings = excluded.settings",
    args: [user.id, planId, JSON.stringify(config)],
  }, {
    sql: "UPDATE users SET exam_id = ?, exam_name = ?, exam_date = ?, onboarded = 1 WHERE id = ?",
    args: [SCOPED_EXAM_ID, title, examDayTimestamp(examDay, timeZone), user.id],
  });
  await batch(statements);
  return NextResponse.json({ ok: true, plan: config, preview });
}

function signatureOf(preview: ExamPreview, chapterIds: string[]) {
  return JSON.stringify([preview.startDay, preview.examDay, preview.dailyMinutes, chapterIds,
    preview.tasks.map(({ day, kind, chapterId, title, minutes }) => [day, kind, chapterId, title, minutes]),
    preview.unscheduled.map(({ subject, title }) => [subject, title])]);
}
