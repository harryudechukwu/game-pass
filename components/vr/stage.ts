import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { easeInOut, lerp, seg } from "../stories/scroll";
import { CAM_Y, CAM_Z, createPark } from "./park";
import { createGoggles, LENS, MERGED } from "./goggles";
import { createSpace, STOP, STOPS, studio } from "./space";
import { disposeTree } from "./kit";
import { loadTextures } from "./texture";

/** The scroll story as fractions of the pinned stage. */
export const BEATS = {
  dusk: [0.04, 0.12], rise: [0.035, 0.19], spin: [0.14, 0.275], zoom: [0.275, 0.44],
  enter: 0.5, play: [0.57, 0.65], treat: [0.72, 0.79], reward: [0.86, 0.93],
} as const;

/** The lowest resolution, as a share of the screen's, that slow devices may drop to. */
const SOFTEST = 0.7;

const smooth = (t: number) => t * t * (3 - 2 * t);
/** A curve through [progress, value] keys that never stops, jumps or overshoots at a key (monotone cubic). */
function path(keys: [number, number][]) {
  const n = keys.length, d = keys.slice(1).map(([x, y], i) => (y - keys[i][1]) / (x - keys[i][0]));
  const m = keys.map((_, i) => (i === 0 || i === n - 1 || d[i - 1] * d[i] <= 0 ? 0 : (2 * d[i - 1] * d[i]) / (d[i - 1] + d[i])));
  return (p: number) => {
    if (p <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < n; i++) if (p <= keys[i][0]) {
      const [x0, y0] = keys[i - 1], [x1, y1] = keys[i], h = x1 - x0, t = (p - x0) / h, u = 1 - t;
      return y0 * (1 + 2 * t) * u * u + m[i - 1] * h * t * u * u + y1 * t * t * (3 - 2 * t) - m[i] * h * t * t * u;
    }
    return keys[n - 1][1];
  };
}

// While stopped at a chapter the camera keeps creeping forward, so it never feels stuck.
const flight = path([
  [0.27, 5], [BEATS.enter, 1],
  [BEATS.play[0], STOPS.play + STOP + 0.5], [BEATS.play[1], STOPS.play + STOP - 0.3],
  [BEATS.treat[0], STOPS.treat + STOP + 0.5], [BEATS.treat[1], STOPS.treat + STOP - 0.3],
  [BEATS.reward[0], STOPS.reward + STOP + 0.5], [BEATS.reward[1], STOPS.reward + STOP - 0.3],
  [1, STOPS.out],
]);

export type Stage = { setProgress: (p: number) => void; dispose: () => void };

