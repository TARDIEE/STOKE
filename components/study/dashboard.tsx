"use client";

import { useEffect, useState } from "react";
import { CalendarDays, Flame, Play } from "lucide-react";
import { dayKey, fmtDur, useDerived, useStudy } from "@/lib/study-store";
import { SessionRow, greeting, type View } from "./shared";
import ExamCountdown from "./exam-countdown";
import { Spark } from "./spark";
import { SparkMotionToggle } from "./spark-motion";

export default function Dashboard({ onReview, onReRead, go, onOpenChapter, onOpenCalendar, onPlanExam }: {
  onReview: (s?: string | null, c?: string | null) => void;
  go: (v: View) => void;
  onOpenChapter: (subjectId: string, chapterId: string) => void;
  onOpenCalendar: () => void;
  onPlanExam: () => void;
  onReRead: (s?: string | null, c?: string | null) => void;
}) {
  const { data } = useStudy();
  const d = useDerived();
  if (!data) return null;
  return (
    <div>
      <div className="flex items-center gap-2 flex-wrap">
        <h1 className="text-2xl md:text-3xl font-bold tracking-tight">{greeting()}, {data.user.name || "Student"}</h1>
        <span className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full ml-auto" style={d.streak >= 2 ? { background: "var(--primary-bg)", color: "#6D28D9" } : { border: "1px solid var(--border)", color: "var(--ink-2)" }}>
          <Flame size={13} className="inline -mt-0.5" /> {d.streak >= 2 ? `${d.streak} day streak` : "0"}
        </span>
      </div>
      <NextStudySession onReview={onReview} onReRead={onReRead} onOpenChapter={onOpenChapter} onOpenCalendar={onOpenCalendar} onPlanExam={onPlanExam} />
      <ExamCountdown go={go} />
      <details className="mt-4">
        <summary className="cursor-pointer py-2 text-sm font-semibold">Other tasks & activity</summary>
        <DoToday onReview={onReview} onOpenChapter={onOpenChapter} go={go} />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mt-5">
        <StatCard label="Reviews Due" value={String(d.dueToday)} sub={d.overdue ? `${d.overdue} overdue` : "Due today"} action={() => onReview()} actionLabel="Start Review" />
        <StatCard label="Study Time" value={fmtDur(d.todayFocus)} sub="today" action={() => go("pomodoro")} actionLabel="Focus" />
        <StatCard label="Streak" value={d.streak >= 2 ? `${d.streak} days` : "—"} sub={d.streak >= 2 ? `longest ${d.longest}` : "study 2 days in a row"} action={() => go("profile")} actionLabel="Details" />
        <StatCard label="Pomodoros" value={String(d.todayPomos)} sub="completed today" action={() => go("pomodoro")} actionLabel="Start" />
      </div>

      <div className="card p-5 mt-4">
        <h3 className="font-bold">Recent Activity</h3>
        <div className="mt-2 text-sm flex flex-col gap-2">
          {data.sessions.slice(0, 4).map((s) => (
            <SessionRow key={s.id} sid={s.subjectId} cid={s.chapterId} text={`${fmtDur(s.durationSec)} · ${s.completed ? "Completed" : "Interrupted"}`} date={s.start} label={s.label} />
          ))}
          {data.sessions.length === 0 && <span style={{ color: "var(--ink-2)" }}>Your focus time will appear here after your first session.</span>}
        </div>
      </div>
      </details>
    </div>
  );
}

interface DoTodayTask {
  id: string;
  kind: "review" | "learn" | "preview" | "custom";
  quadrant: "q1" | "q2" | "q3" | "q4";
  refId: string;
  refSubject: string;
  title: string;
  detail: string;
  status: "open" | "done";
}

