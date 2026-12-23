import * as THREE from "three";
import { disposeTree, rng } from "./kit";
import { LENS_STENCIL } from "./goggles";
import { controller, gift, iceCream, starGeometry } from "./items";
import { finish, grow, mood, palette } from "./texture";

// Where each chapter's object floats; the camera stops STOP units in front of it.
export const STOPS = { play: -16, treat: -32, reward: -48, out: -66 };
export const STOP = 7;

/** Reflections for the glossy items: a dark blue room with a big softbox above and cool strips at the sides. */
export function studio(gen: THREE.PMREMGenerator) {
  const room = new THREE.Scene(), geo = new THREE.BoxGeometry(1, 1, 1);
  const panel = (color: string, power: number, p: [number, number, number], s: [number, number, number]) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(power) })); m.position.set(...p); m.scale.set(...s); room.add(m); };
  const walls = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: new THREE.Color("#16337a").multiplyScalar(0.8), side: THREE.BackSide })); walls.scale.set(20, 14, 20); room.add(walls);
  panel("#ffffff", 9, [-2, 6.6, 3], [7, 0.2, 5]); panel("#cfe6ff", 6, [-9.5, 1, 3], [0.2, 7, 3]); panel("#4aa8ff", 9, [9.5, 0, -2], [0.2, 8, 4]); panel("#ffffff", 3.5, [2, 1, 9.6], [3, 4, 0.2]); panel("#0b1d55", 1, [0, -6.8, 0], [18, 0.2, 18]);
  const tex = gen.fromScene(room, 0.03).texture;
  disposeTree(room);
  return tex;
}

