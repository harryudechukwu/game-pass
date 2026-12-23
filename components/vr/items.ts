import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { Batch, noise3, puck, rng, sculpt, soften } from "./kit";
import { finish, type Mood, type Paint } from "./texture";

// The three things you fly past in space: controller, ice cream, gift. Blues and white, with
// a little gold so each one still pops.
const still = { cast: true, receive: true };
const smooth = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export function controller(paint: Paint, scene: Mood) {
  const b = new Batch();
  // a knitted controller with felt buttons
  const shell = paint("#1b63f5", "knit"), pale = paint("#eef5ff", "felt", { scale: 0.7 }), navy = paint("#12286b", "crayon", { scale: 0.7 }), rubber = paint("#17337f", "curl", { scale: 0.5 });
  const glow = finish(new THREE.MeshBasicMaterial({ color: "#8fe9ff" }), "spray", scene);
  const outline = (k: number) => {
    const s = new THREE.Shape(), c = (...n: number[]) => s.bezierCurveTo(...(n.map((v) => v * k) as [number, number, number, number, number, number]));
    s.moveTo(-0.62 * k, 0.56 * k); c(-0.3, 0.62, 0.3, 0.62, 0.62, 0.56); c(1.18, 0.56, 1.4, -0.1, 1.5, -0.62); c(1.54, -0.98, 1.12, -1.04, 0.9, -0.62);
    c(0.7, -0.28, 0.5, -0.24, 0, -0.24); c(-0.5, -0.24, -0.7, -0.28, -0.9, -0.62); c(-1.12, -1.04, -1.54, -0.98, -1.5, -0.62); c(-1.4, -0.1, -1.18, 0.56, -0.62, 0.56);
    return s;
  };
  // a deep rounded bevel gives the grips their puffy, moulded shape
  b.add(soften(new THREE.ExtrudeGeometry(outline(0.9), { depth: 0.06, bevelEnabled: true, bevelSize: 0.3, bevelThickness: 0.34, bevelSegments: 12, curveSegments: 20 })), shell, { p: [0, 0, -0.03] });
  const z = 0.37;
  // touchpad with a light line round it
  b.add(new RoundedBoxGeometry(0.78, 0.42, 0.06, 2, 0.03), glow, { p: [0, 0.36, z - 0.005] });
  b.add(new RoundedBoxGeometry(0.73, 0.37, 0.08, 2, 0.035), pale, { p: [0, 0.36, z] });
  for (const s of [-1, 1]) {
    b.add(new THREE.CapsuleGeometry(0.03, 0.08, 6, 12), pale, { p: [s * 0.5, 0.42, z] });
    // recessed collar, stem and dished cap of each stick
    b.add(new THREE.TorusGeometry(0.21, 0.035, 14, 48), pale, { p: [s * 0.42, -0.06, z] });
    b.add(new THREE.CircleGeometry(0.2, 40), navy, { p: [s * 0.42, -0.06, z + 0.004] });
    b.add(new THREE.CylinderGeometry(0.07, 0.11, 0.16, 24).rotateX(Math.PI / 2), navy, { p: [s * 0.42, -0.06, z + 0.08] });
    b.add(new THREE.LatheGeometry([[0, 0.05], [0.09, 0.055], [0.125, 0.085], [0.15, 0.09], [0.168, 0.07], [0.168, 0.02], [0.14, 0], [0, 0]].map(([x, y]) => new THREE.Vector2(x, y)), 40).rotateX(Math.PI / 2), rubber, { p: [s * 0.42, -0.06, z + 0.14] });
    // bumpers and triggers
    b.add(new THREE.CapsuleGeometry(0.1, 0.42, 10, 20).rotateZ(Math.PI / 2 - s * 0.13), pale, { p: [s * 0.82, 0.77, -0.02], s: [1, 1, 1.25] });
    b.add(new RoundedBoxGeometry(0.44, 0.24, 0.3, 2, 0.1), navy, { p: [s * 0.86, 0.72, -0.27], r: [0.35, 0, -s * 0.13] });
  }
  // d-pad: four arms on a dished plate
  b.add(puck(0.3, 0.05, 0.025).rotateX(Math.PI / 2), navy, { p: [-0.95, 0.24, z - 0.02] });
  for (let i = 0; i < 4; i++) b.at({ p: [-0.95, 0.24, z + 0.045], r: [0, 0, (i * Math.PI) / 2] }, () => b.add(new RoundedBoxGeometry(0.13, 0.17, 0.09, 2, 0.03), pale, { p: [0, 0.125, 0], r: [-0.12, 0, 0] }));
  b.add(puck(0.3, 0.05, 0.025).rotateX(Math.PI / 2), navy, { p: [0.95, 0.24, z - 0.02] });
  for (const [x, y, c] of [[0, 0.16, "#ffd257"], [0.16, 0, "#5fd8ff"], [-0.16, 0, "#ffffff"], [0, -0.16, "#3f8bff"]] as const) b.add(puck(0.072, 0.09, 0.03, 32).rotateX(Math.PI / 2), paint(c, "felt", { scale: 0.6 }), { p: [0.95 + x, 0.24 + y, z + 0.01] });
  // speaker holes and home button
  for (let i = -2; i <= 2; i++) b.add(new THREE.CircleGeometry(0.014, 12), navy, { p: [i * 0.05, 0.06, z + 0.003] });
  b.add(puck(0.05, 0.04, 0.015, 28).rotateX(Math.PI / 2), pale, { p: [0, -0.08, z] });
  return b.build(still);
}

