import * as THREE from "three";
import { rng } from "./kit";

// Hand-made surfaces for the 3D models. Eight tiling patterns are drawn here in code when the page
// opens (nothing to download), and every material shares one bit of shader that wraps its pattern
// round the model, presses it into the surface, and shades with it: shadows build up out of specks,
// strokes or stitches, the way they do in a grainy drawing.
//
// Each texel holds: r = lighter/darker, g and b = slope, a = how dark a spot must be before it's inked.
export type Finish = "spray" | "knit" | "felt" | "crayon" | "canvas" | "curl" | "pencil" | "chalk";

/** tile: size of one repeat in scene units · tone: colour variation · bump: depth · ink: how strongly shadows speckle · fuzz: pale woolly rim */
const FINISH: Record<Finish, { tile: number; tone: number; bump: number; ink: number; fuzz: number }> = {
  spray: { tile: 3.6, tone: 0.34, bump: 0.25, ink: 0.8, fuzz: 0 },
  knit: { tile: 1.8, tone: 0.95, bump: 2.1, ink: 0.5, fuzz: 0.5 },
  felt: { tile: 2.2, tone: 0.55, bump: 0.8, ink: 0.55, fuzz: 0.55 },
  crayon: { tile: 2.8, tone: 0.6, bump: 0.5, ink: 0.75, fuzz: 0 },
  canvas: { tile: 1.6, tone: 0.5, bump: 1.1, ink: 0.55, fuzz: 0 },
  curl: { tile: 2.4, tone: 0.75, bump: 1.4, ink: 0.55, fuzz: 0.45 },
  pencil: { tile: 2.6, tone: 0.3, bump: 0.2, ink: 0.9, fuzz: 0 },
  chalk: { tile: 3, tone: 0.6, bump: 0.7, ink: 0.7, fuzz: 0.12 },
};
const ORDER = Object.keys(FINISH) as Finish[];

const SIZE = 512, MASK = SIZE - 1, N = SIZE * SIZE;
type Field = Float32Array;

/* ---------- drawing the patterns ---------- */

/** Box blur that wraps round the edges, so the result still tiles. */
function blur(src: Field, r: number): Field {
  let a = src;
  for (const [step, line] of [[1, SIZE], [SIZE, 1]]) {
    const out = new Float32Array(N), k = 1 / (2 * r + 1);
    for (let j = 0; j < SIZE; j++) {
      const at = (i: number) => j * line + (i & MASK) * step;
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += a[at(i)];
      for (let i = 0; i < SIZE; i++) { out[at(i)] = sum * k; sum += a[at(i + r + 1)] - a[at(i - r)]; }
    }
    a = out;
  }
  return a;
}
/** Spreads the values evenly over 0..1, so a threshold of 0.3 inks exactly 30% of the surface. */
function even(src: Field): Field {
  let lo = Infinity, hi = -Infinity;
  for (const v of src) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const bins = new Uint32Array(1024), k = 1023 / (hi - lo || 1), out = new Float32Array(N);
  for (const v of src) bins[((v - lo) * k) | 0]++;
  for (let i = 1; i < 1024; i++) bins[i] += bins[i - 1];
  for (let i = 0; i < N; i++) out[i] = bins[((src[i] - lo) * k) | 0] / N;
  return out;
}
const mix = (parts: [Field, number][]): Field => { const out = new Float32Array(N); for (const [f, k] of parts) for (let i = 0; i < N; i++) out[i] += f[i] * k; return out; };
const each = (fn: (u: number, v: number, i: number) => number): Field => { const out = new Float32Array(N); for (let y = 0, i = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++, i++) out[i] = fn(x / SIZE, y / SIZE, i); return out; };

