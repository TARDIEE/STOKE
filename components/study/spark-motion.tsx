"use client";

import Image from "next/image";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

type SparkLook = "ember" | "cosmic" | "study";

const STORAGE_KEY = "stoke.spark-motion";
const PREFERENCE_EVENT = "stoke:spark-motion";
let sessionEnabled = true;

function motionEnabled() {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    return saved === null ? sessionEnabled : saved !== "off";
  } catch { return sessionEnabled; }
}

function subscribe(listener: () => void) {
  window.addEventListener(PREFERENCE_EVENT, listener);
  window.addEventListener("storage", listener);
  return () => {
    window.removeEventListener(PREFERENCE_EVENT, listener);
    window.removeEventListener("storage", listener);
  };
}

export function useSparkMotion() {
  return useSyncExternalStore(subscribe, motionEnabled, () => true);
}

export function SparkMotionToggle({ compact = false }: { compact?: boolean }) {
  const enabled = useSparkMotion();
  return (
    <button
      type="button"
      className="spark-motion-toggle"
      data-compact={compact}
      aria-pressed={enabled}
      aria-label="Animate Spark"
      onClick={() => {
        sessionEnabled = !motionEnabled();
        try { localStorage.setItem(STORAGE_KEY, sessionEnabled ? "on" : "off"); }
        catch { /* Keep the preference in memory when storage is unavailable. */ }
        window.dispatchEvent(new Event(PREFERENCE_EVENT));
      }}
    >{compact ? (enabled ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />) : (enabled ? "Pause Spark animation" : "Animate Spark")}</button>
  );
}

function documentVisible() {
  return document.visibilityState !== "hidden";
}

function subscribeToVisibility(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

export function SparkMotion({ look, stage = "tile", active = true, wave = false }: {
  look: SparkLook;
  stage?: "tile" | "focus" | "showcase";
  active?: boolean;
  wave?: boolean;
}) {
  const frame = useRef<HTMLSpanElement>(null);
  const visible = useSyncExternalStore(subscribeToVisibility, documentVisible, () => true);
  const [onScreen, setOnScreen] = useState(true);
  const enabled = useSparkMotion();

  useEffect(() => {
    const observer = "IntersectionObserver" in window
      ? new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting))
      : null;
    if (frame.current) observer?.observe(frame.current);
    return () => observer?.disconnect();
  }, []);

  return (
    <span ref={frame} className="spark-motion" aria-hidden="true"
      data-spark-look={look} data-spark-stage={stage} data-spark-wave={wave}
      data-spark-running={enabled && active && visible && onScreen}>
      <span className="spark-motion-body">
        <Image src={`/spark/${look}.webp`} width={640} height={640} alt="" unoptimized loading="eager" draggable={false} />
      </span>
      {look === "cosmic" && <span className="spark-motion-constellation"><i /><i /><i /></span>}
      {look === "study" && <span className="spark-motion-ink"><i /><i /><i /></span>}
    </span>
  );
}
