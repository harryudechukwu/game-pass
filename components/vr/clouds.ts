import * as THREE from "three";
import { uSheets } from "./texture";

// public/img/vr-clouds.webp holds four clouds in a 2×2 grid, drawn ahead of time by
// scripts/bake-clouds.html: 0 a tall bank sloping right, 1 one rising to the right, 2 a long low
// bank, 3 a small drifting one. All are lit from the upper left, so none may be mirrored.
export type CloudSpot = { shape: 0 | 1 | 2 | 3; x: number; y: number; z: number; w: number; speed: number };

export function createClouds(map: THREE.Texture, spots: CloudSpot[]) {
  const group = new THREE.Group();
  const mat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, premultipliedAlpha: true, uniforms: { map: { value: map }, uSheets },
    vertexShader: "varying vec2 vUv, vP; void main(){ vUv = uv; vP = (modelMatrix * vec4(position, 1.)).xy; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }",
    // airbrushed like everything else: the edges and the blue undersides break up into fine specks
    fragmentShader: `varying vec2 vUv, vP; uniform sampler2D map; uniform highp sampler2DArray uSheets; void main(){
      vec4 c = texture2D(map, vUv); float g = texture(uSheets, vec3(vP * .1, 0.)).a, e = .19 + g * .66;
      float a = mix(c.a, smoothstep(e - .16, e + .16, c.a), .7); vec3 rgb = c.rgb / max(c.a, .001);
      float shade = 1. - smoothstep(.55, .98, rgb.r);
      rgb = mix(rgb * vec3(.86, .93, 1.), mix(rgb, vec3(1.), .2), smoothstep(-.14, .14, g - shade));
      gl_FragColor = vec4(rgb * a, a);
    }`,
  });
  const cells = [0, 1, 2, 3].map((i) => {
    const g = new THREE.PlaneGeometry(1, 0.5), uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, (uv.getX(k) + (i % 2)) / 2, (uv.getY(k) + (i < 2 ? 1 : 0)) / 2);
    return g;
  });
  const items = spots.map((s) => {
    const m = new THREE.Mesh(cells[s.shape], mat);
    m.position.set(s.x, s.y, s.z); m.scale.setScalar(s.w);
    group.add(m);
    return { m, s };
  });
  let spread = 1;
  return {
    group,
    /** Phones see a narrow slice of the sky, so the banks move in and shrink a little. */
    layout(portrait: boolean) { spread = portrait ? 0.62 : 1; for (const { m, s } of items) m.scale.setScalar(s.w * (portrait ? 0.72 : 1)); },
    tick(t: number) { for (const { m, s } of items) m.position.x = s.x * spread + Math.sin(t * 0.03 * s.speed + s.z) * 0.9 * s.speed; },
  };
}