type Pen = CanvasRenderingContext2D;
/** Draws n marks at random places on a grey sheet; marks that run off one side come back on the other. */
function marks(n: number, reach: number, r: () => number, draw: (c: Pen) => (c: Pen) => void, sheet = "#808080"): Field {
  const el = document.createElement("canvas"); el.width = el.height = SIZE;
  const c = el.getContext("2d", { willReadFrequently: true });
  if (!c) return new Float32Array(N).fill(0.5);
  c.fillStyle = sheet; c.fillRect(0, 0, SIZE, SIZE); c.lineCap = "round";
  for (let i = 0; i < n; i++) {
    const x = r() * SIZE, y = r() * SIZE, paint = draw(c);
    for (const ox of x < reach ? [0, SIZE] : x > SIZE - reach ? [0, -SIZE] : [0]) for (const oy of y < reach ? [0, SIZE] : y > SIZE - reach ? [0, -SIZE] : [0]) { c.setTransform(1, 0, 0, 1, x + ox, y + oy); paint(c); }
  }
  const px = c.getImageData(0, 0, SIZE, SIZE).data, out = new Float32Array(N);
  for (let i = 0; i < N; i++) out[i] = px[i * 4] / 255;
  return out;
}
const grey = (v: number, a: number) => { const k = Math.round(v * 255); return `rgba(${k},${k},${k},${a})`; };

type Sheet = { height: Field; tone: Field; ink: Field };
function draw(kind: Finish): Sheet {
  const r = rng(ORDER.indexOf(kind) * 97 + 11), white = new Float32Array(N);
  for (let i = 0; i < N; i++) white[i] = r();
  const fine = even(blur(white, 1)), soft = even(blur(white, 3));
  if (kind === "spray") { // an airbrush: fine droplets that gather in loose clusters
    const drops = even(mix([[white, 0.16], [fine, 0.6], [soft, 0.24]]));
    return { height: fine, tone: drops, ink: drops };
  }
  if (kind === "chalk") { // dragged over rough paper: broad, broken, catching only the high spots
    const drag = even(mix([[soft, 0.5], [marks(1500, 60, r, () => { const l = 14 + r() * 40, w = 2 + r() * 5, s = grey(r() < 0.5 ? 0 : 1, 0.2), a = r() * 0.5 - 0.25; return (c) => { c.strokeStyle = s; c.lineWidth = w; c.beginPath(); c.moveTo(-l * Math.cos(a), -l * Math.sin(a)); c.lineTo(l * Math.cos(a), l * Math.sin(a)); c.stroke(); }; }), 0.9], [fine, 0.4]]));
    return { height: drag, tone: drag, ink: even(mix([[drag, 0.6], [fine, 0.4]])) };
  }
  if (kind === "crayon") { // waxy strokes, all leaning the same way
    const wax = marks(2600, 130, r, () => { const l = 30 + r() * 90, w = 1.5 + r() * 4.5, a = -0.95 + (r() - 0.5) * 0.24, b = (r() - 0.5) * 14, s = grey(r() < 0.5 ? 0 : 1, 0.26); return (c) => { c.strokeStyle = s; c.lineWidth = w; c.beginPath(); c.moveTo(-l * Math.cos(a), -l * Math.sin(a)); c.quadraticCurveTo(b, b, l * Math.cos(a), l * Math.sin(a)); c.stroke(); }; });
    const waxy = even(mix([[wax, 1], [fine, 0.22]]));
    return { height: waxy, tone: waxy, ink: even(mix([[waxy, 0.7], [fine, 0.3]])) };
  }
  if (kind === "felt") { // matted fibres going every way
    const fibre = marks(7000, 50, r, () => { const l = 10 + r() * 22, a = r() * 6.283, b = (r() - 0.5) * 22, w = 0.8 + r() * 1.1, s = grey(r() < 0.5 ? 0.05 : 1, 0.42); return (c) => { c.strokeStyle = s; c.lineWidth = w; c.beginPath(); c.moveTo(-l * Math.cos(a), -l * Math.sin(a)); c.quadraticCurveTo(-b * Math.sin(a), b * Math.cos(a), l * Math.cos(a), l * Math.sin(a)); c.stroke(); }; });
    const wool = even(mix([[fibre, 1], [soft, 0.25]]));
    return { height: wool, tone: wool, ink: even(mix([[wool, 0.75], [fine, 0.25]])) };
  }
  if (kind === "curl") { // little loops of yarn, each over the last
    const loops = marks(3400, 16, r, () => { const q = 4 + r() * 6, a = r() * 6.283, arc = 3.4 + r() * 2, hi = 0.62 + r() * 0.38; return (c) => { c.beginPath(); c.arc(0, 0, q, a, a + arc); c.strokeStyle = grey(0.06, 0.55); c.lineWidth = 5.4; c.stroke(); c.strokeStyle = grey(hi * 0.8, 0.95); c.lineWidth = 3; c.stroke(); c.strokeStyle = grey(hi, 0.9); c.lineWidth = 1.2; c.stroke(); }; });
    return { height: blur(loops, 1), tone: even(mix([[loops, 1], [fine, 0.12]])), ink: even(mix([[loops, 0.8], [fine, 0.2]])) };
  }
  if (kind === "pencil") { // hatching: one direction appears in light shade, the other crosses it in deep shade
    const hatch = (a: number, lo: number, hi: number) => () => { const l = 40 + r() * 70, w = 1.2 + r() * 1.1, t = a + (r() - 0.5) * 0.09, s = grey(lo + r() * (hi - lo), 1); return (c: Pen) => { c.strokeStyle = s; c.lineWidth = w; c.beginPath(); c.moveTo(-l * Math.cos(t), -l * Math.sin(t)); c.lineTo(l * Math.cos(t), l * Math.sin(t)); c.stroke(); }; };
    const first = marks(760, 115, r, hatch(-0.8, 0.08, 0.5), "#fff"), second = marks(620, 115, r, hatch(0.72, 0.5, 0.82), "#fff");
    const ink = each((_u, _v, i) => Math.min(first[i], second[i], 0.78 + 0.22 * fine[i]) + (white[i] - 0.5) * 0.14);
    return { height: fine, tone: even(mix([[fine, 0.7], [first, 0.6]])), ink };
  }
  if (kind === "canvas") { // plain weave: over one, under one
    const T = 40, thread = each((u, v, i) => {
      const x = u * T, y = v * T, fx = x % 1 - 0.5, fy = y % 1 - 0.5, over = (Math.floor(x) + Math.floor(y)) % 2 === 0;
      const across = Math.sqrt(Math.max(0, 1 - (over ? fy * fy : fx * fx) * 4.6)), along = Math.cos((over ? fx : fy) * Math.PI);
      return across * (0.45 + 0.55 * along) + (fine[i] - 0.5) * 0.28;
    });
    return { height: thread, tone: even(mix([[thread, 1], [soft, 0.35]])), ink: even(mix([[thread, 0.7], [fine, 0.5]])) };
  }
  // knit: columns of V-shaped stitches, each leg a plump twist of yarn
  const COLS = 14, ROWS = 18;
  const stitch = each((u, v, i) => {
    const x = (u * COLS) % 1 - 0.5, side = Math.abs(x), y = (v * ROWS + side * 1.5) % 1 - 0.5, lx = (side - 0.25) / 0.27;
    const leg = Math.sqrt(Math.max(0, 1 - lx * lx - y * y * 2.3)), ply = 0.5 + 0.5 * Math.sin((y * 2.2 + side * 5) * 6.283);
    return leg * (0.82 + 0.18 * ply) + (fine[i] - 0.5) * 0.16;
  });
  return { height: blur(stitch, 1), tone: even(mix([[stitch, 1], [soft, 0.25]])), ink: even(mix([[stitch, 0.75], [fine, 0.3]])) };
}

