"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./spark.module.css";
import { SparkMotion, useSparkMotion } from "./spark-motion";

export type SparkMood = "smile" | "focus" | "cheer" | "comfort" | "rest";

export function Spark({ mood = "smile", interactive = false, stage = "tile" }: { mood?: SparkMood; interactive?: boolean; stage?: "tile" | "hero" }) {
  const enabled = useSparkMotion();
  const [wave, setWave] = useState(0);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  const face = wave ? "wave" : mood;
  const ink = "#351741";
  const useRender = mood === "smile" || mood === "cheer";
  const art = useRender ? <SparkMotion key={wave} look={mood === "cheer" ? "cosmic" : "ember"} stage={stage} wave={!!wave} /> : (
    <svg key={wave} viewBox="0 0 64 64" width="55" height="55" fill="none" aria-hidden="true" data-spark-mood={face}>
      <g className={enabled && face === "cheer" ? styles.jump : undefined}>
        <path d={face === "rest" ? "M51 8a7 7 0 1 0 7 8 7 7 0 0 1-7-8Z" : "M47 2q1.8 6.2 8 8-6.2 1.8-8 8-1.8-6.2-8-8 6.2-1.8 8-8Z"} fill="var(--primary)" />
        <ellipse cx="32" cy="60" rx="19" ry="2.6" fill="var(--primary)" opacity=".18" />
        <path d="M24 51v7h-6m22-7v7h6" stroke="#6a3590" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
        <path d={face === "cheer" ? "M17 42q-9-2-10-11" : "M18 43q-6 5-9 1"} stroke="#ff8a34" strokeWidth="8" strokeLinecap="round" />
        <path className={enabled && face === "wave" ? styles.wave : undefined} d={face === "cheer" || face === "wave" ? "M46 42q10-2 11-13" : "M47 43q6 6 9 1"} stroke="#ff8a34" strokeWidth="8" strokeLinecap="round" />
        <path d="M34 4c-3 8 2 12 9 18 7 6 11 12 11 20 0 10-9 16-22 16S11 52 11 42c0-8 4-15 10-21 0 6 2 7 5 8-2-11 1-20 8-25Z" fill="#ff8736" />
        <path d="M32 23c5 2 6 5 7 8 6 4 9 8 9 13 0 7-7 12-16 12s-16-5-16-12c0-8 12-12 16-21Z" fill="#ffd978" />
        {face === "focus" ? <>
          <path d="m23 35 6 3m13-3-6 3" stroke={ink} strokeWidth="2" strokeLinecap="round" />
          <ellipse cx="26" cy="40" rx="1.7" ry="2.1" fill={ink} /><ellipse cx="39" cy="40" rx="1.7" ry="2.1" fill={ink} />
          <ellipse cx="22" cy="45" rx="4.6" ry="2.8" fill="#ff9b67" /><ellipse cx="43" cy="45" rx="4.6" ry="2.8" fill="#ff9b67" />
          <path d="M30 47q3-2 6 0" stroke={ink} strokeWidth="1.9" strokeLinecap="round" />
        </> : face === "cheer" ? <>
          <path d="M22 41q4-6 8 0m5 0q4-6 8 0" stroke={ink} strokeWidth="2.5" strokeLinecap="round" />
          <path d="M28 44h10c0 5-2 7-5 7s-5-2-5-7Z" fill={ink} />
          <path d="M30.5 49.4q2.5-3 5 0-2.5 1.5-5 0Z" fill="#ff986d" />
        </> : face === "rest" ? <>
          <path d="M22 40q4 5 8 0m5 0q4 5 8 0" stroke={ink} strokeWidth="2.2" strokeLinecap="round" />
          <ellipse cx="33" cy="47" rx="2.2" ry="1.7" fill={ink} />
        </> : <>
          <ellipse cx="26" cy={face === "comfort" ? 42 : 40} rx="2.2" ry="3" fill={ink} />
          {face === "wave" ? <path d="M35.5 41q3.2-3.8 6.4 0" stroke={ink} strokeWidth="2.4" strokeLinecap="round" /> : <ellipse cx="39" cy={face === "comfort" ? 42 : 40} rx="2.2" ry="3" fill={ink} />}
          {face === "comfort" && <path d="m22.5 37 5-2m11 0 4 2" stroke={ink} strokeWidth="1.5" strokeLinecap="round" />}
          <path d={face === "comfort" ? "M30 47q3-2.2 6 0" : "M29 46q4 4 8 0"} stroke={ink} strokeWidth="1.8" strokeLinecap="round" />
        </>}
      </g>
    </svg>
  );
  return interactive ? (
    <button type="button" className={styles.tile} data-spark-tile-stage={stage} aria-label="Say hi to Spark" onClick={() => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      setWave((value) => value + 1);
      timer.current = window.setTimeout(() => { setWave(0); timer.current = null; }, 800);
    }}>{art}</button>
  ) : <span className={styles.tile} data-spark-tile-stage={stage} aria-hidden="true">{art}</span>;
}
