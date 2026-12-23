import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { createClouds } from "./clouds";
import { Batch, canopy, noise3, puck, rng, sculpt } from "./kit";
import { finish, mood, palette, type Finish, type Mood } from "./texture";

// The hero illustration (public/img/cc-bg-desktop.png, 1466×1073) rebuilt in 3D. The castle
// stands at the origin at 100 illustration pixels per unit, and `at` converts any other
// pixel position to world space for a chosen depth, so the layout matches the picture.
export const CAM_Z = 13, CAM_Y = 0.8;
const depth = (z: number) => (CAM_Z - z) / CAM_Z;
const at = (px: number, py: number, z: number): [number, number, number] => [((px - 733) / 100) * depth(z), CAM_Y + ((865 - py) / 100) * depth(z), z];

const C = {
  orange: "#ff7326", deep: "#f0501c", red: "#ee4034", yellow: "#ffbe21", cream: "#fff1e0", white: "#ffffff", sky: "#47b4f2",
  steel: "#5b9fd6", wall: "#93a9c9", pink: "#ff8585", grass: "#74bf3f", leaf: "#58ab4b", dark: "#37805a", lime: "#a9cc38",
  path: "#d6a9c4", plaza: "#e6c2d0", glass: "#7cc6f5", rail: "#8fb0d0", ink: "#4a5f8a",
};

const sphere = new THREE.SphereGeometry(1, 28, 18), ball = new THREE.SphereGeometry(1, 18, 12); // ball: for things only a few pixels wide

export type Park = { scene: THREE.Scene; feel: Mood; layout: (portrait: boolean) => void; tick: (t: number) => void };