let sheets: Uint8Array<ArrayBuffer> | null = null; // kept, so going back to the page doesn't draw them again
const breathe = () => new Promise<void>((next) => setTimeout(next));

/** Draws the patterns, one at a time so the page stays responsive. */
async function drawAll() {
  const out = new Uint8Array(N * 4 * ORDER.length), byte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let k = 0; k < ORDER.length; k++) {
    await breathe();
    const { height: h, tone, ink } = draw(ORDER[k]);
    for (let y = 0, i = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++, i++) {
      const o = (k * N + i) * 4, row = y * SIZE;
      out[o] = byte(tone[i]);
      out[o + 1] = byte(0.5 + (h[row + ((x + 1) & MASK)] - h[row + ((x - 1) & MASK)]) * 0.6);
      out[o + 2] = byte(0.5 + (h[((y + 1) & MASK) * SIZE + x] - h[((y - 1) & MASK) * SIZE + x]) * 0.6);
      out[o + 3] = byte(ink[i]);
    }
  }
  return out;
}

/* ---------- putting them on the models ---------- */

export const uSheets = { value: null as THREE.DataArrayTexture | null };

/** Draws the patterns and hands them to every finished material. Resolves once they're ready to show. */
export function loadTextures() {
  let gone = false;
  const ready = (async () => {
    sheets ??= await drawAll();
    if (gone) return;
    const tex = new THREE.DataArrayTexture(sheets, SIZE, SIZE, ORDER.length);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true; tex.anisotropy = 2; tex.needsUpdate = true;
    uSheets.value = tex;
  })();
  return { ready, dispose() { gone = true; uSheets.value?.dispose(); uSheets.value = null; } };
}

