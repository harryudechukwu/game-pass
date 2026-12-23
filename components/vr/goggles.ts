import * as THREE from "three";
import { Batch, soften } from "./kit";
import { finish, grow, palette, type Mood } from "./texture";

// VR goggles, about 2.3 units wide. +z is the front (visor); −z is the side you put on,
// with the two lenses. The lenses only mark the stencil: the space scene is drawn there.
export const LENS = { x: 0.47, y: 0.03, z: -0.5, r: 0.35 };
/** Once the two lenses have merged into one view: how far each sits from the middle, and how deep, in front of the face cushion. */
export const MERGED = { x: 0.18, z: -0.72 };
export const LENS_STENCIL = 1;
/** Marks the headset itself, so the park behind it can be dimmed without dimming the headset. */
export const GOGGLES_STENCIL = 2;

/** Rounded mask outline with a notch for the nose. */
function mask(w: number, h: number, r: number, notch: number) {
  const s = new THREE.Shape(), x = w / 2, y = h / 2;
  s.moveTo(-x + r, y); s.lineTo(x - r, y); s.quadraticCurveTo(x, y, x, y - r);
  s.lineTo(x, -y + r); s.quadraticCurveTo(x, -y, x - r, -y);
  s.lineTo(notch * 1.25, -y); s.quadraticCurveTo(notch * 0.8, -y, notch * 0.55, -y + notch * 0.75);
  s.quadraticCurveTo(0, -y + notch * 1.7, -notch * 0.55, -y + notch * 0.75); s.quadraticCurveTo(-notch * 0.8, -y, -notch * 1.25, -y);
  s.lineTo(-x + r, -y); s.quadraticCurveTo(-x, -y, -x, -y + r); s.lineTo(-x, y - r); s.quadraticCurveTo(-x, y, -x + r, y);
  return s;
}

const extrude = (shape: THREE.Shape, depth: number, bevel: number) => new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 6, curveSegments: 14 });

