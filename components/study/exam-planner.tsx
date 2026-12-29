"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { CalendarDays, Check, X } from "lucide-react";
import {
  MAX_CHAPTERS, MAX_DAILY_MINUTES, MIN_DAILY_MINUTES, parseChapterEntries, shiftDay, validDay,
  type ExamDraft, type ExamPreview,
} from "@/lib/exam-plan";
import { dayKey, useStudy } from "@/lib/study-store";

type SavedDraft = Pick<ExamDraft, "title" | "examDay" | "chapterIds" | "dailyMinutes" | "timeZone">;
type PreviewResponse = { preview: ExamPreview; signature: string };
const inputStyle = { border: "1px solid var(--border)", background: "var(--bg)" };
const inputClass = "mt-1 block w-full min-h-11 rounded-xl px-3 py-2 text-base sm:text-sm";
const secondary = "min-h-11 rounded-xl px-4 py-2 text-sm font-semibold";
const dayLabel = (day: string) => new Date(day + "T12:00:00").toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

export default function ExamPlanner({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { data, refresh, pushToast } = useStudy();
  const [today] = useState(() => dayKey(Date.now()));
  const [step, setStep] = useState(0);
  const [draft, setDraft] = useState<ExamDraft>(() => ({
    title: "", examDay: "", chapterIds: [], pastedSubject: "", pastedChapters: "", dailyMinutes: 45,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
  }));
  const [search, setSearch] = useState("");
  const [showPaste, setShowPaste] = useState(false);
  const [busy, setBusy] = useState<"load" | "preview" | "save" | null>("load");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [hasExisting, setHasExisting] = useState(false);
  const [showAllDays, setShowAllDays] = useState(false);
  const dialog = useRef<HTMLFormElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/exam-plan", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        return await res.json() as { plan: SavedDraft | null };
      })
      .then(({ plan }) => {
        if (controller.signal.aborted || !plan || plan.examDay < today) return;
        setHasExisting(true);
        setDraft((current) => ({
          ...current, ...plan,
          chapterIds: plan.chapterIds.filter((id) => data?.chapters.some((chapter) => chapter.id === id)),
        }));
      })
      .catch(() => { if (!controller.signal.aborted) setError("Couldn’t load the current exam plan. Close and reopen to retry."); })
      .finally(() => { if (!controller.signal.aborted) setBusy(null); });
    return () => controller.abort();
    // The wizard is keyed when opened; do not overwrite a draft after saving or refreshing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    return () => { if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) previouslyFocused.focus(); };
  }, []);

  useEffect(() => { heading.current?.focus(); }, [step]);

  const onKeyDown = (event: KeyboardEvent<HTMLFormElement>) => {
    if (event.key === "Escape" && busy !== "save") { event.preventDefault(); onClose(); return; }
    if (event.key !== "Tab") return;
    const candidates = [...(dialog.current?.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled),textarea:not(:disabled)") ?? [])]
      .filter((element) => element.getClientRects().length > 0);
    const first = candidates[0], last = candidates.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && (document.activeElement === first || document.activeElement === heading.current)) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  };

  const field = <K extends keyof ExamDraft>(key: K, value: ExamDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }));
    setPreview(null);
    setError("");
  };
  const choose = (id: string) => {
    setDraft((current) => ({ ...current, chapterIds: current.chapterIds.includes(id) ? current.chapterIds.filter((value) => value !== id) : [...current.chapterIds, id] }));
    setPreview(null);
    setError("");
  };
  const pasted = parseChapterEntries(draft.pastedChapters, draft.pastedSubject);
  const pastedCount = pasted.length;
  const chapters = data?.chapters ?? [];
  const subjects = data?.subjects ?? [];
  const visible = chapters.filter((chapter) => `${chapter.name} ${subjects.find((subject) => subject.id === chapter.subjectId)?.name ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()));
  const totalSelected = draft.chapterIds.length + pastedCount;

  const request = async (action: "preview" | "save") => {
    if (busy) return;
    setBusy(action);
    setError("");
    try {
      const res = await fetch("/api/exam-plan", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, draft, signature: preview?.signature }),
      });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 409 && action === "save") setPreview(null);
        throw new Error(json.error || "Please try again.");
      }
      if (action === "preview") {
        setPreview(json as PreviewResponse);
        setShowAllDays(false);
      } else {
        await refresh().catch(() => {});
        pushToast({ title: "Study plan saved", body: "Your first task is ready in Calendar." });
        onSaved();
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : "Couldn’t update the plan.");
    } finally {
      setBusy(null);
    }
  };

  const next = (event: FormEvent) => {
    event.preventDefault();
    if (step === 0) {
      if (!draft.title.trim()) { setError("Enter an exam name."); return; }
      if (!validDay(draft.examDay) || draft.examDay <= today) { setError("Choose an exam date after today."); return; }
      setStep(1);
    } else if (step === 1) {
      if (!totalSelected) { setError("Choose or paste at least one chapter."); return; }
      if (totalSelected > MAX_CHAPTERS) { setError(`Choose up to ${MAX_CHAPTERS} chapters.`); return; }
      if (pasted.some((chapter) => !chapter.subject)) { setError("Type Subject: Chapter on each line, or add a default subject."); return; }
      setStep(2);
    } else if (!preview) { void request("preview"); return; }
    else { void request("save"); return; }
    setError("");
  };

  const daily = new Map<string, ExamPreview["tasks"]>();
  for (const task of preview?.preview.tasks ?? []) daily.set(task.day, [...(daily.get(task.day) ?? []), task]);
  const displayDays = [...daily].slice(0, showAllDays ? daily.size : 5);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto overscroll-contain bg-black/50 p-3 sm:p-5" role="dialog" aria-modal="true" aria-labelledby="exam-planner-name">
      <form ref={dialog} onKeyDown={onKeyDown} onSubmit={next} className="card mx-auto my-2 w-full max-w-xl p-4 sm:my-8 sm:p-6">
        <header className="flex items-start gap-3">
          <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl" style={{ background: "var(--primary-bg)" }}><CalendarDays size={19} aria-hidden="true" /></span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold" style={{ color: "var(--ink-2)" }}>Step {step + 1} of 3</p>
            <h2 ref={heading} tabIndex={-1} id="exam-planner-name" className="text-lg font-bold">{["Plan an exam", "Choose your chapters", "Study time & preview"][step]}</h2>
          </div>
          <button type="button" onClick={onClose} disabled={busy === "save"} className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-xl" style={inputStyle} aria-label="Close exam planner"><X size={18} /></button>
        </header>

        {busy === "load" ? <p className="mt-4 text-sm" role="status">Loading your exam plan…</p> : step === 0 ? (
          <div className="mt-4 space-y-3">
            <p className="text-sm" style={{ color: "var(--ink-2)" }}>Set the date. Next, choose only the chapters your school will test.</p>
            <label className="block text-sm font-semibold">Exam name
              <input value={draft.title} onChange={(event) => field("title", event.target.value)} placeholder="Class 12 Terminal Exam" maxLength={80} className={inputClass} style={inputStyle} />
            </label>
            <label className="block text-sm font-semibold">Exam date
              <input type="date" min={shiftDay(today, 1)} max={shiftDay(today, 366)} value={draft.examDay} onChange={(event) => field("examDay", event.target.value)} className={inputClass} style={inputStyle} />
            </label>
          </div>
        ) : step === 1 ? (
          <div className="mt-4">
            <p className="text-sm" style={{ color: "var(--ink-2)" }}>Other chapters stay in your library and won’t be scheduled for this exam.</p>
            {chapters.length > 0 && <>
              <label className="mt-3 block text-sm font-semibold">Search your chapters
                <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} className={inputClass} style={inputStyle} placeholder="Chapter or subject" />
              </label>
              <div className="mt-2 max-h-60 divide-y overflow-y-auto rounded-xl border px-2" style={{ borderColor: "var(--border)" }} role="group" aria-label="Chapters in your library">
                {visible.map((chapter) => (
                  <label key={chapter.id} className="flex min-h-11 cursor-pointer items-center gap-3 px-1 py-2">
                    <input type="checkbox" checked={draft.chapterIds.includes(chapter.id)} onChange={() => choose(chapter.id)} className="h-5 w-5 shrink-0 accent-violet-600" />
                    <span className="min-w-0 break-words text-sm">{chapter.name}<small className="block" style={{ color: "var(--ink-2)" }}>{subjects.find((subject) => subject.id === chapter.subjectId)?.name}</small></span>
                  </label>
                ))}
                {!visible.length && <p className="p-2 text-sm">No matching chapters.</p>}
              </div>
            </>}
            <button type="button" onClick={() => setShowPaste((value) => !value)} aria-expanded={showPaste || !chapters.length} className={`mt-3 ${secondary}`} style={inputStyle}>Paste chapters</button>
            {(showPaste || !chapters.length) && <div className="mt-2 space-y-2 rounded-xl p-3" style={{ background: "var(--bg)" }}>
              <label className="block text-sm font-semibold">Default subject (optional)
                <input value={draft.pastedSubject} onChange={(event) => field("pastedSubject", event.target.value)} placeholder="Physics" maxLength={80} className={inputClass} style={inputStyle} />
              </label>
              <label className="block text-sm font-semibold">Chapters (one per line)
                <textarea value={draft.pastedChapters} onChange={(event) => field("pastedChapters", event.target.value)} placeholder={"Physics: Electrostatics\nMaths: Differentiation"} rows={4} maxLength={12000} className={inputClass} style={inputStyle} />
              </label>
              <p className="text-xs" style={{ color: "var(--ink-2)" }}>Use “Subject: Chapter” for mixed subjects. New chapters are added only when you save.</p>
            </div>}
            <p className="mt-2 text-sm" role="status">{totalSelected} selected</p>
          </div>
        ) : (
          <div className="mt-4">
            <label className="block text-sm font-semibold">Minutes you can study per day
              <input type="number" min={MIN_DAILY_MINUTES} max={MAX_DAILY_MINUTES} step={1} value={draft.dailyMinutes || ""} onChange={(event) => field("dailyMinutes", Number(event.target.value))} className={inputClass} style={inputStyle} />
            </label>
            <p className="mt-2 text-xs" style={{ color: "var(--ink-2)" }}>Time estimates are a starting point, not a guarantee. You can change the plan later.</p>
            {preview && <div className="mt-4 space-y-3">
              <div className="rounded-xl p-3 text-sm" style={{ background: "var(--primary-bg)" }} role="status">
                <b>{preview.preview.fittedChapters} of {preview.preview.totalChapters} chapters fit</b><br />
                {preview.preview.tasks.length} upcoming sessions · about {preview.preview.estimatedMinutes} minutes total
              </div>
              {preview.preview.unscheduled.length > 0 && <div className="rounded-xl border p-3 text-sm" style={{ borderColor: "var(--border)" }}>
                <b>Won’t fit at this pace</b>
                <ul className="mt-1 list-disc space-y-1 pl-4">{preview.preview.unscheduled.map((item, i) => <li key={i}>{item.subject ? `${item.subject} · ` : ""}{item.title}</li>)}</ul>
                <p className="mt-2">Add study time or choose different chapters. Anything that doesn’t fit stays in your library.</p>
              </div>}
              {preview.preview.bufferDays.length > 0 && <p className="text-sm">Catch-up time: {preview.preview.bufferDays.map(dayLabel).join(", ")}.</p>}
              <ol className="space-y-2">
                {displayDays.map(([day, tasks]) => <li key={day} className="rounded-xl border p-3 text-sm" style={{ borderColor: "var(--border)" }}>
                  <b>{dayLabel(day)}</b> · {tasks.reduce((total, task) => total + task.minutes, 0)} min
                  <ul className="mt-1 space-y-1">{tasks.map((task, i) => <li key={i}>{task.title}</li>)}</ul>
                </li>)}
              </ol>
              {daily.size > 5 && <button type="button" className={secondary} style={inputStyle} onClick={() => setShowAllDays((value) => !value)}>{showAllDays ? "Show fewer days" : `Show all ${daily.size} study days`}</button>}
              {(hasExisting || data?.user.examDate) ? <p className="text-xs" style={{ color: "var(--ink-2)" }}>Saving replaces open Calendar tasks. Your library and completed work stay.</p> : null}
            </div>}
          </div>
        )}
        {error && <p className="mt-3 text-sm font-semibold" style={{ color: "var(--ink)" }} role="alert">{error}</p>}
        <footer className="mt-4 flex flex-wrap gap-2">
          {step > 0 && <button type="button" className={secondary} style={inputStyle} disabled={!!busy} onClick={() => { setStep((value) => value - 1); setError(""); }}>Back</button>}
          <button type="submit" disabled={!!busy || (step === 2 && !!preview && !preview.preview.fittedChapters)}
            className="btn-primary inline-flex min-h-11 flex-1 items-center justify-center gap-2 px-4 text-sm disabled:opacity-50">
            {busy === "preview" ? "Building preview…" : busy === "save" ? "Saving…" : step < 2 ? "Continue" : preview ? <><Check size={16} aria-hidden="true" /> Save study plan</> : "Preview plan"}
          </button>
        </footer>
      </form>
    </div>
  );
}