/** The light in a scene: below `dim` a surface is fully in shade, above `lit` fully lit. `coarse` enlarges every pattern. */
export type Mood = { light: { value: THREE.Vector2 }; shade: { value: THREE.Color }; coarse: { value: number } };
export const mood = (dim: number, lit: number, shade: string): Mood => ({ light: { value: new THREE.Vector2(dim, lit) }, shade: { value: new THREE.Color(shade) }, coarse: { value: 1 } });

const VARY = "varying vec3 vTexP; varying vec3 vTexN;\n#ifdef FUZZ\nvarying float vFuzz; uniform vec4 uFur;\n#endif\n";
const UNIFORMS = "uniform highp sampler2DArray uSheets; uniform vec2 uSheet; uniform vec4 uFeel; uniform vec2 uLight; uniform vec3 uShade; uniform float uCoarse;\n";
// Looks along the axis the surface faces most, so nothing needs unwrapping.
const LOOKUP = `
  vec3 tP = vTexP * uSheet.y / uCoarse, tX = dFdx(tP), tY = dFdy(tP), tN = abs(vTexN);
  int tAxis = tN.z >= max(tN.x, tN.y) ? 2 : (tN.x > tN.y ? 0 : 1);
  vec4 tex = tAxis == 2 ? textureGrad(uSheets, vec3(tP.xy, uSheet.x), tX.xy, tY.xy) : tAxis == 0 ? textureGrad(uSheets, vec3(tP.zy, uSheet.x), tX.zy, tY.zy) : textureGrad(uSheets, vec3(tP.xz, uSheet.x), tX.xz, tY.xz);
  diffuseColor.rgb *= 1. + (tex.r - .5) * uFeel.x;
#ifdef FUZZ
  // each layer keeps fewer hairs than the one below; they lean over a little on the way up
  vec3 hP = (vTexP + vec3(.5, -.8, .3) * uFur.x * vFuzz * vFuzz) * uFur.z / uCoarse, hX = tX * uFur.z / uSheet.y, hY = tY * uFur.z / uSheet.y;
  float hair = tAxis == 2 ? textureGrad(uSheets, vec3(hP.xy, 0.), hX.xy, hY.xy).a : tAxis == 0 ? textureGrad(uSheets, vec3(hP.zy, 0.), hX.zy, hY.zy).a : textureGrad(uSheets, vec3(hP.xz, 0.), hX.xz, hY.xz).a;
  if (hair < .34 + vFuzz * .6) discard;
  diffuseColor.rgb *= .88 + .3 * vFuzz; totalEmissiveRadiance += diffuseColor.rgb * uFur.w;
#endif`;