/** The Plan's "Do today" zone, surfaced on the home page. */
function DoToday({ onReview, onOpenChapter, go }: {
  onReview: (s?: string | null, c?: string | null) => void;
  onOpenChapter: (subjectId: string, chapterId: string) => void;
  go: (v: View) => void;
}) {
  const [tasks, setTasks] = useState<DoTodayTask[]>([]);
  const { pushToast } = useStudy();
  const [pending, setPending] = useState<string[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const openCount = tasks.length;
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/plan", { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error("Couldn’t load plan");
        return r.json();
      })
      .then((b) => {
        if (!controller.signal.aborted) {
          const items = Array.isArray(b.items) ? b.items : [];
          setTasks(items.filter((i: DoTodayTask) => i.quadrant === "q2" && i.status === "open"));
        }
      })
      .catch(() => { if (!controller.signal.aborted) setLoadError(true); })
      .finally(() => { if (!controller.signal.aborted) setLoaded(true); });
    return () => controller.abort();
  }, [attempt]);

  const toggle = async (it: DoTodayTask) => {
    if (pending.includes(it.id)) return;
    setPending((prev) => [...prev, it.id]);
    try {
      const res = await fetch(`/api/plan/${it.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "done" }) });
      if (!res.ok) throw new Error("Couldn’t save");
      setTasks((prev) => prev.filter((x) => x.id !== it.id));
    } catch {
      pushToast({ title: "Couldn’t mark the task done", body: "It’s still on your list. Tap again to retry." });
    } finally {
      setPending((prev) => prev.filter((id) => id !== it.id));
    }
  };

  const start = (it: DoTodayTask) => {
    if (it.kind === "custom") { toggle(it); return; }
    if (it.kind === "learn" && it.refId) { onOpenChapter(it.refSubject || "", it.refId); return; }
    onReview(it.refSubject || null, it.refId || null);
  };

  if (!loaded) return null;
  if (loadError) return (
    <div className="card mt-4 flex flex-wrap items-center justify-between gap-2 p-4 text-sm" role="alert">
      <span>Couldn’t load today’s tasks.</span>
      <button className="btn-primary min-h-11 px-4" onClick={() => { setLoadError(false); setLoaded(false); setAttempt((n) => n + 1); }}>Retry</button>
    </div>
  );
  if (tasks.length === 0) return null;

  return (
    <div className="card p-5 mt-4 min-w-0">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold text-lg">Do today · {openCount} left</h2>
        <button onClick={() => go("plan")} className="text-xs font-bold shrink-0" style={{ color: "#7C3AED" }}>Open plan →</button>
      </div>
      <p className="text-xs mt-0.5" style={{ color: "var(--ink-2)" }}>Due today & new learning</p>
      <div className="mt-3 flex flex-col gap-2">
        {tasks.slice(0, 5).map((it) => (
          <div key={it.id} className="p-3 rounded-xl flex items-center gap-3" style={{ background: "var(--bg)", border: "1px solid var(--border)" }}>
            <button onClick={() => toggle(it)} role="checkbox" aria-checked={false} disabled={pending.includes(it.id)} aria-label={`Mark ${it.title} done`}
              className="w-11 h-11 disabled:opacity-50 rounded-lg grid place-items-center shrink-0 transition-transform active:scale-90"
              style={{ background: "transparent", border: "2px solid var(--ink-2)" }}>
              {""}
            </button>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold break-words">{it.title}</div>
              {it.detail && <div className="text-xs truncate" style={{ color: "var(--ink-2)" }}>{it.detail}</div>}
            </div>
            <button onClick={() => start(it)} disabled={pending.includes(it.id)} className="min-h-11 disabled:opacity-50 text-xs font-bold px-3 py-1.5 rounded-lg text-white shrink-0 active:scale-95" style={{ background: "#7c3aed" }}>
              {it.kind === "custom" ? "Done" : it.kind === "learn" ? "Learn →" : it.kind === "preview" ? "Preview →" : "Review →"}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

function StatCard({ label, value, sub, action, actionLabel }: { label: string; value: string; sub: string; action: () => void; actionLabel: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs font-medium" style={{ color: "var(--ink-2)" }}>{label}</div>
      <div className="text-2xl font-bold mt-1 timer-tabular">{value}</div>
      <div className="text-[11px]" style={{ color: "var(--ink-2)" }}>{sub}</div>
      <button onClick={action} className="mt-2 text-xs font-bold" style={{ color: "#7C3AED" }}>{actionLabel} →</button>
    </div>
  );
}


type TodaySession = {
  id: string; title: string; status: "open" | "done"; kind: "learn" | "review" | "revision";
  chapterId: string; subjectId: string; estimateMin?: number;
};

function NextStudySession({ onReview, onReRead, onOpenChapter, onOpenCalendar, onPlanExam }: {
  onReview: (s?: string | null, c?: string | null) => void;
  onReRead: (s?: string | null, c?: string | null) => void;
  onOpenChapter: (s: string, c: string) => void;
  onOpenCalendar: () => void;
  onPlanExam: () => void;
}) {
  const { data, pushToast } = useStudy();
  const [today] = useState(() => dayKey(Date.now()));
  const [sessions, setSessions] = useState<TodaySession[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const hasExam = !!data?.user.examDate;
  useEffect(() => {
    if (!hasExam) return;
    const controller = new AbortController();
    fetch(`/api/schedule?month=${today.slice(0, 7)}`, { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        return await res.json() as { plan: Record<string, TodaySession[]> };
      })
      .then(({ plan }) => { if (!controller.signal.aborted) setSessions(plan[today] ?? []); })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [hasExam, today, attempt]);
  const task = sessions?.find((item) => item.status === "open");
  const complete = sessions?.filter((item) => item.status === "done").length ?? 0;
  const markDone = async () => {
    if (!task || saving) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/schedule/${task.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: "done" }),
      });
      if (!res.ok) throw new Error();
      setSessions((items) => items?.map((item) => item.id === task.id ? { ...item, status: "done" } : item) ?? []);
    } catch {
      pushToast({ title: "Couldn’t save", body: "Your task is still open. Tap again to retry." });
    } finally {
      setSaving(false);
    }
  };
  const start = () => {
    if (!task) return;
    if (task.kind === "review" && data?.cards.some((card) => card.chapterId === task.chapterId)) onReview(task.subjectId || null, task.chapterId || null);
    else if (task.kind === "revision") onReRead(task.subjectId || null, task.chapterId || null);
    else if (task.chapterId && task.subjectId) onOpenChapter(task.subjectId, task.chapterId);
    else onOpenCalendar();
  };

  return (
    <section className="card mt-4 p-4 sm:p-5" aria-labelledby="next-study-session">
      <div className="mb-3 flex min-w-0 items-center gap-3 rounded-2xl p-3" style={{ background: "var(--primary-bg)" }}>
        <Spark key={complete} mood={complete ? "cheer" : sessions?.length === 0 ? "rest" : "smile"} interactive />
        <div className="min-w-0">
          <p className="text-xs font-extrabold tracking-wide" style={{ color: "var(--ink-2)" }}>SPARK</p>
          <p className="mt-0.5 text-sm font-semibold" role="status">
            {complete ? (task ? "Nice work! One small win at a time." : "You did it! Today’s study plan is complete.") : sessions?.length === 0 ? "A quiet day. It’s okay to take a breather." : "Ready for one small win?"}
          </p>
        </div>
        <SparkMotionToggle compact />
      </div>
      <h2 className="mt-1 text-lg font-bold" id="next-study-session">{task ? "Your next study session" : hasExam ? "Today’s study plan" : "Get ready for your next exam"}</h2>
      {!hasExam ? <>
        <p className="mt-1 text-sm" style={{ color: "var(--ink-2)" }}>Pick your chapters and get a daily plan you can start right away.</p>
        <button className="btn-primary mt-3 min-h-11 px-4 text-sm" onClick={onPlanExam}>Plan an exam</button>
      </> : failed ? <div className="mt-2 flex flex-wrap items-center gap-2 text-sm" role="alert">
        <p>Couldn’t load today’s sessions.</p>
        <button className="btn-primary min-h-11 px-4" onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>Retry</button>
      </div> : !sessions ? <p className="mt-2 text-sm" role="status">Loading today’s sessions…</p> : task ? <>
        <p className="mt-1 break-words text-base font-medium">{task.title.replace(/^(Learn|Review(?: again)?|Final review):\s*/, "")}</p>
        <p className="mt-1 text-sm" style={{ color: "var(--ink-2)" }}>{task.kind === "learn" ? "Learn" : task.kind === "review" ? "Review" : "Practice"}{task.estimateMin ? ` · about ${task.estimateMin} min` : ""} · {complete ? `${complete} done · ` : ""}{sessions.length - complete} left today</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={start} className="btn-primary inline-flex min-h-11 items-center gap-2 px-4 text-sm"><Play size={16} aria-hidden="true" /> Start</button>
          <button onClick={() => void markDone()} disabled={saving} className="min-h-11 rounded-xl border px-4 text-sm font-semibold disabled:opacity-50" style={{ borderColor: "var(--border)" }}>Mark done</button>
        </div>
      </> : <p className="mt-1 text-sm" style={{ color: "var(--ink-2)" }}>{sessions.length ? "You’re done for today." : "No sessions scheduled today."}</p>}
      {hasExam && <button onClick={onOpenCalendar} className="mt-1 inline-flex min-h-11 items-center gap-2 text-sm font-semibold" aria-label="Today in Calendar"><CalendarDays size={16} aria-hidden="true" /> Today in Calendar <span aria-hidden="true">→</span></button>}
    </section>
  );
}
