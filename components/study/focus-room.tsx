"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { BookOpen, ChevronLeft, ChevronRight } from "lucide-react";
import { fmtClock, useStudy } from "@/lib/study-store";

import { SparkMotion, SparkMotionToggle } from "./spark-motion";

function readingPages(value: string) {
  const words = value.trim().split(/\s+/).filter(Boolean);
  const pages: string[] = [];
  let page = "";
  for (const word of words) {
    if (page && page.length + word.length + 1 > 300) { pages.push(page); page = ""; }
    page += (page ? " " : "") + word;
  }
  if (page) pages.push(page);
  return pages;
}

export default function FocusRoom({ onEnd }: { onEnd: () => void }) {
  const { data, pomoRemaining, pomoSubjectId, pomoChapterId, pomoLabel } = useStudy();
  const [confirming, setConfirming] = useState(false);
  const [page, setPage] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const chapter = data?.chapters.find(({ id }) => id === pomoChapterId);
  const subject = data?.subjects.find(({ id }) => id === pomoSubjectId);
  const notes = chapter?.notes?.trim() || chapter?.description || "";
  const pages = useMemo(() => readingPages(notes), [notes]);
  const index = Math.min(page, Math.max(0, pages.length - 1));
  useEffect(() => {
    const previous = document.title;
    document.title = "Focus room · Stoke";
    heading.current?.focus();
    return () => { document.title = previous; };
  }, []);

  return (
    <main className="stoke-focus-screen" aria-labelledby="focus-room-title">
      <div className="stoke-focus-content">
        <header>
          <p className="stoke-focus-kicker">STOKE · FOCUS ROOM</p>
          <h1 id="focus-room-title" ref={heading} tabIndex={-1} className="text-xl font-extrabold">One thing at a time</h1>
        </header>
        <SparkMotion look="study" stage="focus" active={!confirming} />
        <div>
          <div className="stoke-focus-timer" role="timer" aria-live="off">{fmtClock(pomoRemaining)}</div>
          <p className="mt-1 text-sm font-semibold">{chapter?.name ?? subject?.name ?? (pomoLabel === "reread" ? "Re-read" : "Study time")}</p>
        </div>
        <section className="stoke-focus-reading" aria-labelledby="focus-reading-title">
          <h2 id="focus-reading-title" className="flex items-center justify-center gap-1.5 text-sm font-extrabold"><BookOpen aria-hidden="true" size={16} /> Reading</h2>
          <p className="mt-2 whitespace-pre-wrap break-words text-sm" style={{ color: "var(--ink-2)" }} aria-live="polite">
            {pages[index] || "Open your book to the chapter you picked. Read one section, then jot down what you remember."}
          </p>
          {pages.length > 1 && <div className="mt-1 flex items-center justify-center gap-2">
            <button type="button" className="stoke-focus-page" aria-label="Previous reading page" disabled={index === 0} onClick={() => setPage(index - 1)}><ChevronLeft size={17} aria-hidden="true" /></button>
            <span className="text-xs font-semibold">{index + 1} / {pages.length}</span>
            <button type="button" className="stoke-focus-page" aria-label="Next reading page" disabled={index === pages.length - 1} onClick={() => setPage(index + 1)}><ChevronRight size={17} aria-hidden="true" /></button>
          </div>}
        </section>
        <div className="stoke-focus-controls">
          {confirming ? <>
            <p className="w-full text-sm font-semibold" role="status">End this session early? It won’t count as completed.</p>
            <button type="button" className="btn-primary min-h-11 px-4 text-sm" onClick={() => setConfirming(false)}>Keep focusing</button>
            <button type="button" className="stoke-focus-button" onClick={onEnd}>End session</button>
          </> : <>
            <button type="button" className="stoke-focus-button" onClick={() => setConfirming(true)}>End focus</button>
            <SparkMotionToggle />
          </>}
        </div>
      </div>
    </main>
  );
}