/** A round, hand-dipped scoop: finely grained, with a ruffled lip where it was pressed down. */
function scoop(r: number, seed: number) {
  return sculpt(new THREE.SphereGeometry(1, 64, 44), (d) => {
    const a = Math.atan2(d.z, d.x), ruffle = 0.5 + 0.3 * Math.sin(a * 6 + seed + Math.sin(a * 2 + seed) * 1.6) + 0.2 * Math.sin(a * 13 + seed * 3);
    const edge = -0.34 - 0.1 * ruffle, lip = smooth(edge + 0.13, edge, d.y) * (1 - smooth(edge - 0.12, edge - 0.5, d.y)) * (0.1 + 0.09 * ruffle);
    const grain = (noise3(d.x * 3 + seed, d.y * 3, d.z * 3) - 0.5) * 0.035 + (noise3(d.x * 11, d.y * 19 + seed, d.z * 11) - 0.5) * 0.022 + (noise3(d.x * 30, d.y * 38, d.z * 30 + seed) - 0.5) * 0.011;
    return r * (1 + lip + grain);
  });
}

/** Sauce poured over a scoop of radius r: a smooth coat with a rounded edge and long and short drips. */
function sauce(r: number) {
  const g = new THREE.SphereGeometry(1, 96, 28), p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const a = uv.getX(i) * Math.PI * 2, v = 1 - uv.getY(i), drip = Math.pow(0.5 + 0.5 * Math.sin(a * 5 + Math.sin(a * 2) * 0.9), 1.8) * (0.72 + 0.28 * Math.sin(a * 3 + 1));
    const t = v * (0.92 + 0.62 * drip), k = r * (0.97 + 0.1 * Math.sqrt(Math.max(0, 1 - Math.pow(v, 9))) + 0.018 * drip * smooth(0.6, 0.9, v));
    p.setXYZ(i, Math.cos(a) * Math.sin(t) * k, Math.cos(t) * k, Math.sin(a) * Math.sin(t) * k);
  }
  g.computeVertexNormals();
  return g;
}

