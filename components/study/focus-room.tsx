"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { BookOpen, ChevronLeft, ChevronRight } from "lucide-react";
import { fmtClock, useStudy } from "@/lib/study-store";

type PinWindow = Window & {
  __stokeScreenPinning?: boolean;
  ReactNativeWebView?: { postMessage(data: string): void };
};
const pinWindow = () => window as PinWindow;
const canPin = () => Boolean(pinWindow().__stokeScreenPinning && pinWindow().ReactNativeWebView);
const pinUnavailable = () => false;
function subscribeToPinCapability(notify: () => void) {
  window.addEventListener("stoke:pin-available", notify);
  return () => window.removeEventListener("stoke:pin-available", notify);
}

function StudySpark({ animate }: { animate: boolean }) {
  return (
    <svg className="stoke-focus-spark" viewBox="0 0 190 136" aria-hidden="true" fill="none" data-study-spark="">
      <ellipse cx="95" cy="119" rx="67" ry="10" fill="var(--primary)" opacity=".14" />
      <path d="M61 91v19H46m45-18v18h13" stroke="#583081" strokeWidth="9" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M81 17c-4 13 5 20 15 29 9 8 15 17 15 30 0 17-14 29-34 29S43 94 43 77c0-13 7-23 16-34 0 8 4 12 8 13-3-16 2-31 14-39Z" fill="#ff8736" />
      <path d="M77 50c8 2 10 6 11 12 11 5 17 13 17 22 0 11-12 19-27 19s-27-8-27-19c0-12 18-20 26-34Z" fill="#ffd978" />
      <path d="M51 59q22 9 55-1l4 9q-30 10-62 2Z" fill="#783ec7" />
      <path d="M50 64q-13-1-19 9l12 1-5 8q12-1 17-12" fill="#a174e5" />
      <ellipse cx="69" cy="79" rx="3.3" ry="4" fill="#351741" />
      <ellipse cx="86" cy="79" rx="3.3" ry="4" fill="#351741" />
      <path d="M74 88q5 4 8-1" stroke="#351741" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M116 93q9-5 19 0l-2 20q-12-5-23 1l-26-4 3-19q16-1 29 2Z" fill="#7950b4" />
      <path d="M114 91q9-8 24-4l-3 20q-11-2-24 6l-24-5 4-18q13-3 23 1Z" fill="#fff1d2" />
      <path d="m113 93-3 15m8-13 12-4m-13 9 11-4m-32-1 10 3m-11 2 10 3" stroke="#a8758d" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M60 94q9 10 21 8" stroke="#ff8736" strokeWidth="9" strokeLinecap="round" />
      <g className={animate ? "stoke-focus-write" : undefined}>
        <path d="M98 90q9-2 14 4" stroke="#ff8736" strokeWidth="8" strokeLinecap="round" />
        <path d="m106 103 11-23" stroke="#643a95" strokeWidth="4" strokeLinecap="round" />
        <path d="m106 103-1 4m12-27 1-2" stroke="#d9854f" strokeWidth="3" strokeLinecap="round" />
      </g>
      <path d="M137 25q2 7 9 9-7 2-9 9-2-7-9-9 7-2 9-9Zm18 22q1 4 5 5-4 1-5 5-1-4-5-5 4-1 5-5Z" fill="var(--primary)" opacity=".75" />
    </svg>
  );
}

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
  const { data, pomoRemaining, pomoEndsAt, pomoSubjectId, pomoChapterId, pomoLabel } = useStudy();
  const [confirming, setConfirming] = useState(false);
  const [pinStatus, setPinStatus] = useState("");
  const pinSupported = useSyncExternalStore(subscribeToPinCapability, canPin, pinUnavailable);
  useEffect(() => {
    const report = (event: Event) => {
      const status = (event as CustomEvent<string>).detail;
      setPinStatus(status === "requested" ? "Confirm the pin in Android. You can unpin anytime." : status === "already-pinned" ? "Android is already pinning this screen." : status === "busy" ? "Android is already handling your pin request." : status === "unavailable" ? "Android couldn’t start screen pinning. You can keep focusing here." : "");
    };
    window.addEventListener("stoke:pin-result", report);
    return () => {
      window.removeEventListener("stoke:pin-result", report);
      if (pomoEndsAt && canPin()) pinWindow().ReactNativeWebView?.postMessage(JSON.stringify({ type: "stoke.focus.unpin", deadline: pomoEndsAt }));
    };
  }, [pomoEndsAt]);
  const [animate, setAnimate] = useState(true);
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
        <StudySpark animate={animate && !confirming} />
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
            <button type="button" aria-pressed={!animate} className="stoke-focus-motion-button" onClick={() => setAnimate((value) => !value)}>{animate ? "Pause Spark animation" : "Animate Spark"}</button>
          </>}
        </div>
        {pinSupported && pomoEndsAt && !confirming && (
          <div>
            <button type="button" className="stoke-focus-button" onClick={() => {
              pinWindow().ReactNativeWebView?.postMessage(JSON.stringify({ type: "stoke.focus.pin", deadline: pomoEndsAt }));
            }}>Pin screen on Android</button>
            {pinStatus && <p className="mt-1 text-xs" role="status" style={{ color: "var(--ink-2)" }}>{pinStatus}</p>}
          </div>
        )}
      </div>
    </main>
  );
}
