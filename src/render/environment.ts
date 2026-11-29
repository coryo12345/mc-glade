import * as THREE from 'three';
import { valueNoise2 } from '../core/rng';

export type Weather = 'clear' | 'cloudy' | 'rain' | 'snow' | 'fog';

type RGB = [number, number, number];
const hex = (c: number): RGB => [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
const mix = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const setSRGB = (c: THREE.Color, v: RGB) => c.setRGB(v[0], v[1], v[2], THREE.SRGBColorSpace);
const css = (c: RGB) => `rgb(${c.map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255)).join(',')})`;
const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Sky gradients (top, middle, horizon) keyed by sun elevation (sine). */
const SKY: [number, RGB[]][] = [
  [-0.3, [hex(0x060b1f), hex(0x111c40), hex(0x232e55)]],
  [-0.06, [hex(0x22325c), hex(0x6c5a8a), hex(0xe08a63)]],
  [0.1, [hex(0x5a8cc8), hex(0xe2b08d), hex(0xf7cd98)]],
  [0.35, [hex(0x8fbfe6), hex(0xcfe2ee), hex(0xf3eee2)]],
];

function skyAt(e: number): RGB[] {
  if (e <= SKY[0][0]) return SKY[0][1];
  for (let i = 0; i + 1 < SKY.length; i++) {
    const [e0, a] = SKY[i];
    const [e1, b] = SKY[i + 1];
    if (e <= e1) return a.map((c, j) => mix(c, b[j], smooth(e0, e1, e)));
  }
  return SKY[SKY.length - 1][1];
}

interface WeatherParams {
  sun: number;
  hemi: number;
  grey: number;
  greyColor: RGB;
  fogNear: number;
  fogFar: number;
  cover: number;
  rain: number;
  snow: number;
  cloudShade: number;
}

const WEATHER: Record<Weather, WeatherParams> = {
  clear: { sun: 1, hemi: 1, grey: 0, greyColor: hex(0xc0c6cc), fogNear: 180, fogFar: 700, cover: 0.64, rain: 0, snow: 0, cloudShade: 1 },
  cloudy: { sun: 0.45, hemi: 0.95, grey: 0.5, greyColor: hex(0xb9c0c8), fogNear: 120, fogFar: 560, cover: 0.44, rain: 0, snow: 0, cloudShade: 0.9 },
  rain: { sun: 0.2, hemi: 0.78, grey: 0.75, greyColor: hex(0x7d8692), fogNear: 40, fogFar: 300, cover: 0.3, rain: 1, snow: 0, cloudShade: 0.62 },
  snow: { sun: 0.4, hemi: 0.95, grey: 0.55, greyColor: hex(0xd8dde3), fogNear: 50, fogFar: 340, cover: 0.38, rain: 0, snow: 1, cloudShade: 0.92 },
  fog: { sun: 0.5, hemi: 0.92, grey: 0.6, greyColor: hex(0xd3d4cf), fogNear: 10, fogFar: 120, cover: 0.5, rain: 0, snow: 0, cloudShade: 0.95 },
};

const CLOUD_CELL = 12;
const CLOUD_N = 56;
const CLOUD_Y = 84;
const RAIN_N = 3000;
const SNOW_N = 6000;
const PRECIP_R = 46;
const PRECIP_H = 44;

function squareTexture(draw: (ctx: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Time of day and weather: sky gradient, sun/moon light and sprites, stars, Minecraft-style
 * drifting clouds, rain and snow.
 */
export class Environment {
  time = 10.5;
  weather: Weather = 'clear';
  clouds = true;
  dayCycle = false;
  /** 0 = full day, 1 = full night (for glows, stars, fireflies). */
  night = 0;
  /** 0–1 brightness of daylight. */
  day = 1;
  /** 0–1: how much snow has settled on upward faces (builds up slowly while snowing). */
  snowCover = 0;
  /** 0–1: wet look while raining. */
  wetness = 0;
  /** Unit vector toward the light casting shadows (sun, or moon at night). */
  readonly lightDir = new THREE.Vector3(0.55, 1, 0.35).normalize();

  private cur: WeatherParams = { ...WEATHER.clear };
  private skyCanvas = document.createElement('canvas');
  private skyTex: THREE.CanvasTexture;
  private skyKey = '';
  private stars: THREE.Points;
  private sunSprite: THREE.Sprite;
  private moonSprite: THREE.Sprite;
  private cloudMesh: THREE.InstancedMesh;
  private cloudMat: THREE.MeshLambertMaterial;
  private cloudBase = NaN;
  private cloudCover = -1;
  private rain: THREE.LineSegments;
  private rainPos = new Float32Array(RAIN_N * 6);
  private rainSeed: Float32Array;
  private snow: THREE.Points;
  private snowPos = new Float32Array(SNOW_N * 3);
  private elapsed = 0;

  constructor(
    private scene: THREE.Scene,
    private sun: THREE.DirectionalLight,
    private hemi: THREE.HemisphereLight,
  ) {
    this.skyCanvas.width = 2;
    this.skyCanvas.height = 256;
    this.skyTex = new THREE.CanvasTexture(this.skyCanvas);
    this.skyTex.colorSpace = THREE.SRGBColorSpace;
    scene.background = this.skyTex;
    scene.fog = new THREE.Fog(0xf3eee2, 180, 700);

    // Stars on the upper hemisphere.
    const sp: number[] = [];
    for (let i = 0; i < 1400; i++) {
      const u = Math.random() * 2 - 1;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(1 - u * u);
      const y = Math.abs(u) * 0.95 + 0.02;
      sp.push(Math.cos(a) * r, y, Math.sin(a) * r);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(sp, 3));
    this.stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false, transparent: true, opacity: 0, fog: false, depthWrite: false }));
    this.stars.renderOrder = -2;
    this.stars.frustumCulled = false;
    this.stars.scale.setScalar(1500);

    // Square, blocky sun and moon.
    const sunTex = squareTexture((x) => {
      const g = x.createRadialGradient(64, 64, 10, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,240,190,0.9)');
      g.addColorStop(1, 'rgba(255,220,150,0)');
      x.fillStyle = g;
      x.fillRect(0, 0, 128, 128);
      x.fillStyle = '#fff7d6';
      x.fillRect(40, 40, 48, 48);
    });
    const moonTex = squareTexture((x) => {
      const g = x.createRadialGradient(64, 64, 10, 64, 64, 64);
      g.addColorStop(0, 'rgba(200,215,255,0.45)');
      g.addColorStop(1, 'rgba(200,215,255,0)');
      x.fillStyle = g;
      x.fillRect(0, 0, 128, 128);
      x.fillStyle = '#e9eef8';
      x.fillRect(46, 46, 36, 36);
      x.fillStyle = '#c4ccdc';
      x.fillRect(52, 54, 8, 8);
      x.fillRect(66, 66, 10, 8);
      x.fillRect(64, 50, 6, 6);
    });
    const spriteMat = (map: THREE.Texture) => new THREE.SpriteMaterial({ map, transparent: true, fog: false, depthWrite: false });
    this.sunSprite = new THREE.Sprite(spriteMat(sunTex));
    this.sunSprite.scale.setScalar(190);
    this.moonSprite = new THREE.Sprite(spriteMat(moonTex));
    this.moonSprite.scale.setScalar(150);
    this.sunSprite.renderOrder = this.moonSprite.renderOrder = -1;

    // Clouds: one flat box per noise cell, drifting along +x.
    this.cloudMat = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.25 });
    this.cloudMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(CLOUD_CELL, 4, CLOUD_CELL), this.cloudMat, CLOUD_N * CLOUD_N);
    this.cloudMesh.frustumCulled = false;
    this.cloudMesh.count = 0;

    // Rain streaks.
    this.rainSeed = new Float32Array(Math.max(RAIN_N, SNOW_N) * 3);
    for (let i = 0; i < Math.max(RAIN_N, SNOW_N); i++) this.rainSeed.set([Math.random() * 2 - 1, Math.random(), Math.random() * 2 - 1], i * 3);
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.BufferAttribute(this.rainPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.rain = new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: 0xb4c6d8, transparent: true, opacity: 0.45, depthWrite: false }));
    this.rain.frustumCulled = false;

    // Snowflakes.
    const flake = squareTexture((x) => {
      const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = g;
      x.fillRect(0, 0, 128, 128);
    });
    const sg2 = new THREE.BufferGeometry();
    sg2.setAttribute('position', new THREE.BufferAttribute(this.snowPos, 3).setUsage(THREE.DynamicDrawUsage));
    this.snow = new THREE.Points(sg2, new THREE.PointsMaterial({ map: flake, size: 0.55, transparent: true, depthWrite: false, color: 0xffffff }));
    this.snow.frustumCulled = false;

    scene.add(this.stars, this.sunSprite, this.moonSprite, this.cloudMesh, this.rain, this.snow);
  }

  update(dt: number, camera: THREE.Camera, focus: THREE.Vector3): void {
    this.elapsed += dt;
    if (this.dayCycle) this.time = (this.time + dt * (24 / 300)) % 24; // a day every 5 minutes

    // Ease weather changes.
    const target = WEATHER[this.weather];
    const k = Math.min(1, dt * 1.6);
    for (const key of Object.keys(target) as (keyof WeatherParams)[]) {
      if (key === 'greyColor') this.cur.greyColor = mix(this.cur.greyColor, target.greyColor, k);
      else this.cur[key] += (target[key] - this.cur[key]) * k;
    }
    const w = this.cur;
    this.snowCover += ((this.weather === 'snow' ? 1 : 0) - this.snowCover) * Math.min(1, dt * 0.3);
    this.wetness += ((this.weather === 'rain' ? 1 : 0) - this.wetness) * Math.min(1, dt * 0.8);

    // Sun path: rises in the east (+x) at 6:00, peaks at noon, sets in the west at 18:00.
    const a = ((this.time - 6) / 12) * Math.PI;
    const sunDir = new THREE.Vector3(Math.cos(a) * 0.9, Math.sin(a), 0.38).normalize();
    const elev = Math.sin(a);
    this.day = smooth(-0.1, 0.22, elev);
    this.night = 1 - smooth(-0.22, 0.04, elev);
    const golden = elev > -0.12 ? Math.max(0, 1 - Math.abs(elev - 0.08) / 0.26) : 0;

    if (elev > -0.06) {
      this.lightDir.copy(sunDir);
      setSRGB(this.sun.color, mix(hex(0xfff2dc), hex(0xff9550), golden));
      this.sun.intensity = 2.7 * this.day * w.sun;
    } else {
      this.lightDir.copy(sunDir).negate();
      this.sun.color.setHex(0x9fb4ff);
      this.sun.intensity = 0.6 * smooth(-0.06, -0.3, elev) * (0.4 + 0.6 * w.sun);
    }
    this.sun.castShadow = this.sun.intensity > 0.05;
    this.hemi.intensity = (0.55 + 1.05 * this.day) * w.hemi;
    setSRGB(this.hemi.color, mix(hex(0x30406e), hex(0xdcecff), this.day));
    setSRGB(this.hemi.groundColor, mix(hex(0x1c1c28), hex(0x8f7f5f), this.day));

    // Sky + fog.
    const sky = skyAt(elev).map((c) => mix(c, w.greyColor.map((v) => v * (0.18 + 0.82 * this.day)) as RGB, w.grey));
    const skyKey = sky.map(css).join();
    if (skyKey !== this.skyKey) {
      this.skyKey = skyKey;
      const ctx = this.skyCanvas.getContext('2d')!;
      const grad = ctx.createLinearGradient(0, 0, 0, 256);
      grad.addColorStop(0, css(sky[0]));
      grad.addColorStop(0.55, css(sky[1]));
      grad.addColorStop(1, css(sky[2]));
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 2, 256);
      this.skyTex.needsUpdate = true;
      const fog = this.scene.fog as THREE.Fog;
      setSRGB(fog.color, sky[2]);
    }
    const fog = this.scene.fog as THREE.Fog;
    fog.near = w.fogNear;
    fog.far = w.fogFar;

    // Celestial bodies follow the camera so they sit "at infinity".
    const cam = camera.position;
    const clear = 1 - w.grey;
    this.stars.position.copy(cam);
    this.stars.rotation.set(0, 0, (this.time / 24) * Math.PI * 2);
    (this.stars.material as THREE.PointsMaterial).opacity = this.night * (0.15 + 0.85 * clear);
    this.stars.visible = this.night > 0.01;
    this.sunSprite.position.copy(cam).addScaledVector(sunDir, 1400);
    (this.sunSprite.material as THREE.SpriteMaterial).opacity = smooth(-0.08, 0.02, elev) * (0.15 + 0.85 * clear);
    this.moonSprite.position.copy(cam).addScaledVector(sunDir, -1400);
    (this.moonSprite.material as THREE.SpriteMaterial).opacity = smooth(0.08, -0.05, elev) * (0.2 + 0.8 * clear);

    this.updateClouds(w);
    this.updateRain(focus, w.rain);
    this.updateSnow(focus, w.snow);
  }

  private updateClouds(w: WeatherParams): void {
    this.cloudMesh.visible = this.clouds;
    if (!this.clouds) return;
    const shade = w.cloudShade * (0.25 + 0.75 * this.day);
    setSRGB(this.cloudMat.color, [shade, shade, shade * 1.02]);
    setSRGB(this.cloudMat.emissive, [shade, shade, shade * 1.03]);
    this.cloudMat.emissiveIntensity = 0.12 + 0.2 * this.day;
    const travel = this.elapsed * 1.4;
    const base = Math.floor(travel / CLOUD_CELL);
    const cover = Math.round(w.cover * 50) / 50;
    if (base !== this.cloudBase || cover !== this.cloudCover) {
      this.cloudBase = base;
      this.cloudCover = cover;
      const m = new THREE.Matrix4();
      let n = 0;
      const half = (CLOUD_N * CLOUD_CELL) / 2;
      for (let i = 0; i < CLOUD_N; i++) {
        for (let j = 0; j < CLOUD_N; j++) {
          const ni = i - base;
          const v = 0.7 * valueNoise2(ni, j, 3.3, 1234) + 0.3 * valueNoise2(ni, j, 1.4, 99);
          if (v < cover) continue;
          m.makeTranslation(i * CLOUD_CELL - half, CLOUD_Y, j * CLOUD_CELL - half);
          this.cloudMesh.setMatrixAt(n++, m);
        }
      }
      this.cloudMesh.count = n;
      this.cloudMesh.instanceMatrix.needsUpdate = true;
    }
    this.cloudMesh.position.x = travel - base * CLOUD_CELL;
  }

  private updateRain(focus: THREE.Vector3, amount: number): void {
    const n = Math.round(RAIN_N * Math.max(0, (amount - 0.08) / 0.92));
    this.rain.visible = n > 0;
    if (!n) return;
    const speed = 30;
    const len = 1.3;
    const windX = 3;
    const t = this.elapsed;
    for (let i = 0; i < n; i++) {
      const sx = this.rainSeed[i * 3];
      const sp = this.rainSeed[i * 3 + 1];
      const sz = this.rainSeed[i * 3 + 2];
      const fall = ((t * speed) / PRECIP_H + sp) % 1;
      const y = focus.y + PRECIP_H * 0.7 - fall * PRECIP_H;
      const x = focus.x + sx * PRECIP_R + fall * windX;
      const z = focus.z + sz * PRECIP_R;
      this.rainPos.set([x, y, z, x - (windX / speed) * len, y + len, z], i * 6);
    }
    const g = this.rain.geometry;
    g.setDrawRange(0, n * 2);
    g.getAttribute('position').needsUpdate = true;
    (this.rain.material as THREE.LineBasicMaterial).opacity = 0.3 + 0.35 * this.day;
  }

  private updateSnow(focus: THREE.Vector3, amount: number): void {
    const n = Math.round(SNOW_N * Math.max(0, (amount - 0.08) / 0.92));
    this.snow.visible = n > 0;
    if (!n) return;
    const t = this.elapsed;
    for (let i = 0; i < n; i++) {
      const sx = this.rainSeed[i * 3];
      const sp = this.rainSeed[i * 3 + 1];
      const sz = this.rainSeed[i * 3 + 2];
      const fall = ((t * 2.2) / PRECIP_H + sp) % 1;
      const drift = Math.sin(t * 0.8 + i) * 0.8;
      this.snowPos[i * 3] = focus.x + sx * PRECIP_R + drift;
      this.snowPos[i * 3 + 1] = focus.y + PRECIP_H * 0.7 - fall * PRECIP_H;
      this.snowPos[i * 3 + 2] = focus.z + sz * PRECIP_R + Math.cos(t * 0.6 + i * 1.3) * 0.8;
    }
    const g = this.snow.geometry;
    g.setDrawRange(0, n);
    g.getAttribute('position').needsUpdate = true;
  }
}
