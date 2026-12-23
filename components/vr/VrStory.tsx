"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { IceCream, MapPin, NavigationArrow, Phone, SignIn } from "@phosphor-icons/react";
import { DIRECTIONS_URL, OPENING_HOURS, PHONE_DISPLAY, PHONE_E164 } from "@/lib/venue";
import { GlobeStory, type StoryPhoto } from "@/components/landing/GlobeStory";
import { prefersReducedMotion, seg } from "@/components/stories/scroll";
import { choreograph, type Beat as Times } from "./motion";
import type { Stage } from "./stage";
import s from "./vr.module.css";

// when each piece of text comes and goes; the 3D side's beats are in stage.ts
const COPY = {
  hero: [-1, -0.5, 0.015, 0.06],
  goggles: [0.11, 0.17, 0.26, 0.31],
  enter: [0.44, 0.49, 0.52, 0.555],
  play: [0.565, 0.61, 0.655, 0.695],
  treat: [0.715, 0.76, 0.795, 0.835],
  reward: [0.855, 0.9, 0.935, 0.975],
} satisfies Record<string, Times>;
type Beat = keyof typeof COPY;

const CHAPTERS: { id: Beat; title: string; text: string }[] = [
  { id: "play", title: "Play", text: "Games for kids and teens, VR included. Pick one, get a short heads-up, and your timer starts." },
  { id: "treat", title: "Treats", text: "Take a break between rounds and grab something sweet from the counter." },
  { id: "reward", title: "Rewards", text: "Your phone number keeps count of what you spend. Reach a goal, unlock a reward, and show the code at the desk." },
];

export function VrStory({ photos = [], place = "Ogidi, Anambra" }: { photos?: StoryPhoto[]; place?: string }) {
  const page = useRef<HTMLDivElement>(null), visit = useRef<HTMLElement>(null), canvas = useRef<HTMLCanvasElement>(null), section = useRef<HTMLElement>(null), poster = useRef<HTMLDivElement>(null);
  const copy = useRef<Partial<Record<Beat, HTMLDivElement | null>>>({});
  const stage = useRef<Stage | null>(null), progress = useRef(0);
  const [ready, setReady] = useState(false);

  // Three.js loads after the page is up; until then (or without WebGL) the illustration stands in.
  useEffect(() => {
    let gone = false;
    void import("./stage").then(({ createStage }) => {
      if (gone || !canvas.current) return;
      stage.current = createStage(canvas.current, { reduced: prefersReducedMotion(), onReady: () => setReady(true), onLost: () => setReady(false) });
      stage.current?.setProgress(progress.current);
    }).catch(() => { /* the illustration stays */ });
    return () => { gone = true; stage.current?.dispose(); stage.current = null; };
  }, []);

  useEffect(() => {
    if (!page.current || !section.current || !visit.current) return;
    const copies = (Object.keys(COPY) as Beat[]).flatMap((key) => { const el = copy.current[key]; return el ? [{ el, beat: COPY[key] }] : []; });
    return choreograph(page.current, section.current, copies, visit.current, (p) => {
      progress.current = p;
      stage.current?.setProgress(p);
      // without 3D, the illustration fades to reveal the space backdrop behind it
      if (poster.current) poster.current.style.opacity = String(1 - seg(p, 0.29, 0.44));
    });
  }, []);
  const bind = (key: Beat) => (el: HTMLDivElement | null) => { copy.current[key] = el; };

  return (
    <div ref={page} className={s.page} data-ready={ready || undefined}>
      <div className={s.backdrop} aria-hidden="true">
        <div ref={poster} className={s.poster}>
          <picture>
            <source media="(min-width: 768px)" srcSet="/img/cc-bg-desktop.png" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/img/cc-bg-mobile.jpg" alt="" fetchPriority="high" />
          </picture>
        </div>
        <canvas ref={canvas} className={`${s.canvas} ${ready ? s.ready : ""}`} />
      </div>

      <main className={s.main} id="top">
        <section ref={section} className={s.stage} aria-labelledby="vr-title">
          <div className={s.stick}>
            <nav className={s.nav} aria-label="Main navigation">
              <a href="#top" className={s.brand}><IceCream size={24} weight="duotone" aria-hidden="true" /> Creamy Castle</a>
              <div><a href="#find-us">Find us</a><a href="#visit">Visit us</a></div>
            </nav>

            <div ref={bind("hero")} className={`${s.copy} ${s.hero}`}>
              <h1 id="vr-title">Where kids &amp; teens come to play</h1>
              <p>Games, treats and rewards — all the fun under one roof.</p>
              <div className={s.actions}>
                <a href={DIRECTIONS_URL} target="_blank" rel="noreferrer" className="cc-btn cc-btn--light"><NavigationArrow size={20} weight="duotone" aria-hidden="true" /> Get directions</a>
                <Link href="/login" className="cc-btn cc-btn--primary"><SignIn size={20} weight="duotone" aria-hidden="true" /> Member login</Link>
              </div>
            </div>
            <div ref={bind("goggles")} className={`${s.copy} ${s.top} ${s.needs3d}`}><h2>Put these on</h2></div>
            <div ref={bind("enter")} className={`${s.copy} ${s.middle}`}><h2>Step into our world</h2></div>
            {CHAPTERS.map((c, i) => (
              <div key={c.id} ref={bind(c.id)} className={`${s.copy} ${s.chapter} ${i % 2 ? s.right : ""}`}>
                <h2>{c.title}</h2>
                <p>{c.text}</p>
              </div>
            ))}
          </div>
        </section>

        <GlobeStory photos={photos} look="particles" />

        <section ref={visit} className={s.visit} id="visit" aria-labelledby="visit-title">
          <h2 id="visit-title" data-rise>Come see us in person</h2>
          <p data-rise>Bring the family, find a game, and enjoy some time together. We’d love to see you.</p>
          <p className={s.place} data-rise><MapPin size={20} weight="duotone" aria-hidden="true" /> {place}</p>
          <div className={s.glass} data-rise>
            <h3>Opening hours</h3>
            <dl>{OPENING_HOURS.map((h) => <div key={h.days}><dt>{h.days}</dt><dd>{h.hours}</dd></div>)}</dl>
            <div className={s.glassActions}>
              <a href={DIRECTIONS_URL} target="_blank" rel="noreferrer" className="cc-btn cc-btn--primary"><NavigationArrow size={19} weight="duotone" aria-hidden="true" /> Open directions</a>
              <a href={`tel:${PHONE_E164}`} className="cc-btn cc-btn--light" aria-label={`Call us on ${PHONE_DISPLAY}`}><Phone size={19} weight="duotone" aria-hidden="true" /> Call us</a>
            </div>
          </div>
        </section>
      </main>

      <footer className={s.footer}>
        <a href="#top" className={s.brand}><IceCream size={23} weight="duotone" aria-hidden="true" /> Creamy Castle</a>
        <p>Games, treats and good times.</p>
        <div><a href="#find-us">Find us</a><a href="#visit">Visit us</a><Link href="/login">Member login</Link></div>
      </footer>
    </div>
  );
}
