import * as THREE from "three";
import { mergeGeometries, mergeVertices } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/** Small seeded random so the scene looks the same on every visit. */
export function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const lattice = (x: number, y: number, z: number) => { const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return n - Math.floor(n); };
/** Smooth 3D value noise, 0..1. */
export function noise3(x: number, y: number, z: number) {
  const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), f = (v: number) => v * v * (3 - 2 * v), u = f(x - X), v = f(y - Y), w = f(z - Z);
  const mix = (a: number, b: number, t: number) => a + (b - a) * t;
  const face = (k: number) => mix(mix(lattice(X, Y, k), lattice(X + 1, Y, k), u), mix(lattice(X, Y + 1, k), lattice(X + 1, Y + 1, k), u), v);
  return mix(face(Z), face(Z + 1), w);
}

/** Pushes each vertex along its direction from the origin: fn gets the unit direction and returns the new radius. */
export function sculpt(geo: THREE.BufferGeometry, fn: (d: THREE.Vector3) => number) {
  const p = geo.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).normalize(); const r = fn(v); p.setXYZ(i, v.x * r, v.y * r, v.z * r); }
  geo.computeVertexNormals();
  return geo;
}

/** Joins an extruded shape's separate faces into one smooth skin. */
export function soften(geo: THREE.BufferGeometry) {
  geo.deleteAttribute("uv"); geo.deleteAttribute("normal");
  const g = mergeVertices(geo, 1e-4);
  g.computeVertexNormals();
  return g;
}

type Place = { p?: [number, number, number]; r?: [number, number, number]; s?: number | [number, number, number] };

const IDENTITY = new THREE.Vector3(1, 1, 1);
const matrix = ({ p = [0, 0, 0], r = [0, 0, 0], s = 1 }: Place) => new THREE.Matrix4().compose(
  new THREE.Vector3(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)),
  typeof s === "number" ? IDENTITY.clone().multiplyScalar(s) : new THREE.Vector3(...s),
);

/** Collects parts and merges them per finish, so a detailed model costs a handful of draw calls. */
export class Batch {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private stack: THREE.Matrix4[] = [new THREE.Matrix4()];

  /** Everything added inside fn is placed relative to this transform. */
  at(place: Place, fn: () => void) {
    this.stack.push(this.stack[this.stack.length - 1].clone().multiply(matrix(place)));
    fn();
    this.stack.pop();
  }
  add(geo: THREE.BufferGeometry, mat: THREE.Material, place: Place = {}) {
    const g = geo.clone();
    if (!g.index) g.setIndex(Array.from({ length: g.attributes.position.count }, (_, i) => i)); // all parts indexed: shared corners are only worked out once
    for (const name of Object.keys(g.attributes)) if (!["position", "normal", "color"].includes(name)) g.deleteAttribute(name);
    // parts that differ only in colour share one material and carry their colour with them
    const shared = mat.userData.shared as THREE.Material | undefined;
    if (shared) {
      const { r, g: green, b } = (mat as THREE.MeshStandardMaterial).color, col = new Float32Array(g.attributes.position.count * 3);
      for (let i = 0; i < col.length; i += 3) { col[i] = r; col[i + 1] = green; col[i + 2] = b; }
      g.setAttribute("color", new THREE.BufferAttribute(col, 3)); mat = shared;
    }
    g.applyMatrix4(this.stack[this.stack.length - 1].clone().multiply(matrix(place)));
    const list = this.parts.get(mat);
    if (list) list.push(g); else this.parts.set(mat, [g]);
  }
  build({ cast = true, receive = true } = {}) {
    const group = new THREE.Group();
    for (const [mat, geos] of this.parts) {
      const mesh = new THREE.Mesh(mergeGeometries(geos), mat);
      mesh.castShadow = cast; mesh.receiveShadow = receive;
      group.add(mesh);
      geos.forEach((g) => g.dispose());
    }
    return group;
  }
}

/** A disc with rounded edges, sitting on y = 0. */
export function puck(r: number, h: number, bevel = Math.min(h / 2, 0.08), seg = 44) {
  const pts = [new THREE.Vector2(0, 0)];
  for (let i = 0; i <= 3; i++) { const a = -Math.PI / 2 + (i / 3) * (Math.PI / 2); pts.push(new THREE.Vector2(r - bevel + Math.cos(a) * bevel, bevel + Math.sin(a) * bevel)); }
  for (let i = 0; i <= 3; i++) { const a = (i / 3) * (Math.PI / 2); pts.push(new THREE.Vector2(r - bevel + Math.cos(a) * bevel, h - bevel + Math.sin(a) * bevel)); }
  pts.push(new THREE.Vector2(0, h));
  return new THREE.LatheGeometry(pts, seg);
}

/** Striped, scalloped canopy (awnings and tent roofs), coloured per vertex. */
export function canopy(rTop: number, rBottom: number, h: number, colors: string[], stripes: number, { curve = 1.5, scallop = 0.07 } = {}) {
  const per = 6, rows = 8, pos: number[] = [], col: number[] = [];
  const c = colors.map((x) => new THREE.Color(x));
  const point = (i: number, j: number) => {
    const a = (i / (stripes * per)) * Math.PI * 2, t = j / rows;
    const r = rTop + (rBottom - rTop) * Math.pow(t, curve);
    const drop = j === rows ? scallop * Math.abs(Math.sin((i / per) * Math.PI)) : 0;
    return [Math.sin(a) * r, h * (1 - t) - drop, Math.cos(a) * r];
  };
  for (let i = 0; i < stripes * per; i++) {
    const k = c[Math.floor(i / per) % c.length];
    for (let j = 0; j < rows; j++) {
      const a = point(i, j), b = point(i, j + 1), d = point(i + 1, j), e = point(i + 1, j + 1);
      pos.push(...a, ...b, ...d, ...d, ...b, ...e);
      for (let v = 0; v < 6; v++) col.push(k.r, k.g, k.b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

/** Frees every geometry, material and texture under a scene. */
export function disposeTree(root: THREE.Object3D) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose();
    const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
    for (const mat of mats) { (mat as THREE.MeshStandardMaterial).map?.dispose(); mat.dispose(); }
  });
}