/** Gives a material one of the finishes. All finished materials share the same shader. */
export function finish<M extends THREE.Material>(mat: M, kind: Finish, scene: Mood, scale = 1, fur?: THREE.Vector4): M {
  const f = FINISH[kind], flat = mat instanceof THREE.MeshBasicMaterial;
  mat.userData.finish = { kind, scene, scale };
  mat.onBeforeCompile = (shader) => {
    if (fur) shader.uniforms.uFur = { value: fur };
    Object.assign(shader.uniforms, {
      uSheets, uSheet: { value: new THREE.Vector2(ORDER.indexOf(kind), 1 / (f.tile * scale)) }, uFeel: { value: new THREE.Vector4(f.tone, f.bump, f.ink, f.fuzz) },
      uLight: scene.light, uShade: scene.shade, uCoarse: scene.coarse,
    });
    shader.vertexShader = VARY + shader.vertexShader.replace("#include <begin_vertex>", "#include <begin_vertex>\n  vTexP = position; vTexN = normal;\n#ifdef FUZZ\n  vFuzz = (float(gl_InstanceID) + 1.) / uFur.y; transformed += objectNormal * uFur.x * vFuzz;\n#endif");
    shader.fragmentShader = VARY + UNIFORMS + (flat ? "" : "uniform mat3 normalMatrix;\n") + shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>${LOOKUP}`);
    if (flat) return;
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <normal_fragment_maps>", `
  vec2 tS = tex.gb - .5;
  vec3 tG = tAxis == 2 ? vec3(tS, 0.) : tAxis == 0 ? vec3(0., tS.y, tS.x) : vec3(tS.x, 0., tS.y);
  normal = normalize(normal - faceDirection * uFeel.y * (normalMatrix * tG) / length(normalMatrix[0]));`)
      .replace("#include <opaque_fragment>", `
  const vec3 tL = vec3(.3, .59, .11);
  float tLit = dot(outgoingLight, tL) / max(dot(diffuseColor.rgb, tL), .04);
  float tDark = (1. - smoothstep(uLight.x, uLight.y, tLit)) * 1.1 - .05, tBright = smoothstep(uLight.y, uLight.y * 1.7, tLit) * .5;
  outgoingLight *= mix(vec3(1.), uShade, smoothstep(tex.a - .09, tex.a + .09, tDark) * uFeel.z);
  outgoingLight += (diffuseColor.rgb * .22 + .05) * smoothstep(.09, -.09, 1. - tex.a - tBright) * uFeel.z;
  outgoingLight += (diffuseColor.rgb * .8 + .06) * pow(1. - saturate(dot(normal, normalize(vViewPosition))), 3.) * uFeel.w;
#include <opaque_fragment>`);
  };
  mat.customProgramCacheKey = () => (flat ? "finish-flat" : "finish");
  return mat;
}

type Look = { side?: THREE.Side; vertexColors?: boolean; scale?: number };
/** One matte material per colour and finish. */
export function palette(scene: Mood) {
  const cache = new Map<string, THREE.MeshStandardMaterial>();
  const paint = (color: string, kind: Finish, { scale = 1, ...opts }: Look = {}): THREE.MeshStandardMaterial => {
    const key = [color, kind, scale, JSON.stringify(opts)].join();
    let m = cache.get(key);
    if (!m) {
      m = finish(new THREE.MeshStandardMaterial({ color, roughness: 0.86, ...opts }), kind, scene, scale); cache.set(key, m);
      if (!opts.vertexColors) m.userData.shared = paint("#ffffff", kind, { scale, ...opts, vertexColors: true }); // see Batch
    }
    return m;
  };
  return paint;
}
export type Paint = ReturnType<typeof palette>;

/** Grows a short coat of wool on every part of a model made with one of these finishes: thin see-through layers, one draw call per part.
 *  The hairs use a cheaper kind of lighting; glow stands in for the soft surrounding light it leaves out. */
export function grow(model: THREE.Object3D, kinds: Finish[], length: number, layers: number, glow = 0.1) {
  const parts: THREE.Mesh[] = [];
  model.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && kinds.includes((m.material as THREE.Material).userData.finish?.kind)) parts.push(m); });
  for (const part of parts) {
    const base = part.material as THREE.MeshStandardMaterial; const { kind, scene, scale } = base.userData.finish;
    const mat = finish(new THREE.MeshLambertMaterial({ color: base.color, vertexColors: base.vertexColors, side: base.side }), kind, scene, scale, new THREE.Vector4(length, layers, 0.3, glow));
    mat.defines = { ...mat.defines, FUZZ: "" };
    const coat = new THREE.InstancedMesh(part.geometry, mat, layers), still = new THREE.Matrix4();
    for (let i = 0; i < layers; i++) coat.setMatrixAt(i, still);
    coat.position.copy(part.position); coat.quaternion.copy(part.quaternion); coat.scale.copy(part.scale);
    coat.receiveShadow = part.receiveShadow;
    part.parent!.add(coat);
  }
}