export function createGoggles(scene: Mood, small: boolean) {
  const root = new THREE.Group(), b = new Batch(), mat = palette(scene);
  // felt body, knitted strap, woolly face cushion
  const shell = mat("#f4f8ff", "felt", { scale: 0.7 }), dark = mat("#101a38", "spray", { scale: 0.6 }), foam = mat("#24407c", "curl", { scale: 0.5 });
  const blue = mat("#1f6dff", "crayon", { scale: 0.6 }), strap = mat("#17469e", "knit", { scale: 0.55 }), metal = mat("#dfeaff", "pencil", { scale: 0.6 });

  b.add(soften(extrude(mask(2.1, 1.16, 0.38, 0.2), 0.52, 0.1)), shell, { p: [0, 0, -0.32] });
  b.add(extrude(mask(1.92, 0.9, 0.32, 0.14), 0.05, 0.05), mat("#0b1740", "spray", { scale: 0.7 }), { p: [0, 0.03, 0.3] });
  // friendly eyes glowing on the visor
  const glow = finish(new THREE.MeshBasicMaterial({ color: "#7df0ff" }), "spray", scene, 0.6);
  const eyes = new THREE.Group(); // kept apart from the rest so they can blink
  for (const s of [-1, 1]) {
    const eye = new THREE.Mesh(new THREE.CapsuleGeometry(0.075, 0.13, 8, 18), glow);
    eye.position.x = s * 0.36; eye.scale.z = 0.25; eyes.add(eye);
  }
  eyes.position.set(0, 0.05, 0.39); root.add(eyes);
  // face foam: a soft ring round a dark recess
  const ring = mask(2.06, 1.12, 0.38, 0.22);
  ring.holes.push(new THREE.Path(mask(1.9, 0.98, 0.34, 0.16).getPoints(14)));
  b.add(soften(extrude(ring, 0.16, 0.05)), foam, { p: [0, 0, -0.62] });
  b.add(new THREE.ShapeGeometry(mask(2.0, 1.06, 0.34, 0.18), 14).rotateY(Math.PI), dark, { p: [0, 0, -0.465] });
  // each lens and its rim is a piece of its own, so the two can slide together
  const lenses = [-1, 1].map((s) => {
    const rim = new Batch(), unit = new THREE.Group();
    rim.add(new THREE.TorusGeometry(LENS.r + 0.045, 0.045, 18, 72), blue, { p: [0, 0, -0.01] });
    rim.add(new THREE.TorusGeometry(LENS.r + 0.004, 0.012, 10, 72), glow, { p: [0, 0, -0.045] });
    rim.add(new THREE.CylinderGeometry(LENS.r + 0.07, LENS.r + 0.07, 0.1, 48, 1, true).rotateX(Math.PI / 2), dark, { p: [0, 0, 0.03] });
    unit.add(rim.build({ cast: false, receive: false })); unit.position.set(s * LENS.x, LENS.y, LENS.z); root.add(unit);
    return { s, unit };
  });
  for (const s of [-1, 1]) {
    // side pods and strap arms
    b.add(new THREE.CapsuleGeometry(0.2, 0.18, 8, 20), blue, { p: [s * 1.13, 0.02, -0.08], s: [0.5, 1, 1] });
    b.add(new THREE.TorusGeometry(0.13, 0.02, 10, 40).rotateY(Math.PI / 2), metal, { p: [s * 1.235, 0.02, -0.08] });
    // tracking cameras on the visor's lower corners
    b.add(new THREE.CylinderGeometry(0.05, 0.05, 0.03, 24).rotateX(Math.PI / 2), metal, { p: [s * 0.8, -0.27, 0.395] });
    b.add(new THREE.CylinderGeometry(0.034, 0.034, 0.035, 24).rotateX(Math.PI / 2), dark, { p: [s * 0.8, -0.27, 0.397] });
    const arm = new THREE.CatmullRomCurve3([[1.14, 0.02, -0.1], [1.3, 0.05, -0.6], [1.28, 0.28, -1.15], [1.0, 0.95, -1.4], [0.5, 1.32, -1.45], [0, 1.42, -1.46]].map(([x, y, z]) => new THREE.Vector3(x * s, y, z)));
    b.add(new THREE.TubeGeometry(arm, 48, 0.062, 14), strap);
  }
  b.add(new THREE.SphereGeometry(0.15, 20, 16), blue, { p: [0, 1.42, -1.46], s: [1.5, 0.75, 0.9] });
  root.add(b.build({ cast: false, receive: false }));
  grow(root, ["felt", "curl"], 0.026, small ? 3 : 4); grow(root, ["knit"], 0.014, 3);

  const solid = new Set<THREE.Material>();
  root.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) { m.stencilWrite = true; m.stencilRef = GOGGLES_STENCIL; m.stencilZPass = THREE.ReplaceStencilOp; m.stencilFuncMask = LENS_STENCIL; solid.add(m); } });

  const lensMat = new THREE.MeshBasicMaterial({ color: "#000000", stencilWrite: true, stencilRef: LENS_STENCIL, stencilZPass: THREE.ReplaceStencilOp });
  for (const { unit } of lenses) {
    const lens = new THREE.Mesh(new THREE.CircleGeometry(LENS.r, 128), lensMat);
    lens.rotation.y = Math.PI; lens.renderOrder = -1; // marked first, so merge() can keep the headset out of it
    unit.add(lens);
  }

  // curved-glass sheen, drawn over the space view and only inside the lenses
  const glass = new THREE.Group();
  glass.matrixAutoUpdate = false;
  const glassMats = lenses.map(({ s }) => new THREE.ShaderMaterial({
    transparent: true, depthTest: false, depthWrite: false, stencilWrite: true, stencilRef: LENS_STENCIL, stencilFunc: THREE.EqualStencilFunc,
    uniforms: { uOpacity: { value: 1 }, uOther: { value: (s * 2 * LENS.x) / LENS.r } }, // where the other lens is, in lens radii
    vertexShader: "varying vec2 v; void main(){ v = uv * 2. - 1.; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    fragmentShader: `varying vec2 v; uniform float uOpacity, uOther; void main(){
      float other = length(v - vec2(uOther, 0.)); // only the outline of the two together is edged
      float edge = smoothstep(.62, 1., min(length(v), other));
      float arc = smoothstep(.10, .0, abs(length(v - vec2(.10,-.12)) - .80)) * smoothstep(.1, .75, dot(normalize(v), normalize(vec2(-.6,.8)))) * smoothstep(.95, 1.2, other);
      vec3 c = mix(vec3(.12,.35,1.), vec3(.35,.85,1.), v.y * .5 + .5) * edge * .5 + vec3(1.) * arc * .5;
      float a = max(max(c.r, c.g), c.b);
      float alpha = a * uOpacity;
      gl_FragColor = vec4(c / max(a, .001), other < 1. ? 1. - sqrt(1. - alpha) : alpha); // both lenses draw where they overlap
    }`,
  }));
  const panes = lenses.map(({ s }, i) => {
    const m = new THREE.Mesh(new THREE.CircleGeometry(LENS.r, 128), glassMats[i]);
    m.position.set(s * LENS.x, LENS.y, LENS.z - 0.005); m.rotation.y = Math.PI;
    glass.add(m); return m;
  });
  /** 0: two separate lenses. 1: slid together into one wide view, the way two eyes see through a headset. */
  const merge = (v: number) => {
    const gap = LENS.x + (MERGED.x - LENS.x) * v, z = LENS.z + (MERGED.z - LENS.z) * v;
    lenses.forEach(({ s, unit }, i) => { unit.position.x = panes[i].position.x = s * gap; unit.position.z = z; panes[i].position.z = z - 0.005; glassMats[i].uniforms.uOther.value = (s * 2 * gap) / LENS.r; });
    // while they overlap, nothing of the headset may cover the view through either lens
    for (const m of solid) m.stencilFunc = v > 0 ? THREE.EqualStencilFunc : THREE.AlwaysStencilFunc;
  };
  /** Eyelids: a quick blink every few seconds, every other one a double. */
  const lid = (since: number) => (since > 0 && since < 0.2 ? Math.sin((since / 0.2) * Math.PI) : 0);
  const blink = (t: number) => { const since = t % 2.7; eyes.scale.y = 1 - 0.93 * Math.max(lid(since), t % 5.4 > 2.7 ? lid(since - 0.3) : 0); };

  return { root, glass, blink, merge, setSheen: (v: number) => { for (const m of glassMats) m.uniforms.uOpacity.value = v; } };
}