export function createSpace(env: THREE.Texture, small: boolean) {
  const scene = new THREE.Scene();
  scene.environment = env;
  scene.environmentIntensity = 0.8;
  const SUN = new THREE.Vector3(-4, 5.5, 6).normalize();
  const key = new THREE.DirectionalLight("#fff6ea", 2.5), rim = new THREE.DirectionalLight("#3f9bff", 4.2);
  rim.position.set(5, 1.5, -5);
  key.castShadow = true;
  key.shadow.mapSize.setScalar(small ? 512 : 1024);
  Object.assign(key.shadow.camera, { left: -2.9, right: 2.9, top: 2.9, bottom: -2.9, near: 2, far: 18 });
  key.shadow.bias = -0.0008; key.shadow.normalBias = 0.025; key.shadow.radius = 4;
  scene.add(key, key.target, rim, new THREE.HemisphereLight("#bcd8ff", "#0b2a7a", 0.5));

  const far = new THREE.Group(); // moves with the camera: infinitely distant
  // clear deep blue, a touch lighter low down; the grain keeps the gradient from showing bands
  const deep = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, uniforms: { uDim: { value: 0 } },
    vertexShader: "varying vec3 v; void main(){ v = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }",
    fragmentShader: `varying vec3 v; uniform float uDim; void main(){
      vec3 c = mix(vec3(.040,.115,.330), vec3(.010,.030,.105), smoothstep(-.55, .45, normalize(v).y));
      float g = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - .5;
      gl_FragColor = vec4(c * (1. - uDim * .35) + g / 160., 1.);
    }`,
  });
  far.add(new THREE.Mesh(new THREE.SphereGeometry(80, 32, 20), deep));
  scene.add(far);

  const starMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uT: { value: 0 }, uPx: { value: 1 } },
    vertexShader: `attribute float size; attribute vec3 tint; attribute float seed; uniform float uT, uPx; varying vec3 c; varying float px;
      void main(){ vec4 m = modelViewMatrix * vec4(position, 1.); gl_Position = projectionMatrix * m;
        float tw = .72 + .28 * sin(uT * (.6 + seed) + seed * 40.); c = tint * tw * smoothstep(.4, 3., -m.z);
        gl_PointSize = size * uPx * clamp(26. / -m.z, .5, 3.); px = gl_PointSize / uPx; }`,
    fragmentShader: "varying vec3 c; varying float px; void main(){ float d = length(gl_PointCoord - .5); float a = smoothstep(.5, .0, d); vec2 q = abs(gl_PointCoord - .5); float spike = max(0., 1. - q.x * q.y * 900.) * a * a * smoothstep(5., 14., px) * .8; gl_FragColor = vec4(c * (a * a * a * 1.1 + smoothstep(.78, 1., a) * 2.2 + spike), a); }",
  });
  const stars = (n: number, seed: number, place: (r: () => number) => [number, number, number], min: number, max: number) => {
    const r = rng(seed), pos: number[] = [], size: number[] = [], tint: number[] = [], sd: number[] = [];
    const tints = [[1, 1, 1], [0.75, 0.86, 1], [0.62, 0.85, 1], [1, 0.95, 0.86]];
    for (let i = 0; i < n; i++) { pos.push(...place(r)); size.push(min + (max - min) * Math.pow(r(), 5)); tint.push(...tints[Math.floor(r() * 4)]); sd.push(r()); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("size", new THREE.Float32BufferAttribute(size, 1));
    g.setAttribute("tint", new THREE.Float32BufferAttribute(tint, 3)); g.setAttribute("seed", new THREE.Float32BufferAttribute(sd, 1));
    const p = new THREE.Points(g, starMat); p.frustumCulled = false;
    return p;
  };
  far.add(stars(small ? 1500 : 2600, 7, (r) => { const u = r() * 2 - 1, a = r() * 6.2832, k = Math.sqrt(1 - u * u) * 60; return [Math.cos(a) * k, u * 60, Math.sin(a) * k]; }, 5, 24));
  // nearer stars give a sense of speed as we fly
  scene.add(stars(small ? 260 : 420, 12, (r) => { const a = r() * 6.2832, d = 2.4 + r() * 13; return [Math.cos(a) * d, Math.sin(a) * d, 10 - r() * 96]; }, 2.6, 5.5));

  const feel = mood(0.14, 0.8, "#98a2dc"), paint = palette(feel);
  const play = new THREE.Group(), treat = new THREE.Group(), reward = new THREE.Group();
  play.add(controller(paint, feel));
  treat.add(iceCream(paint));
  grow(play, ["knit", "felt"], 0.05, small ? 4 : 5); grow(treat, ["curl", "chalk"], 0.055, small ? 4 : 5);
  const r3 = rng(3), m3 = new THREE.Matrix4(), q3 = new THREE.Quaternion();
  const colors = ["#ffffff", "#5fd8ff", "#2f7bff", "#ffd257", "#a9cfff", "#1746c4"].map((c) => new THREE.Color(c));
  const sprinkles = new THREE.InstancedMesh(new THREE.CapsuleGeometry(0.024, 0.1, 3, 8), finish(new THREE.MeshStandardMaterial({ roughness: 0.86 }), "spray", feel), 320);
  for (let i = 0; i < 320; i++) { const a = r3() * 6.2832, d = 1.35 + Math.pow(r3(), 0.8) * 0.75, k = 0.6 + r3() * 0.7; q3.setFromEuler(new THREE.Euler(r3() * 6, r3() * 6, r3() * 6)); sprinkles.setMatrixAt(i, m3.compose(new THREE.Vector3(Math.cos(a) * d, (r3() - 0.5) * 0.12, Math.sin(a) * d), q3, new THREE.Vector3(k, k, k))); sprinkles.setColorAt(i, colors[i % 6]); }
  sprinkles.castShadow = sprinkles.receiveShadow = true;
  const sprinkleTilt = new THREE.Group(); sprinkleTilt.rotation.set(0.34, 0, 0.2); sprinkleTilt.add(sprinkles); treat.add(sprinkleTilt);

  const present = gift(paint, feel), lid = new THREE.Group(), PRIZES = 34;
  lid.add(present.lid);
  reward.add(present.box, lid);
  present.box.position.y = lid.position.y = 0;
  const prizes = new THREE.InstancedMesh(starGeometry(), finish(new THREE.MeshStandardMaterial({ roughness: 0.86 }), "felt", feel, 0.5), PRIZES);
  for (let i = 0; i < PRIZES; i++) prizes.setColorAt(i, colors[[3, 0, 3, 1, 3, 2][i % 6]]);
  prizes.frustumCulled = false; prizes.castShadow = prizes.receiveShadow = true;
  reward.add(prizes);

  scene.add(play, treat, reward);
  const group = { play, treat, reward };
  let size = 1;
  const smoothstep = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

  // drawn only where a lens is, until the lens fills the screen
  scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) { m.stencilWrite = true; m.stencilRef = LENS_STENCIL; m.stencilFunc = THREE.AlwaysStencilFunc; } });

  const m4 = new THREE.Matrix4(), q4 = new THREE.Quaternion(), e4 = new THREE.Euler(), v4 = new THREE.Vector3(), s4 = new THREE.Vector3();
  return {
    scene,
    /** a little darker behind the globe map and visit details */
    dim(v: number) { deep.uniforms.uDim.value = v; },
    /** masked: draw only inside the lenses */
    mask(on: boolean) { scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) m.stencilFunc = on ? THREE.EqualStencilFunc : THREE.AlwaysStencilFunc; }); },
    sharpness(pixelRatio: number) { starMat.uniforms.uPx.value = pixelRatio; },
    layout(portrait: boolean) {
      feel.coarse.value = portrait ? 1.25 : 1; // phones draw everything smaller: keep the patterns readable
      const x = portrait ? 0 : 2, y = portrait ? 0.95 : 0;
      size = portrait ? 0.8 : 0.96;
      play.position.set(x, y + 0.1, STOPS.play); treat.position.set(-x, y, STOPS.treat); reward.position.set(portrait ? x : 1.75, portrait ? y - 0.1 : -0.62, STOPS.reward); // room above for the lid
    },
    tick(t: number, cam: THREE.Camera, open: number) {
      // objects grow out of the distance only as we near them, so they never sit behind another chapter's text
      for (const g of Object.values(group)) { const k = smoothstep(16.5, 9.5, cam.position.z - g.position.z); g.visible = k > 0.001; g.scale.setScalar(size * k); }
      let near: THREE.Group = play;
      for (const g of Object.values(group)) if (g.visible) near = g;
      // the sun's shadow only ever has to cover the item in front of us
      key.target.position.copy(near.position); key.position.copy(near.position).addScaledVector(SUN, 9);
      far.position.copy(cam.position);
      starMat.uniforms.uT.value = t;
      play.rotation.set(0.28 + Math.sin(t * 0.7) * 0.08, -0.42 + Math.sin(t * 0.5) * 0.28, 0.12 + Math.sin(t * 0.6) * 0.06);
      treat.rotation.set(0.12, t * 0.35, -0.14); sprinkles.rotation.y = t * 0.25;
      reward.rotation.set(0.46, -0.6 + Math.sin(t * 0.45) * 0.2, 0.02);
      lid.position.set(open * 0.74, present.lidY + open * 0.82, -open * 0.75); lid.rotation.set(-open * 0.55, open * 0.25, -open * 0.6);
      for (let i = 0; i < PRIZES; i++) {
        // each star starts on the box floor, rises inside the walls, and only spreads once it's clear of the rim
        const a = i * 2.399, go = smoothstep(0, 1, open * 1.5 - (i % 9) * 0.06), top = present.rim + 0.15 + ((i * 5) % 11) * 0.135, bed = -present.rim + 0.25 + (i % 4) * 0.16;
        const y = bed + (top - bed) * go + Math.sin(t * 0.8 + i) * 0.05 * go, free = smoothstep(present.rim - 0.05, present.rim + 0.85, y), d = (0.1 + (i % 5) * 0.09) * (1 + free * 2.1);
        prizes.setMatrixAt(i, m4.compose(v4.set(Math.cos(a) * d, y, Math.sin(a) * d), q4.setFromEuler(e4.set(t * 0.4 + i, t * 0.6 + i, i)), s4.setScalar(open < 0.01 ? 0.0001 : 0.62 + (i % 3) * 0.22)));
      }
      prizes.instanceMatrix.needsUpdate = true;
    },
  };
}
