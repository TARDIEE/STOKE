"use client";

import Image from "next/image";
import { Pause, Play } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

type SparkLook = "ember" | "cosmic" | "study";
const PERFORMANCES: Record<SparkLook, string> = { ember: "welcome", cosmic: "win", study: "focus" };
const MOTION_QUERY = "(prefers-reduced-motion: reduce)";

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

function reducedMotion() {
  return window.matchMedia(MOTION_QUERY).matches;
}

function subscribeToSystemMotion(listener: () => void) {
  const media = window.matchMedia(MOTION_QUERY);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

function documentVisible() {
  return document.visibilityState !== "hidden";
}

function subscribeToVisibility(listener: () => void) {
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
}

function SparkFrames({ still, animation, onFail }: { still: string; animation: string | null; onFail: () => void }) {
  const [ready, setReady] = useState(false);
  return (
    <span className="spark-motion-body" data-spark-frames-ready={ready}>
      <Image src={still} width={640} height={640} alt="" unoptimized loading="eager" draggable={false} />
      {animation && (
        <Image className="spark-acting-frame" src={animation} width={640} height={640} alt=""
          unoptimized loading="eager" draggable={false} onLoad={() => setReady(true)} onError={onFail} />
      )}
    </span>
  );
}

export function SparkMotion({ look, stage = "tile", active = true, wave = false }: {
  look: SparkLook;
  stage?: "tile" | "hero" | "focus" | "showcase";
  active?: boolean;
  wave?: boolean;
}) {
  const frame = useRef<HTMLSpanElement>(null);
  const visible = useSyncExternalStore(subscribeToVisibility, documentVisible, () => true);
  const [onScreen, setOnScreen] = useState(true);
  const enabled = useSparkMotion();
  const reduced = useSyncExternalStore(subscribeToSystemMotion, reducedMotion, () => true);
  const [failedLook, setFailedLook] = useState<SparkLook | null>(null);

  useEffect(() => {
    const observer = "IntersectionObserver" in window
      ? new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting))
      : null;
    if (frame.current) observer?.observe(frame.current);
    return () => observer?.disconnect();
  }, []);

  const running = enabled && active && visible && onScreen && !reduced && failedLook !== look;
  const still = `/spark/${look}.webp`;
  const animation = running ? `/spark/acting/${PERFORMANCES[look]}.webp` : null;

  return (
    <span ref={frame} className="spark-motion" aria-hidden="true"
      data-spark-look={look} data-spark-stage={stage} data-spark-wave={wave}
      data-spark-running={running}>
      <SparkFrames key={animation ?? still} still={still} animation={animation} onFail={() => setFailedLook(look)} />
    </span>
  );
}