export function createPark(env: THREE.Texture, cloudMap: THREE.Texture, shadowSize: number): Park {
  const scene = new THREE.Scene();
  const feel = mood(0.4, 1.15, "#b9a6d4"), paint = palette(feel);
  let cloth: Finish = "spray"; // the finish the parts below currently get
  const mat = (color: string, opts?: Parameters<typeof paint>[2]) => paint(color, cloth, opts);
  scene.environment = env;
  scene.environmentIntensity = 0.34;
  scene.fog = new THREE.Fog("#bfe6ff", 16, 46);

  const sun = new THREE.DirectionalLight("#ffedcb", 3.2);
  sun.position.set(-7, 12, 9);
  sun.castShadow = true;
  sun.shadow.mapSize.set(shadowSize, shadowSize);
  Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 10, bottom: -8, near: 1, far: 40 });
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03; sun.shadow.radius = 5;
  sun.shadow.autoUpdate = false; // nothing that casts a shadow here moves, so they're drawn once
  scene.add(sun, new THREE.HemisphereLight("#c4e4ff", "#ffcdb0", 0.82));

  // sky dome: the illustration's blue, paler toward the horizon, with the glow at top left
  const sky = new THREE.Mesh(new THREE.SphereGeometry(90, 32, 24), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: "varying vec3 v; void main(){ v = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }",
    fragmentShader: `varying vec3 v; void main(){
      float h = clamp(v.y * 2.1, 0., 1.);
      vec3 c = mix(vec3(.60,.88,1.), vec3(.06,.49,.97), smoothstep(0., .72, h)); // deep enough up high for white text
      float g = pow(max(dot(normalize(v), normalize(vec3(-.62,.5,-.75))), 0.), 14.);
      gl_FragColor = vec4(mix(c, vec3(.70,.92,1.), g * .38), 1.);
    }`,
  }));
  scene.add(sky);

  let b = new Batch(); // the batch the helpers below currently add to
  const canopyMat = paint("#ffffff", "canvas", { vertexColors: true, side: THREE.DoubleSide });
  const torus = (r: number, tube: number, arc = Math.PI * 2) => new THREE.TorusGeometry(r, tube, r > 0.8 ? 14 : 10, Math.round((r > 0.8 ? 56 : 32) * (arc > 3.2 ? 1 : 0.6)), arc);
  const box = (w: number, h: number, d: number, r = 0.06) => new RoundedBoxGeometry(w, h, d, 2, r);
  const cyl = (r: number, h: number, r2 = r) => new THREE.CylinderGeometry(r2, r, h, r > 0.1 ? 28 : 8).translate(0, h / 2, 0);

  castle();
  function castle() {
    // airbrushed walls with felt rims, knitted rings and a chalk dome
    b.add(puck(2.15, 0.12), mat(C.plaza));
    b.add(cyl(1.24, 0.95), mat(C.wall), { p: [0, 0.1, 0] });
    b.add(puck(1.42, 0.16), mat(C.yellow), { p: [0, 0.34, 0] });
    for (const a of [-1.12, -0.62, 0.62, 1.12]) b.at({ r: [0, a, 0] }, () => {
      b.add(torus(0.19, 0.075), mat(C.orange), { p: [0, 0.72, 1.26] });
      b.add(new THREE.CircleGeometry(0.17, 24), mat(C.glass), { p: [0, 0.72, 1.27] });
    });
    // side wings
    for (const s of [-1, 1]) {
      b.add(box(1.9, 0.42, 0.9), mat(C.wall), { p: [s * 2.1, 0.21, -0.35] });
      b.add(box(2, 0.12, 1), mat(C.yellow), { p: [s * 2.1, 0.46, -0.35] });
      b.add(sphere, mat(C.orange), { p: [s * 1.85, 0.55, -0.3], s: [0.34, 0.34, 0.34] });
      b.add(sphere, mat(C.orange), { p: [s * 2.5, 0.52, -0.3], s: [0.28, 0.28, 0.28] });
    }
    // door
    b.add(box(0.72, 1.04, 0.3, 0.14), mat(C.red), { p: [0, 0.54, 1.3] });
    b.add(box(0.5, 0.86, 0.32, 0.12), mat(C.orange), { p: [0, 0.5, 1.33] });
    b.add(box(0.32, 0.26, 0.34, 0.06), mat(C.glass), { p: [0, 0.74, 1.345] });
    b.add(new THREE.CapsuleGeometry(0.05, 0.12, 6, 14), mat(C.yellow), { p: [0, 0.36, 1.5] });
    b.add(box(0.95, 0.08, 0.5, 0.03), mat(C.deep), { p: [0, 0.08, 1.5] });
    // awning and stacked rims
    b.add(canopy(1.3, 1.82, 0.42, [C.sky, "#ffe45c", "#2f9be8", "#a8e2ff"], 24), canopyMat, { p: [0, 0.94, 0] });
    cloth = "felt";
    b.add(puck(1.52, 0.2), mat(C.deep), { p: [0, 1.3, 0] });
    b.add(puck(1.62, 0.18), mat(C.pink), { p: [0, 1.44, 0] });
    b.add(puck(1.74, 0.17), mat(C.yellow), { p: [0, 1.59, 0] });
    // upper floor
    cloth = "spray";
    b.add(puck(1.22, 0.55, 0.12), mat(C.orange), { p: [0, 1.72, 0] });
    b.add(puck(0.47, 0.44, 0.1), mat(C.deep), { p: [0, 1.74, 0.98] });
    b.add(puck(0.53, 0.15, 0.07), mat(C.yellow), { p: [0, 2.12, 0.98] });
    for (const s of [-1, 1]) {
      b.add(torus(0.36, 0.13, Math.PI), mat(C.orange), { p: [s * 0.72, 2.0, 0.86], r: [0, s * 0.35, 0] });
      b.add(box(0.26, 0.5, 0.1, 0.05), mat(C.glass), { p: [s * 0.68, 2.02, 0.98], r: [0, s * 0.35, 0] });
      b.add(puck(0.36, 0.34, 0.1), mat(C.deep), { p: [s * 0.95, 1.74, 0.72] });
      b.add(puck(0.41, 0.12, 0.06), mat(C.yellow), { p: [s * 0.95, 2.03, 0.72] });
    }
    // dome, hoop and the two orange balls
    cloth = "chalk";
    b.add(sphere, mat(C.white), { p: [0, 2.3, 0], s: [0.99, 1.04, 0.99] });
    for (const a of [-0.9, -0.45, 0.45, 0.9]) b.add(torus(1, 0.012, Math.PI), mat("#ffd9c2"), { p: [0, 2.3, 0], r: [0, a + Math.PI / 2, 0], s: [1, 1.05, 1] });
    cloth = "knit";
    b.add(torus(1.19, 0.105), mat(C.orange), { p: [0, 2.18, 0.1] });
    for (const s of [-1, 1]) b.add(sphere, mat(C.orange), { p: [s * 0.95, 3.07, 0.1], s: 0.185 });
    // round window
    cloth = "spray";
    b.add(sphere, mat(C.orange), { p: [0, 2.52, 0.8], s: [0.42, 0.42, 0.2] });
    b.add(torus(0.3, 0.1), mat(C.deep), { p: [0, 2.52, 0.98] });
    b.add(new THREE.CircleGeometry(0.25, 28), mat(C.glass), { p: [0, 2.52, 1.005] });
    b.add(box(0.5, 0.035, 0.03, 0.01), mat(C.ink), { p: [0, 2.52, 1.02] });
    b.add(box(0.035, 0.5, 0.03, 0.01), mat(C.ink), { p: [0, 2.52, 1.02] });
    for (const s of [-1, 1]) b.add(torus(0.085, 0.035, Math.PI * 1.5), mat(C.orange), { p: [s * 0.12, 2.98, 0.82], r: [0, 0, s > 0 ? -0.6 : Math.PI + 0.6 - Math.PI * 0.5] });
    // crown and halo
    cloth = "felt";
    for (const [x, h] of [[-0.23, 0.42], [0, 0.3], [0.23, 0.42]]) b.add(box(0.21, h, 0.34, 0.07), mat(C.cream), { p: [x, 3.3 + h / 2, 0.1] });
    cloth = "knit";
    b.add(torus(0.44, 0.1), mat(C.orange), { p: [0, 3.86, 0.1], r: [Math.PI / 2 - 0.42, 0, 0] });
  }

  // ground: lawn, the pink path to the door, plaza
  const lawn = new THREE.Mesh(new THREE.CircleGeometry(48, 48), paint(C.grass, "crayon", { scale: 2.2 }));
  lawn.rotation.x = -Math.PI / 2; lawn.receiveShadow = true;
  scene.add(lawn);
  const flat = (pts: [number, number][], color: string, y: number) => {
    const m = new THREE.Mesh(new THREE.ShapeGeometry(new THREE.Shape(new THREE.SplineCurve(pts.map(([x, z]) => new THREE.Vector2(x, -z))).getPoints(90))), mat(color));
    m.rotation.x = -Math.PI / 2; m.position.y = y; m.receiveShadow = true;
    scene.add(m);
  };
  cloth = "chalk";
  flat([[-0.7, 1.4], [-0.8, 4], [-1.3, 6], [-2.6, 7.6], [-6, 8.8], [-16, 9.2], [-16, 14], [16, 14], [16, 9.4], [6, 8.6], [2.6, 7.2], [1.3, 5.6], [0.8, 4], [0.7, 1.4]], C.path, 0.012);
  flat([[-9, 0.2], [-3, 1.9], [0, 2.6], [3, 1.9], [9, 0.2], [9, -1], [0, -1.5], [-9, -1]], C.plaza, 0.008);

  // inflatable arches
  const arch = (R: number, tube: number, front: string, back: string) => {
    cloth = "knit";
    for (const [z, c] of [[0, front], [-tube * 1.35, back]] as const) {
      b.add(torus(R, tube, Math.PI), mat(c), { p: [0, 0.35, z] });
      for (const s of [-1, 1]) b.add(cyl(tube, 0.37), mat(c), { p: [s * R, 0, z] });
    }
  };
  const left = new THREE.Group(), right = new THREE.Group();
  scene.add(left, right);

  scene.add(b.build());

  // left side: orange arch with a ticket kiosk, beach balls, tents
  b = new Batch();
  {
    b.at({ p: [-3.55, 0, 2.7], r: [0, 0.16, 0] }, () => {
      arch(1.08, 0.24, C.orange, C.yellow);
      cloth = "crayon";
      b.add(box(0.1, 1.15, 0.1, 0.03), mat(C.red), { p: [-0.35, 0.57, -0.4] });
      b.add(box(0.1, 1.15, 0.1, 0.03), mat(C.red), { p: [0.35, 0.57, -0.4] });
      b.add(box(0.7, 0.72, 0.5, 0.08), mat(C.yellow), { p: [0.72, 0.36, 0.35] });
      b.add(box(0.8, 0.12, 0.6, 0.05), mat(C.orange), { p: [0.72, 0.76, 0.35] });
      b.add(box(0.48, 0.4, 0.06, 0.04), mat(C.glass), { p: [0.72, 0.4, 0.6] });
      b.add(box(0.9, 0.5, 0.5, 0.06), mat(C.cream), { p: [-0.1, 0.25, -0.6] });
    });
    beachBall(-3.62, 1.9, 1.95, 0.42);
    beachBall(-2.45, 1.2, 1.2, 0.33);
    tent(-6.4, -1.6, 1.0, 0.62, [C.red, C.white]);
    tent(-2.95, -2.1, 0.85, 0.72, [C.pink, C.white]);
  }
  left.add(b.build());

  // right side: yellow arch with the snack truck and big screen, tent, blue tower
  b = new Batch();
  {
    b.at({ p: [2.75, 0, 2.7], r: [0, -0.16, 0] }, () => {
      arch(1.02, 0.23, C.yellow, C.orange);
      cloth = "crayon";
      // snack truck
      b.add(box(0.72, 0.46, 0.42, 0.07), mat(C.orange), { p: [-0.42, 0.34, 0.12] });
      b.add(box(0.8, 0.14, 0.5, 0.05), mat(C.white), { p: [-0.42, 0.62, 0.12] });
      b.add(box(0.36, 0.2, 0.05, 0.03), mat(C.cream), { p: [-0.42, 0.4, 0.34] });
      b.add(sphere, mat(C.sky), { p: [-0.36, 0.72, 0.12], s: [0.17, 0.09, 0.13] });
      for (const x of [-0.63, -0.2]) b.add(cyl(0.09, 0.06), mat(C.ink), { p: [x, 0.1, 0.32], r: [Math.PI / 2, 0, 0] });
      // big-screen machine
      b.add(box(0.72, 0.95, 0.45, 0.16), mat(C.cream), { p: [0.36, 0.6, -0.28] });
      b.add(box(0.52, 0.42, 0.06, 0.12), mat("#5d6f95"), { p: [0.36, 0.76, -0.05] });
      b.add(box(0.08, 0.5, 0.08, 0.02), mat(C.red), { p: [0.02, 1.15, -0.28] });
    });
    beachBall(3.72, 0.62, 3.0, 0.23);
    beachBall(4.12, 0.6, 2.9, 0.27);
    tent(6.6, -0.4, 1.75, 1.15, [C.pink, C.white, C.yellow, C.white]);
    tower(at(980, 0, -2)[0], -2, 3.05, 0.27);
  }
  right.add(b.build());

  function beachBall(x: number, y: number, z: number, r: number) {
    cloth = "felt";
    b.add(sphere, mat(C.white), { p: [x, y, z], s: r });
    for (const a of [0.2, 2.3, 4.4]) b.add(new THREE.SphereGeometry(1.012, 14, 18, a, 0.95), mat(C.orange), { p: [x, y, z], s: r, r: [0.6, 0, 0.5] });
  }
  function tent(x: number, z: number, r: number, h: number, colors: string[]) {
    cloth = "canvas";
    b.add(cyl(r * 0.8, h), mat(C.cream), { p: [x, 0, z] });
    for (let i = 0; i < 8; i++) b.add(cyl(0.035, h), mat(C.red), { p: [x + Math.sin((i / 8) * 6.283) * r * 0.86, 0, z + Math.cos((i / 8) * 6.283) * r * 0.86] });
    b.add(canopy(0.08, r, r * 0.72, colors, colors.length * 5, { curve: 0.72, scallop: r * 0.09 }), canopyMat, { p: [x, h, z] });
    b.add(ball, mat(C.red), { p: [x, h + r * 0.76, z], s: r * 0.1 });
  }
  function tower(x: number, z: number, h: number, r: number) {
    cloth = "pencil";
    b.add(cyl(r, h, r * 0.94), mat(C.steel), { p: [x, 0, z] });
    b.add(puck(r * 1.5, 0.17, 0.07), mat(C.yellow), { p: [x, h, z] });
    b.add(cyl(r * 1.25, 0.22), mat(C.glass), { p: [x, h + 0.15, z] });
    b.add(new THREE.SphereGeometry(1, 28, 14, 0, 6.2832, 0, Math.PI / 2), mat(C.sky), { p: [x, h + 0.35, z], s: [r * 1.45, r * 1.4, r * 1.45] });
    b.add(cyl(0.018, 0.4), mat(C.white), { p: [x, h + 0.7, z] });
  }
  // everything else shares one batch
  const e = new Batch();
  {
    // balloon hoop behind the left arch
    cloth = "spray";
    const r = rng(9), hoop = [C.sky, "#ffb7a8", "#ffc98f", C.pink, "#fff3e6"], hoopBatch = new Batch();
    const [hx, hy] = at(290, 672, -0.8), hr = 1.2 * depth(-0.8);
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 2;
      hoopBatch.add(ball, mat(hoop[i % 5]), { p: [hx + Math.cos(a) * hr, hy + Math.sin(a) * hr, -0.8 + (r() - 0.5) * 0.25], s: 0.13 + r() * 0.13 });
    }
    left.add(hoopBatch.build());
    // distant second tower and city
    const [city, city2] = ["#a5d5f5", "#bfe3fa"].map((color) => finish(new THREE.MeshBasicMaterial({ color, fog: false }), "crayon", feel, 2.4));
    const rc = rng(4);
    for (let i = 0; i < 64; i++) {
      const x = -34 + i * 1.08 + rc(), h = 1.4 + rc() * 2.7 + (Math.abs(x) > 9 ? 1.2 : 0), w = 0.7 + rc() * 0.9;
      e.add(new RoundedBoxGeometry(w, h, 0.6, 1, 0.12), i % 2 ? city : city2, { p: [x, h / 2, -19 - (i % 3)] });
      if (i % 4 === 0) e.add(ball, i % 2 ? city : city2, { p: [x, h, -19 - (i % 3)], s: [w * 0.45, w * 0.5, 0.3] });
    }
    // railings
    cloth = "pencil";
    const rail = (x0: number, z0: number, x1: number, z1: number, h: number) => {
      const post = new THREE.CylinderGeometry(0.011, 0.011, h, 6, 1, true).translate(0, h / 2, 0), len = Math.hypot(x1 - x0, z1 - z0), a = -Math.atan2(z1 - z0, x1 - x0);
      e.at({ p: [x0, 0, z0], r: [0, a, 0] }, () => {
        for (const y of [h, h * 0.18]) e.add(new THREE.CylinderGeometry(0.022, 0.022, len, 8).translate(0, len / 2, 0).rotateZ(-Math.PI / 2), mat(C.rail), { p: [0, y, 0] });
        for (let x = 0; x <= len + 0.01; x += 0.14) e.add(post, mat(C.rail), { p: [x, 0, 0] });
      });
    };
    rail(-9, 4.6, -3.7, 4.6, 0.42); rail(-3.7, 4.6, -2.3, 4.2, 0.4); rail(3.7, 4.5, 9, 4.9, 0.42); rail(1.65, 3.9, 3.3, 3.9, 0.32); rail(-2.1, 2.9, -1.45, 2.8, 0.3);
    cloth = "curl";
    // bushes: overlapping rounded clumps, each softly uneven
    const rb = rng(21);
    const leaf = (d: THREE.Vector3) => 0.94 + 0.12 * noise3(d.x * 2.2 + 9, d.y * 2.2 + 9, d.z * 2.2 + 9);
    const leafy = sculpt(new THREE.SphereGeometry(1, 24, 14), leaf), leafySmall = sculpt(new THREE.SphereGeometry(1, 16, 10), leaf);
    const bush = (x: number, z: number, r: number, color: string) => {
      e.add(leafy, mat(color), { p: [x, r * 0.55, z], s: [r, r * 0.86, r] });
      for (let i = 0; i < 5; i++) { const a = i * 1.257 + rb() * 0.6, k = r * (0.46 + rb() * 0.22); e.add(leafySmall, mat(color), { p: [x + Math.cos(a) * r * 0.74, k * 0.62 + rb() * r * 0.3, z + Math.sin(a) * r * 0.55], s: k }); }
    };
    bush(-5.6, 3.6, 0.8, C.dark); bush(-6.8, 2.6, 1.0, C.leaf); bush(-7.4, -1.5, 1.7, C.leaf); bush(-5.4, -2.6, 1.35, "#79c65a"); bush(-9.2, 1, 1.6, C.leaf);
    bush(0.98, 2.35, 0.19, C.lime); bush(3.42, 4.35, 0.26, C.lime); bush(-1.75, -1.5, 0.6, "#8fd05f"); bush(2.35, -1.4, 0.5, C.lime);
    bush(5.3, 3.5, 0.72, C.dark); bush(4.75, 2.1, 0.62, C.leaf); bush(6.4, 2.9, 1.0, C.leaf); bush(5.4, -1.6, 0.9, "#8fd05f"); bush(8.6, 1.4, 1.5, C.lime); bush(9.6, 3.2, 1.3, C.dark);
    bush(3.35, 8.1, 0.62, C.dark); bush(2.55, 8.75, 0.42, "#37835a"); bush(4.5, 7.7, 0.75, C.leaf); bush(5.7, 7.4, 0.8, C.dark);
    // balloon poles
    cloth = "crayon";
    for (const [px, py, z, r, c] of [[100, 592, 2.4, 0.3, C.yellow], [1166, 634, 0.6, 0.3, C.yellow], [1361, 610, 2, 0.3, "#f2647a"], [362, 742, 0.2, 0.2, C.yellow], [497, 760, -3, 0.13, C.red], [580, 760, -3, 0.13, C.red], [931, 744, -2.4, 0.14, C.yellow], [-90, 560, 1.5, 0.3, C.sky], [1580, 560, 1.4, 0.32, C.orange]] as const) {
      const [x, y] = at(px, py, z);
      e.add(cyl(0.028, y - r), mat("#e8eef7"), { p: [x, 0, z] });
      e.add(sphere, mat(c), { p: [x, y, z], s: [r, r * 1.06, r] });
      e.add(ball, mat(C.red), { p: [x, y - r * 1.12, z], s: r * 0.17 });
    }
    // bunting
    cloth = "felt";
    const flagMat = [C.yellow, C.pink, C.sky, "#ffd9a0", C.orange].map((c) => mat(c, { side: THREE.DoubleSide }));
    const tri = new THREE.BufferGeometry();
    tri.setAttribute("position", new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0, -1, 0], 3)); tri.computeVertexNormals();
    const bunting = (a: number[], c: number[], sag: number, n: number, size: number) => {
      const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(...a), new THREE.Vector3((a[0] + c[0]) / 2, Math.min(a[1], c[1]) - sag, (a[2] + c[2]) / 2), new THREE.Vector3(...c));
      e.add(new THREE.TubeGeometry(curve, 24, 0.009, 5), mat(C.white));
      for (let i = 0; i < n; i++) { const p = curve.getPoint((i + 0.5) / n), t = curve.getTangent((i + 0.5) / n); e.add(tri, flagMat[i % 5], { p: [p.x, p.y, p.z], r: [0.12, 0, Math.atan2(t.y, t.x)], s: size }); }
    };
    bunting(at(-90, 560, 1.5), at(100, 640, 2.4), 0.3, 6, 0.24);
    bunting(at(100, 640, 2.4), at(362, 772, 0.2), 0.5, 8, 0.22);
    bunting(at(370, 760, -3), at(640, 755, -3), 0.35, 13, 0.24);
    bunting(at(850, 750, -3), at(1166, 680, 0.6), 0.5, 14, 0.24);
    bunting(at(1166, 680, 0.6), at(1361, 645, 2), 0.35, 7, 0.24);
    bunting(at(1361, 645, 2), at(1580, 560, 1.4), 0.4, 6, 0.27);
    // birds
    cloth = "spray";
    for (const [px, py] of [[70, 438], [210, 430], [152, 463]]) for (const s of [-1, 1]) e.add(new THREE.CapsuleGeometry(0.02, 0.2, 3, 8), mat(C.white), { p: [at(px, py, -4)[0] + s * 0.1, at(px, py, -4)[1], -4], r: [0, 0, s * 1.15] });
  }
  scene.add(e.build());

  // clouds in the same banks as the illustration: [shape, px, py, width in px, depth, drift]
  const clouds = createClouds(cloudMap, ([
    [0, 120, 520, 860, -34, 0.5], [2, 30, 640, 620, -28, 0.8], [2, 450, 640, 480, -30, 0.8], [3, 590, 730, 260, -26, 1],
    [1, 1440, 520, 860, -34, 0.5], [2, 1330, 660, 700, -28, 0.8], [2, 960, 740, 420, -30, 0.8], [3, 1120, 520, 330, -26, 1.2],
    [1, -560, 520, 900, -33, 0.5], [0, 2080, 540, 900, -33, 0.5],
  ] as const).map(([shape, px, py, w, z, speed]) => { const [x, y] = at(px, py, z); return { shape, x, y, z, w: (w / 100) * depth(z), speed }; }));
  scene.add(clouds.group);

  // drifting confetti
  const conf: THREE.Mesh[] = [];
  const rq = rng(5), confGeo = new THREE.PlaneGeometry(0.3, 0.2, 5, 1);
  { const p = confGeo.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, Math.cos(p.getX(i) * 9) * 0.05); confGeo.computeVertexNormals(); }
  const confSpots = [[-190, 250], [-40, 410], [1610, 230], [1470, 430], [1680, 390], [-110, 130], [1540, 110], [130, 460], [1340, 480]];
  const paper = [C.yellow, "#5fcf52", C.orange, C.pink, "#ff7eb0"].map((color) => finish(new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }), "spray", feel)); // unlit: bright from both sides
  confSpots.forEach(([px, py], i) => {
    const mesh = new THREE.Mesh(confGeo, paper[i % 5]);
    mesh.position.set(...at(px, py, 3)); mesh.scale.setScalar(i < 5 ? 0.95 : 0.6);
    mesh.userData = { x: mesh.position.x, y: mesh.position.y, k: rq() * 6 };
    conf.push(mesh); scene.add(mesh);
  });

  return {
    scene, feel,
    // narrow screens pull the two sides in toward the castle, as the mobile illustration does
    layout(portrait) { feel.coarse.value = portrait ? 1.35 : 1; left.position.x = portrait ? 1.35 : 0; right.position.x = portrait ? -0.75 : 0; clouds.layout(portrait); clouds.tick(0); sun.shadow.needsUpdate = true; },
    tick(t) {
      clouds.tick(t);
      for (const c of conf) { const k = c.userData.k + t * 0.6; c.position.y = c.userData.y + Math.sin(k) * 0.16; c.position.x = c.userData.x + Math.cos(k * 0.7) * 0.12; c.rotation.set(k * 0.5, k * 0.7, k * 0.3); }
    },
  };
}
