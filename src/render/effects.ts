import * as THREE from 'three';
import type { Fx } from '../gen/context';

/**
 * Soft round point sprites with per-point colour, size (in world units) and alpha. Used for
 * light glows, chimney smoke and fireflies.
 */
export class SoftPoints {
  readonly points: THREE.Points;
  readonly material: THREE.ShaderMaterial;
  private geo = new THREE.BufferGeometry();
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;

  constructor(
    readonly capacity: number,
    opts: { additive?: boolean; softness?: number },
  ) {
    this.pos = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    const attr = (a: Float32Array, n: number) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', attr(this.pos, 3));
    this.geo.setAttribute('color', attr(this.col, 3));
    this.geo.setAttribute('size', attr(this.size, 1));
    this.geo.setAttribute('alpha', attr(this.alpha, 1));
    this.geo.setDrawRange(0, 0);
    this.material = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 500 }, uSoft: { value: opts.softness ?? 2 } },
      vertexShader: /* glsl */ `
        attribute float size;
        attribute float alpha;
        attribute vec3 color;
        uniform float uScale;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vColor = color;
          vAlpha = alpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = size * uScale / max(0.1, -mv.z);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uSoft;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord * 2.0 - 1.0;
          float d = dot(c, c);
          if (d > 1.0 || vAlpha <= 0.0) discard;
          gl_FragColor = vec4(vColor, pow(1.0 - d, uSoft) * vAlpha);
        }`,
      transparent: true,
      depthWrite: false,
      blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.material);
    this.points.frustumCulled = false;
  }

  set(i: number, x: number, y: number, z: number, r: number, g: number, b: number, size: number, alpha: number): void {
    this.pos[i * 3] = x;
    this.pos[i * 3 + 1] = y;
    this.pos[i * 3 + 2] = z;
    this.col[i * 3] = r;
    this.col[i * 3 + 1] = g;
    this.col[i * 3 + 2] = b;
    this.size[i] = size;
    this.alpha[i] = alpha;
  }

  setAlpha(i: number, a: number): void {
    this.alpha[i] = a;
  }

  commit(count: number, onlyAlpha = false): void {
    this.geo.setDrawRange(0, Math.min(count, this.capacity));
    for (const name of onlyAlpha ? ['alpha'] : ['position', 'color', 'size', 'alpha']) this.geo.getAttribute(name).needsUpdate = true;
  }
}

export interface Emitter {
  x: number;
  y: number;
  z: number;
  level: number;
  color: number;
}

const MAX_GLOWS = 4096;
const SMOKE_PER = 16;
const SMOKE_LIFE = 7;
const POINT_LIGHTS = 8;

const rgb = (c: number): [number, number, number] => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
const frac = (v: number) => v - Math.floor(v);
const hashf = (i: number, k: number) => frac(Math.sin(i * 127.1 + k * 311.7) * 43758.5453);

/** Night glow around light blocks, nearby point lights, chimney smoke and fireflies. */
export class Effects {
  private glows = new SoftPoints(MAX_GLOWS, { additive: true, softness: 2.2 });
  private smoke = new SoftPoints(1024, { softness: 1.4 });
  private flies = new SoftPoints(1024, { additive: true, softness: 3 });
  private windows = new SoftPoints(4096, { additive: true, softness: 1.3 });
  private windowCount = 0;
  private lights: THREE.PointLight[] = [];
  private emitters: Emitter[] = [];
  private smokeSrc: Extract<Fx, { kind: 'smoke' }>[] = [];
  private flySrc: Extract<Fx, { kind: 'fireflies' }>[] = [];
  private lastNight = -1;
  private lightTimer = 0;

  constructor(scene: THREE.Scene) {
    this.glows.points.renderOrder = 5;
    this.smoke.points.renderOrder = 6;
    this.flies.points.renderOrder = 7;
    this.windows.points.renderOrder = 5;
    scene.add(this.glows.points, this.smoke.points, this.flies.points, this.windows.points);
    for (let i = 0; i < POINT_LIGHTS; i++) {
      const l = new THREE.PointLight(0xffb661, 0, 13, 1.7);
      this.lights.push(l);
      scene.add(l);
    }
  }

  setEmitters(list: Emitter[]): void {
    this.emitters = list;
    const n = Math.min(list.length, MAX_GLOWS);
    for (let i = 0; i < n; i++) {
      const e = list[i];
      const [r, g, b] = rgb(e.color);
      this.glows.set(i, e.x + 0.5, e.y + 0.5, e.z + 0.5, r, g, b, 1 + e.level * 0.17, 0);
    }
    this.glows.commit(n);
    this.lastNight = -1;
    this.lightTimer = 0;
  }