export function iceCream(paint: Paint) {
  const b = new Batch(), body = new THREE.Group();
  // waffle cone: the pattern is pressed into the surface, darker in the grooves
  const cone = new THREE.CylinderGeometry(0.66, 0.045, 1.85, 96, 64, true), p = cone.attributes.position, col: number[] = [];
  const light = new THREE.Color("#ffd08a"), deep = new THREE.Color("#d58b45"), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), t = (y + 0.925) / 1.85, rad = Math.hypot(x, z);
    const g = Math.min(Math.abs(Math.sin(a * 6 + t * 8.5)), Math.abs(Math.sin(a * 6 - t * 8.5))), ridge = 1 - smooth(0.06, 0.34, g);
    const k = (rad + ridge * 0.034 * (0.35 + t * 0.65)) / rad;
    p.setX(i, x * k); p.setZ(i, z * k);
    c.copy(deep).lerp(light, 0.35 + ridge * 0.65).multiplyScalar(0.9 + noise3(x * 9, y * 9, z * 9) * 0.2);
    col.push(c.r, c.g, c.b);
  }
  cone.computeVertexNormals();
  cone.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  const coneMesh = new THREE.Mesh(cone, paint("#ffffff", "spray", { vertexColors: true, side: THREE.DoubleSide }));
  coneMesh.position.y = -0.98; coneMesh.castShadow = coneMesh.receiveShadow = true;
  body.add(coneMesh);
  b.add(scoop(0.73, 1), paint("#2467f2", "curl"), { p: [0, 0.32, 0] });
  b.add(scoop(0.63, 4), paint("#f7faff", "chalk"), { p: [0.04, 1.16, 0.01], r: [0, 1, 0.05] });
  b.add(scoop(0.53, 7), paint("#74c4ff", "curl", { scale: 0.8 }), { p: [-0.02, 1.86, 0], r: [0, 2, -0.05] });
  // blue felt sauce, sprinkles, a berry and a rolled wafer
  b.add(sauce(0.565), paint("#1246cf", "felt", { side: THREE.DoubleSide }), { p: [-0.02, 1.86, 0] });
  const r = rng(8), bits = ["#ffffff", "#8fe3ff", "#ffd257", "#bcd6ff"];
  for (let i = 0; i < 46; i++) { const a = r() * 6.283, u = 0.42 + r() * 0.5, k = Math.sqrt(1 - u * u), n = new THREE.Vector3(Math.cos(a) * k, u, Math.sin(a) * k); b.add(new THREE.CapsuleGeometry(0.014, 0.055, 4, 8), paint(bits[i % 4], "spray"), { p: [-0.02 + n.x * 0.62, 1.86 + n.y * 0.62, n.z * 0.62], r: [r() * 6, r() * 6, r() * 6] }); }
  b.add(sculpt(new THREE.SphereGeometry(1, 40, 30), (d) => 0.17 * (d.y > 0.86 ? 0.93 + Math.sin(Math.atan2(d.z, d.x) * 5) * 0.06 : 1)), paint("#2440b0", "spray"), { p: [-0.02, 2.6, 0] });
  b.add(new THREE.CylinderGeometry(0.075, 0.075, 1.0, 28), paint("#eab06a", "pencil"), { p: [0.42, 2.26, -0.2], r: [-0.2, 0, -0.42] });
  for (let i = 0; i < 7; i++) b.at({ p: [0.42, 2.26, -0.2], r: [-0.2, 0, -0.42] }, () => b.add(new THREE.TorusGeometry(0.077, 0.011, 8, 28), paint("#8f5320", "pencil"), { p: [0, -0.42 + i * 0.14, 0], r: [Math.PI / 2 + 0.5, 0, 0] }));
  body.add(b.build(still));
  body.position.y = -0.62; body.scale.setScalar(0.94);
  return body;
}

