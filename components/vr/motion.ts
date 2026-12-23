import { animate, createTimeline, createTimer, onScroll, splitText, stagger } from "animejs";

/** [starts to appear, fully in, starts to leave, gone] as fractions of the pinned stage. */
export type Beat = readonly [number, number, number, number];
export type Copy = { el: HTMLElement; beat: Beat };

const media = (q: string) => window.matchMedia?.(q).matches ?? false;

/** Mouse-wheel steps become one continuous glide, and in-page links fly to their section. Touch, keys and the scrollbar stay native. */
function glidePage(page: HTMLElement) {
  // a critically damped follower: speed builds up and dies down without ever jumping
  const EASE = 0.26, max = () => document.documentElement.scrollHeight - window.innerHeight;
  let y = 0, target = 0, speed = 0, sent = 0, flight: ReturnType<typeof animate> | null = null;
  const put = (v: number) => { window.scrollTo({ top: v, behavior: "instant" }); sent = window.scrollY; };
  const glide = createTimer({
    autoplay: false,
    onUpdate: (self) => {
      if (Math.abs(window.scrollY - sent) > 2) { self.pause(); return; } // the visitor took over some other way
      const dt = Math.min(self.deltaTime, 50) / 1000, w = 2 / EASE, x = w * dt, k = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
      const gap = y - target, pull = (speed + w * gap) * dt;
      speed = (speed - w * pull) * k; y = target + (gap + pull) * k;
      if (Math.abs(target - y) < 0.4 && Math.abs(speed) < 8) { y = target; self.pause(); }
      put(y);
    },
  });
  const stopFlight = () => { flight?.pause(); flight = null; };
  const onWheel = (e: WheelEvent) => {
    if (e.defaultPrevented || e.ctrlKey || e.shiftKey || !e.deltaY || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.preventDefault(); stopFlight();
    if (glide.paused) { y = target = sent = window.scrollY; speed = 0; }
    const step = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? window.innerHeight : 1;
    target = Math.max(0, Math.min(max(), target + e.deltaY * step));
    if (glide.paused) glide.play();
  };
  const onClick = (e: MouseEvent) => {
    const link = (e.target as Element).closest?.('a[href^="#"]'), id = link?.getAttribute("href")?.slice(1), to = id ? document.getElementById(id) : null;
    if (!to || e.defaultPrevented || e.metaKey || e.ctrlKey) return;
    e.preventDefault(); glide.pause(); stopFlight();
    const from = { y: window.scrollY }, end = Math.min(max(), to.getBoundingClientRect().top + window.scrollY);
    flight = animate(from, { y: end, duration: Math.min(2600, 700 + Math.abs(end - from.y) * 0.2), ease: "inOut(3)", onUpdate: () => put(from.y) });
    window.history.pushState(null, "", `#${id}`);
    to.tabIndex = -1; to.focus({ preventScroll: true });
  };
  const wheel = media("(hover: hover) and (pointer: fine)");
  if (wheel) window.addEventListener("wheel", onWheel, { passive: false });
  page.addEventListener("click", onClick); window.addEventListener("touchstart", stopFlight, { passive: true });
  return () => { glide.cancel(); stopFlight(); window.removeEventListener("wheel", onWheel); page.removeEventListener("click", onClick); window.removeEventListener("touchstart", stopFlight); };
}

/** One timeline for the whole pinned stage, played by the scroll position. */
export function choreograph(page: HTMLElement, stage: HTMLElement, copies: Copy[], visit: HTMLElement, onProgress: (p: number) => void) {
  const still = media("(prefers-reduced-motion: reduce)"), mouse = media("(hover: hover) and (pointer: fine)");
  const state = { p: 0 }, undo: (() => void)[] = [];
  const update = () => {
    for (const { el, beat } of copies) { const on = state.p >= beat[0] && state.p < beat[3] ? "visible" : "hidden"; if (el.style.visibility !== on) el.style.visibility = on; }
    onProgress(state.p);
  };
  // the page itself already glides under a mouse wheel; touch needs a little more smoothing here
  const tl = createTimeline({
    defaults: { ease: "linear" },
    autoplay: onScroll({ target: stage, enter: "top top", leave: "bottom bottom", sync: still ? true : mouse ? 0.82 : 0.68, onUpdate: update }),
  });
  tl.add(state, { p: [0, 1], duration: 1000 }, 0);
  for (const { el, beat } of copies) {
    const [from, full, leave, gone] = beat.map((v) => v * 1000), span = full - from, title = el.querySelector<HTMLElement>("h2"), text = el.querySelector<HTMLElement>("p");
    if (from >= 0 && title) {
      const split = still ? null : splitText(title, { words: true, chars: true }), letters = split?.chars ?? [title];
      if (split) undo.push(() => split.revert());
      tl.add(letters, { opacity: [0, 1], ...(still ? {} : { y: ["0.55em", "0em"], rotate: [7, 0] }), duration: span * 0.7, delay: stagger((span * 0.45) / letters.length), ease: "out(3)" }, from);
      if (text) tl.add(text, { opacity: [0, 1], ...(still ? {} : { y: [30, 0] }), duration: span * 0.8, ease: "out(3)" }, from + span * 0.35);
    }
    tl.add(el, { opacity: [1, 0], ...(still ? {} : { y: [0, -80] }), duration: gone - leave, ease: "in(2)" }, leave);
  }
  undo.push(() => tl.revert());
  update();

  if (!still) {
    const rise = animate(visit.querySelectorAll("[data-rise]"), {
      opacity: [0, 1], y: [46, 0], duration: 1000, delay: stagger(110), ease: "out(4)",
      autoplay: onScroll({ target: visit, enter: "bottom-=14% top" }),
    });
    undo.push(() => rise.revert(), glidePage(page));
  }
  return () => undo.reverse().forEach((fn) => fn());
}