  setFx(fx: Fx[]): void {
    this.smokeSrc = fx.filter((f): f is Extract<Fx, { kind: 'smoke' }> => f.kind === 'smoke');
    this.flySrc = fx.filter((f): f is Extract<Fx, { kind: 'fireflies' }> => f.kind === 'fireflies');
    const wins = fx.filter((f) => f.kind === 'window');
    this.windowCount = Math.min(wins.length, 4096);
    for (let i = 0; i < this.windowCount; i++) {
      const w = wins[i];
      const warm = 0.85 + hashf(i, 3) * 0.15;
      this.windows.set(i, w.x, w.y, w.z, 1, 0.72 * warm, 0.38 * warm, 2.4, 0);
    }
    this.windows.commit(this.windowCount);
    this.lastNight = -1;
  }

  /** `scale` converts world-unit sizes to pixels at distance 1 (viewport height / (2·tan(fov/2))). */
  update(t: number, dt: number, night: number, day: number, focus: THREE.Vector3, scale: number, wind: number): void {
    for (const sp of [this.glows, this.smoke, this.flies, this.windows]) sp.material.uniforms.uScale.value = scale;

    // Glows fade in at dusk.
    if (Math.abs(night - this.lastNight) > 0.002) {
      this.lastNight = night;
      const n = Math.min(this.emitters.length, MAX_GLOWS);
      for (let i = 0; i < n; i++) this.glows.setAlpha(i, night * (0.35 + this.emitters[i].level / 30));
      this.glows.commit(n, true);
      for (let i = 0; i < this.windowCount; i++) this.windows.setAlpha(i, night);
      this.windows.commit(this.windowCount, true);
    }

    // Point lights follow the emitters nearest the camera focus.
    this.lightTimer -= dt;
    if (this.lightTimer <= 0) {
      this.lightTimer = 0.4;
      const near = this.emitters
        .filter((e) => e.level >= 7)
        .map((e) => ({ e, d: (e.x - focus.x) ** 2 + (e.y - focus.y) ** 2 + (e.z - focus.z) ** 2 }))
        .sort((a, b) => a.d - b.d)
        .slice(0, POINT_LIGHTS);
      this.lights.forEach((l, i) => {
        const hit = near[i];
        l.userData.level = hit ? hit.e.level : 0;
        if (hit) {
          l.position.set(hit.e.x + 0.5, hit.e.y + 0.5, hit.e.z + 0.5);
          l.color.setHex(hit.e.color);
        }
      });
    }
    for (const l of this.lights) l.intensity = night * 9 * ((l.userData.level as number) ?? 0) / 15;

    // Chimney smoke: puffs rise, drift with the wind, grow and fade. Stateless in time.
    let k = 0;
    const shade = 0.35 + 0.6 * day;
    this.smokeSrc.forEach((s, j) => {
      for (let i = 0; i < SMOKE_PER && k < 1024; i++, k++) {
        const age = frac(t / SMOKE_LIFE + i / SMOKE_PER + j * 0.37);
        const a = age * SMOKE_LIFE;
        const wob = Math.sin(a * 1.7 + i) * 0.25;
        const c = shade * (0.82 + hashf(i, j) * 0.1);
        this.smoke.set(k, s.x + a * wind * 0.6 + wob, s.y + a * 1.1, s.z + a * wind * 0.2 + wob * 0.6, c, c, c * 1.02, 0.7 + age * 3.2, 0.42 * Math.sin(Math.PI * Math.min(1, age * 4)) * (1 - age));
      }
    });
    this.smoke.commit(k);

    // Fireflies wander above meadows and ponds after dark.
    k = 0;
    if (night > 0.05) {
      this.flySrc.forEach((f, j) => {
        const count = Math.min(48, Math.round(f.r * 3 + 4));
        for (let i = 0; i < count && k < 1024; i++, k++) {
          const h1 = hashf(i, j);
          const h2 = hashf(i + 17, j);
          const ang = h1 * 6.283 + t * (0.12 + h2 * 0.15);
          const rad = f.r * (0.2 + 0.8 * hashf(i + 5, j)) * (0.85 + 0.15 * Math.sin(t * 0.7 + i));
          const y = f.y + 0.3 + 1.8 * hashf(i + 9, j) + 0.4 * Math.sin(t * 1.3 + i * 2.1);
          const blink = Math.max(0, Math.sin(t * (1.5 + h2) + i * 3.7)) ** 2;
          this.flies.set(k, f.x + Math.cos(ang) * rad, y, f.z + Math.sin(ang) * rad, 0.85, 1, 0.45, 0.45, night * blink);
        }
      });
    }
    this.flies.commit(k);
  }
}