/** Returns null when the browser can't give us WebGL. */
export function createStage(canvas: HTMLCanvasElement, opts: { reduced: boolean; onReady: () => void; onLost: () => void }): Stage | null {
  let renderer: THREE.WebGLRenderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: "high-performance" }); } catch { return null; }
  const small = Math.min(window.innerWidth, window.innerHeight) < 700;
  renderer.autoClear = false;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const pmrem = new THREE.PMREMGenerator(renderer), room = new RoomEnvironment();
  const env = pmrem.fromScene(room, 0.04).texture, glossy = studio(pmrem);
  pmrem.dispose(); disposeTree(room);

  // the clouds are a picture made ahead of time; without it the sky is just clear
  let loaded!: () => void;
  const loading = new Promise<void>((done) => { loaded = done; });
  const cloudMap = new THREE.TextureLoader().load("/img/vr-clouds.webp", loaded, undefined, loaded);
  cloudMap.premultiplyAlpha = true;

  const textures = loadTextures();

  const park = createPark(env, cloudMap, small ? 1024 : 2048), goggles = createGoggles(park.feel, small), space = createSpace(glossy, small);
  const cam = new THREE.PerspectiveCamera(45, 1, 0.05, 200), spaceCam = new THREE.PerspectiveCamera(45, 1, 0.05, 200);
  park.scene.add(cam); cam.add(goggles.root);
  // Evening falls on the park while the headset is up, so the white words over the clouds are easy to
  // read. Drawn over everything except the headset and its lenses, a touch deeper at the top.
  const dusk = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    // multiplies what's there, so colours deepen like at dusk instead of going grey
    transparent: true, blending: THREE.CustomBlending, blendSrc: THREE.ZeroFactor, blendDst: THREE.SrcColorFactor,
    depthTest: false, depthWrite: false, stencilWrite: true, stencilRef: 0, stencilFunc: THREE.EqualStencilFunc,
    uniforms: { uDusk: { value: 0 } },
    vertexShader: "varying float y; void main(){ y = uv.y; gl_Position = vec4(position.xy, 0., 1.); }",
    fragmentShader: "varying float y; uniform float uDusk; void main(){ gl_FragColor = vec4(mix(vec3(1.), mix(vec3(.60, .67, .86), vec3(.40, .50, .76), smoothstep(.2, .8, y)), uDusk), 1.); }",
  }));
  dusk.frustumCulled = false; dusk.renderOrder = 10; park.scene.add(dusk);
  const glassScene = new THREE.Scene(); glassScene.add(goggles.glass);

  let p = 0, ratio = Math.min(window.devicePixelRatio || 1, small ? 1.75 : 2), rest = 3.6, near = 0.12, shift = 0, portrait = false, masked: boolean | null = null;
  const pointer = { x: 0, y: 0, sx: 0, sy: 0 };

  /** Half the height and width of what's in view at this distance. */
  function reach(dist: number) { const hh = dist * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)); return [hh, hh * cam.aspect]; }
  /** Are the goggles so close that they hide the whole park? Measured from between the lenses to the mask's edges. */
  function covered(dist: number) {
    const [hh, hw] = reach(dist);
    return Math.hypot(Math.max(0, hw - 0.62), Math.max(0, hh - 0.17)) < 0.36 && hh < 0.27; // rounded corner, nose notch
  }
  function sharpness(v: number) { ratio = v; renderer.setPixelRatio(v); space.sharpness(v); }

  function resize() {
    // the canvas is 100lvh tall, so a phone's address bar sliding away doesn't resize it
    const w = canvas.clientWidth, h = canvas.clientHeight, aspect = w / h;
    portrait = aspect < 0.9;
    // wide screens keep the illustration's height; narrow ones keep enough width for the castle
    const half = Math.max(Math.tan(THREE.MathUtils.degToRad(aspect < 1.2 ? 22.5 : 20.5)), (portrait ? 3.7 : 5.3) / CAM_Z / aspect);
    cam.fov = spaceCam.fov = THREE.MathUtils.radToDeg(Math.atan(half)) * 2;
    cam.aspect = spaceCam.aspect = aspect;
    // lens shift instead of tilting up: the castle sits low in the frame and its walls stay upright
    shift = portrait ? 0.66 : 0.75;
    rest = Math.max(4.3, 1.55 / (half * aspect));
    // the zoom ends a little past the point where the merged lenses reach every corner of the screen
    let edge = 0.35;
    while (Math.hypot(Math.max(MERGED.x, edge * aspect - MERGED.x), edge) > LENS.r) edge -= 0.005;
    near = (edge / half) * 0.55;
    renderer.setPixelRatio(ratio); renderer.setSize(w, h, false);
    spaceCam.updateProjectionMatrix();
    park.layout(portrait); space.layout(portrait); space.sharpness(ratio);
  }

  let drawn = 0;
  function render(t: number) {
    const follow = 1 - Math.exp(-Math.min(0.1, Math.max(0, t - drawn)) * 3.2); drawn = t;
    pointer.sx += (pointer.x - pointer.sx) * follow; pointer.sy += (pointer.y - pointer.sy) * follow;
    const rise = easeInOut(seg(p, ...BEATS.rise)), spin = easeInOut(seg(p, ...BEATS.spin)), zoom = seg(p, ...BEATS.zoom);
    const inside = zoom >= 1;

    // zoom so the lenses grow steadily: their distance shrinks by an equal ratio each step
    const start = rest + LENS.z, dist = start * Math.pow(near / start, smooth(zoom));
    if (!inside) {
      cam.position.set(pointer.sx * 0.35, lerp(CAM_Y, 1.25, rise) - pointer.sy * 0.12, lerp(CAM_Z, 9.6, easeInOut(seg(p, 0, 0.3))));
      cam.updateProjectionMatrix();
      cam.projectionMatrix.elements[9] = lerp(shift, portrait ? 0.16 : 0.3, easeInOut(seg(p, 0.03, 0.28))) * (1 - smooth(seg(zoom, 0, 0.5)));
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

      const g = goggles.root, centre = smooth(seg(zoom, 0, 0.55)), bob = (1 - centre) * (opts.reduced ? 0 : 1);
      g.visible = rise > 0;
      // both lenses come at us side by side, and slide into one as they fill the view
      const merged = smooth(seg(-Math.log(reach(dist)[1]), -Math.log(1.05), -Math.log(0.34)));
      goggles.merge(merged);
      g.position.set(0, lerp(lerp(-3.6, -0.16, rise) + Math.sin(t * 1.1) * 0.05 * bob, -LENS.y, centre), lerp(LENS.z, MERGED.z, merged) - dist);
      g.rotation.set(lerp(0.5, 0.06, rise) * (1 - centre) - pointer.sy * 0.12 * bob, spin * Math.PI + (1 - rise) * -0.9 + pointer.sx * 0.3 * bob, Math.sin(t * 0.8) * 0.03 * bob);
      if (!opts.reduced) goggles.blink(t);
      const dark = smooth(seg(p, ...BEATS.dusk));
      dusk.material.uniforms.uDusk.value = dark;
      renderer.clear(true, true, true);
      const hidden = centre >= 1 && covered(dist);
      for (const o of park.scene.children) if (o !== cam && !(o as THREE.Light).isLight) o.visible = !hidden && (o !== dusk || dark > 0);
      if (!opts.reduced && !hidden) park.tick(t);
      renderer.render(park.scene, cam);
    }
    if (inside || spin > 0.4) {
      const want = !inside;
      if (masked !== want) { space.mask(want); masked = want; }
      spaceCam.position.set(pointer.sx * 0.5, -pointer.sy * 0.3, flight(p));
      spaceCam.rotation.set(-pointer.sy * 0.03, -pointer.sx * 0.05 + (opts.reduced ? 0 : Math.sin(t * 0.05) * 0.03), 0);
      space.dim(smooth(seg(p, 0.95, 1)));
      space.tick(opts.reduced ? 0 : t, spaceCam, easeInOut(seg(p, BEATS.reward[0] - 0.04, BEATS.reward[0] + 0.03)));
      if (inside) renderer.clear(true, true, true); else renderer.clearDepth();
      renderer.render(space.scene, spaceCam);
      if (!inside) {
        goggles.root.updateWorldMatrix(true, false);
        goggles.glass.matrix.copy(goggles.root.matrixWorld); goggles.glass.matrixWorldNeedsUpdate = true;
        goggles.setSheen(1 - smooth(seg(zoom, 0.55, 0.95)));
        renderer.render(glassScene, cam);
      }
    }
  }

  let raf = 0, last = 0, slow = 0, skip = false, ready = false, disposed = false;
  // Before showing anything, draw each part of the story once behind the illustration, one per
  // frame, so nothing has to be prepared (and stutter) mid-scroll.
  const warm = [0.22, 0.36, BEATS.play[1], BEATS.treat[1], BEATS.reward[1]] as number[];
  /** Milliseconds the graphics chip needs for one frame at this point of the story. */
  const gl = renderer.getContext(), pixel = new Uint8Array(4);
  function cost(at: number, t: number) {
    const keep = p; p = at;
    const wait = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); // returns once everything is drawn
    render(t); wait();
    const from = performance.now(); for (let i = 0; i < 3; i++) { render(t); wait(); }
    p = keep;
    return (performance.now() - from) / 3;
  }
  const loop = (now: number) => {
    raf = requestAnimationFrame(loop);
    const dt = now - last; last = now;
    if (warm.length) { const at = p; p = warm.pop()!; render(now / 1000); p = at; return; }
    if (!ready) {
      // settle on a resolution this device can keep smooth at the heaviest moment, before it's on screen
      const ms = Math.max(cost(0, now / 1000), cost(0.3, now / 1000));
      if (ms > 11) sharpness(Math.max(Math.min(ratio, SOFTEST), ratio * Math.sqrt(11 / ms)));
      render(now / 1000); ready = true; opts.onReady(); return;
    }
    if (p >= 1 && (skip = !skip)) return; // only stars drift behind the rest of the page: half rate is plenty
    if (dt < 200) { slow = slow * 0.97 + (dt > 26 ? 0.03 : 0); if (slow > 0.6 && ratio > SOFTEST) { sharpness(Math.max(SOFTEST, ratio * 0.85)); slow = 0; } } // a phone heating up, say
    render(now / 1000);
  };
  const onMove = (e: PointerEvent) => { if (e.pointerType === "mouse") { pointer.x = (e.clientX / window.innerWidth) * 2 - 1; pointer.y = (e.clientY / window.innerHeight) * 2 - 1; } };
  const onLost = (e: Event) => { e.preventDefault(); cancelAnimationFrame(raf); opts.onLost(); };
  window.addEventListener("resize", resize);
  if (!opts.reduced) window.addEventListener("pointermove", onMove);
  canvas.addEventListener("webglcontextlost", onLost);

  resize();
  const start = () => { if (!disposed) raf = requestAnimationFrame(loop); };
  void Promise.all([loading, textures.ready, renderer.compileAsync(park.scene, cam), renderer.compileAsync(space.scene, spaceCam), renderer.compileAsync(glassScene, cam)]).then(start, start);

  return {
    setProgress(v) { p = v; },
    dispose() {
      disposed = true; cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize); window.removeEventListener("pointermove", onMove); canvas.removeEventListener("webglcontextlost", onLost);
      disposeTree(park.scene); disposeTree(space.scene); disposeTree(glassScene); cloudMap.dispose(); textures.dispose(); env.dispose(); glossy.dispose(); renderer.dispose();
    },
  };
}