/** An open, hollow gift box and its separate lid. */
export function gift(paint: Paint, scene: Mood) {
  // hatched wrapping paper, a woven ribbon
  const wrap = paint("#1f66f7", "pencil", { scale: 1.5 }), ribbon = paint("#ffd257", "canvas", { scale: 0.7 }), white = paint("#eef5ff", "felt", { scale: 0.6 });
  const inner = finish(new THREE.MeshStandardMaterial({ color: "#0d3cae", emissive: "#2f8bff", emissiveIntensity: 0.55, roughness: 0.9 }), "chalk", scene);
  const W = 1.7, H = 1.3, T = 0.09, box = new Batch(), lid = new Batch();
  // four walls and a floor: nothing across the top
  for (let i = 0; i < 4; i++) box.at({ r: [0, (i * Math.PI) / 2, 0] }, () => {
    box.add(new RoundedBoxGeometry(W, H, T, 2, 0.04), wrap, { p: [0, 0, W / 2 - T / 2] });
    box.add(new THREE.PlaneGeometry(W - T * 2, H - 0.06), inner, { p: [0, 0, W / 2 - T - 0.004], r: [0, Math.PI, 0] });
    // ribbon down the outside, folded over the rim
    box.add(new RoundedBoxGeometry(0.32, H + 0.03, T + 0.05, 2, 0.02), ribbon, { p: [0, 0, W / 2 - T / 2] });
    for (const [x, y] of [[-0.55, 0.32], [0.55, 0.3], [-0.5, -0.3], [0.56, -0.34], [-0.62, 0], [0.62, 0]]) box.add(puck(0.05, 0.02, 0.009, 24).rotateX(Math.PI / 2), white, { p: [x, y, W / 2 - 0.006] });
  });
  box.add(new RoundedBoxGeometry(W - 0.02, T, W - 0.02, 2, 0.03), wrap, { p: [0, -H / 2 + T / 2, 0] });
  box.add(new THREE.PlaneGeometry(W - T * 2, W - T * 2), finish(new THREE.MeshBasicMaterial({ color: "#9fdcff" }), "chalk", scene), { p: [0, -H / 2 + T + 0.005, 0], r: [-Math.PI / 2, 0, 0] });
  // lid: a plate with its own short sides, hollow underneath
  const LW = 1.86, LH = 0.36;
  lid.add(new RoundedBoxGeometry(LW, T, LW, 2, 0.04), wrap, { p: [0, LH / 2 - T / 2, 0] });
  lid.add(new THREE.PlaneGeometry(LW - T * 2, LW - T * 2), inner, { p: [0, LH / 2 - T - 0.005, 0], r: [Math.PI / 2, 0, 0] });
  for (let i = 0; i < 4; i++) lid.at({ r: [0, (i * Math.PI) / 2, 0] }, () => {
    lid.add(new RoundedBoxGeometry(LW, LH, T, 2, 0.04), wrap, { p: [0, 0, LW / 2 - T / 2] });
    lid.add(new RoundedBoxGeometry(0.34, LH + 0.02, T + 0.04, 2, 0.02), ribbon, { p: [0, 0, LW / 2 - T / 2] });
  });
  for (const a of [0, Math.PI / 2]) lid.add(new RoundedBoxGeometry(0.34, 0.03, LW + 0.03, 2, 0.012), ribbon, { p: [0, LH / 2 + 0.008, 0], r: [0, a, 0] });
  // bow: two folded loops, two tails, a knot
  const loop = new THREE.Shape(), hole = new THREE.Path();
  loop.moveTo(0, 0); loop.bezierCurveTo(0.2, 0.42, 0.78, 0.5, 0.8, 0.2); loop.bezierCurveTo(0.8, -0.04, 0.3, -0.06, 0, 0);
  hole.moveTo(0.1, 0.045); hole.bezierCurveTo(0.27, 0.36, 0.72, 0.4, 0.73, 0.2); hole.bezierCurveTo(0.73, 0.03, 0.32, 0, 0.1, 0.045);
  loop.holes.push(hole);
  const loopGeo = new THREE.ExtrudeGeometry(loop, { depth: 0.24, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 3, curveSegments: 28 }).translate(0, 0, -0.12);
  for (const a of [0.5, 0.5 + Math.PI]) lid.add(loopGeo, ribbon, { p: [0, LH / 2 + 0.04, 0], r: [0, a, 0] });
  for (const a of [-0.55, Math.PI - 0.55]) lid.at({ p: [0, LH / 2 + 0.05, 0], r: [0, a, 0] }, () => lid.add(new RoundedBoxGeometry(0.62, 0.025, 0.2, 2, 0.01), ribbon, { p: [0.33, 0.03, 0], r: [0, 0, -0.1] }));
  lid.add(new RoundedBoxGeometry(0.24, 0.2, 0.28, 2, 0.08), ribbon, { p: [0, LH / 2 + 0.11, 0], r: [0, 0.5, 0] });
  return { box: box.build(still), lid: lid.build(still), rim: H / 2, lidY: H / 2 + 0.03 };
}

export function starGeometry() {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 + Math.PI / 2, d = i % 2 ? 0.088 : 0.17; if (i) s.lineTo(Math.cos(a) * d, Math.sin(a) * d); else s.moveTo(Math.cos(a) * d, Math.sin(a) * d); }
  return new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: true, bevelSize: 0.034, bevelThickness: 0.045, bevelSegments: 5 }).translate(0, 0, -0.01);
}
