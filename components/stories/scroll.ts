"use client";

import { useEffect, useRef, type RefObject } from "react";

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** where v sits between a and b, clamped to 0..1 */
export const seg = (v: number, a: number, b: number) => clamp01((v - a) / (b - a));
export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
export const backOut = (t: number) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
/** fade in over [a, a+w] and out over [b-w, b] */
export const window01 = (v: number, a: number, b: number, w = 0.08) => Math.min(seg(v, a, a + w), 1 - seg(v, b - w, b));

export const prefersReducedMotion = () => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// "sticky": a tall section whose child is position: sticky — 0 when its top meets the
// viewport top, 1 when its bottom meets the viewport bottom.
// "view": 0 when the element's top enters at the bottom, 1 when its bottom leaves at the top.
// "page": progress through the whole document.
type Mode = "sticky" | "view" | "page";
type Scene = { el: HTMLElement | null; mode: Mode; cb: (p: number) => void; cur: number; sent: number };

const scenes = new Set<Scene>();
let raf = 0, last = 0;

function measure(s: Scene) {
  const vh = window.innerHeight;
  if (s.mode === "page") {
    const max = document.documentElement.scrollHeight - vh;
    return max > 0 ? clamp01(window.scrollY / max) : 0;
  }
  if (!s.el) return 0;
  const r = s.el.getBoundingClientRect();
  if (s.mode === "view") return clamp01((vh - r.top) / (vh + r.height));
  const span = r.height - vh;
  return span > 0 ? clamp01(-r.top / span) : r.top <= 0 ? 1 : 0;
}

// One loop for every scene. Progress glides toward the scroll position so wheel steps
// read as continuous motion; reduced-motion users get the raw position.
function frame(now: number) {
  raf = scenes.size ? requestAnimationFrame(frame) : 0;
  const dt = Math.min(64, now - (last || now));
  last = now;
  const k = prefersReducedMotion() ? 1 : 1 - Math.exp(-dt / 90);
  for (const s of scenes) {
    const target = measure(s);
    s.cur = s.cur < 0 ? target : s.cur + (target - s.cur) * k;
    if (Math.abs(target - s.cur) < 0.0005) s.cur = target;
    if (Math.abs(s.cur - s.sent) > 0.00005) { s.sent = s.cur; s.cb(s.cur); }
  }
}

/** Calls cb(progress) on each animation frame where the scene's scroll progress changed. */
export function useScrollScene(ref: RefObject<HTMLElement | null> | null, cb: (p: number) => void, mode: Mode = "sticky") {
  const cbRef = useRef(cb);
  useEffect(() => { cbRef.current = cb; });
  useEffect(() => {
    const s: Scene = { el: ref?.current ?? null, mode, cb: (p) => cbRef.current(p), cur: -1, sent: -1 };
    scenes.add(s);
    if (!raf) { last = 0; raf = requestAnimationFrame(frame); }
    return () => { scenes.delete(s); if (!scenes.size && raf) { cancelAnimationFrame(raf); raf = 0; } };
  }, [ref, mode]);
}
