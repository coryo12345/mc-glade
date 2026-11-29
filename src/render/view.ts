import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { type Bounds, VoxelWorld } from '../core/voxels';
import type { BlockBakery } from '../mc/assets';
import type { Handle, Pt } from '../gen/shapes';
import { meshChunk, type MeshData } from './mesher';

export interface BlockHit {
  x: number;
  y: number;
  z: number;
  normal: [number, number, number];
  /** Exact hit point in world space. */
  point: THREE.Vector3;
  ground: boolean;
  dist: number;
}

// Slightly below y=0 so path blocks at y=-1 (even 15/16-tall dirt paths) show through.
const GROUND_Y = -0.1;
const HORIZON = new THREE.Color(0xf3eee2);

function toGeometry(d: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(d.normals, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(d.uvs, 2));
  g.setAttribute('color', new THREE.BufferAttribute(d.colors, 3));
  g.setIndex(new THREE.BufferAttribute(d.indices, 1));
  g.computeBoundingSphere();
  return g;
}

export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  readonly controls: OrbitControls;
  private chunkGroup = new THREE.Group();
  private chunks = new Map<string, THREE.Mesh[]>();
  private world = new VoxelWorld();
  private bakery: BlockBakery | null = null;
  private solidMat: THREE.MeshLambertMaterial;
  private transMat: THREE.MeshLambertMaterial;
  private atlasTex: THREE.DataTexture | null = null;
  private ground: THREE.Mesh;
  private sun: THREE.DirectionalLight;
  private cursor: THREE.LineSegments;
  private handleGroup = new THREE.Group();
  private handleMeshes = new Map<string, THREE.Mesh>();
  private handleData: { h: Handle; y: number }[] = [];
  private selectionBox: THREE.Box3Helper;
  private guide: THREE.Line;
  private guideDots = new THREE.Group();
  private guideDotGeo = new THREE.SphereGeometry(0.22, 10, 8);
  private guideDotMat = new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false });
  private grid: THREE.GridHelper;
  readonly keys = new Set<string>();
  private lastTime = performance.now();
  private shadowKey = '';
  onFrame: (() => void) | null = null;

  constructor(readonly container: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 2000);
    this.camera.position.set(34, 17, 40);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(4, 2, 3);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.12;
    this.controls.screenSpacePanning = false;
    this.controls.maxPolarAngle = Math.PI * 0.495;
    this.controls.minDistance = 4;
    this.controls.maxDistance = 400;
    this.controls.zoomToCursor = true;
    this.controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.update();

    // Sky gradient and atmosphere.
    const sky = document.createElement('canvas');
    sky.width = 2;
    sky.height = 256;
    const sctx = sky.getContext('2d')!;
    const grad = sctx.createLinearGradient(0, 0, 0, 256);
    grad.addColorStop(0, '#8fbfe6');
    grad.addColorStop(0.55, '#cfe2ee');
    grad.addColorStop(1, '#f3eee2');
    sctx.fillStyle = grad;
    sctx.fillRect(0, 0, 2, 256);
    const skyTex = new THREE.CanvasTexture(sky);
    skyTex.colorSpace = THREE.SRGBColorSpace;
    this.scene.background = skyTex;
    this.scene.fog = new THREE.Fog(HORIZON, 180, 700);

    const hemi = new THREE.HemisphereLight(0xdcecff, 0x8f7f5f, 1.6);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 3;
    this.scene.add(this.sun, this.sun.target);
    this.updateShadow(null);

    this.solidMat = new THREE.MeshLambertMaterial({ vertexColors: true, alphaTest: 0.5 });
    this.transMat = new THREE.MeshLambertMaterial({ vertexColors: true, transparent: true, depthWrite: false });

    this.ground = new THREE.Mesh(new THREE.PlaneGeometry(2048, 2048), new THREE.MeshLambertMaterial({ color: 0x7fae55 }));
    this.ground.rotation.x = -Math.PI / 2;
    this.ground.position.y = GROUND_Y;
    this.ground.receiveShadow = true;
    this.scene.add(this.ground);

    this.grid = new THREE.GridHelper(256, 256, 0x000000, 0x000000);
    (this.grid.material as THREE.Material).opacity = 0.07;
    (this.grid.material as THREE.Material).transparent = true;
    (this.grid.material as THREE.Material).depthWrite = false;
    this.grid.position.y = GROUND_Y + 0.02;
    this.scene.add(this.grid);

    this.scene.add(this.chunkGroup);

    const box = new THREE.EdgesGeometry(new THREE.BoxGeometry(1.01, 1.01, 1.01));
    this.cursor = new THREE.LineSegments(box, new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthTest: false }));
    this.cursor.renderOrder = 10;
    this.cursor.visible = false;
    this.scene.add(this.cursor);

    this.selectionBox = new THREE.Box3Helper(new THREE.Box3(), new THREE.Color(0xffd166));
    this.selectionBox.visible = false;
    this.scene.add(this.selectionBox);

    this.guide = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: 0xffffff, dashSize: 0.6, gapSize: 0.35, depthTest: false, transparent: true }));
    this.guide.renderOrder = 11;
    this.scene.add(this.guide, this.guideDots, this.handleGroup);

    new ResizeObserver(() => this.resize()).observe(container);
    this.resize();
    this.renderer.setAnimationLoop(() => this.tick());
  }

  get canvas(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  private resize() {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  private tick() {
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTime) / 1000);
    this.lastTime = now;
    this.keyboardCamera(dt);
    this.controls.update();
    this.onFrame?.();
    this.renderer.render(this.scene, this.camera);
  }

  private keyboardCamera(dt: number) {
    if (this.keys.size === 0) return;
    const dist = this.camera.position.distanceTo(this.controls.target);
    const speed = Math.max(8, dist * 0.9) * dt;
    const fwd = new THREE.Vector3().subVectors(this.controls.target, this.camera.position).setY(0).normalize();
    const right = new THREE.Vector3().crossVectors(fwd, new THREE.Vector3(0, 1, 0));
    const move = new THREE.Vector3();
    if (this.keys.has('w')) move.add(fwd);
    if (this.keys.has('s')) move.sub(fwd);
    if (this.keys.has('d')) move.add(right);
    if (this.keys.has('a')) move.sub(right);
    if (move.lengthSq() > 0) {
      move.normalize().multiplyScalar(speed);
      this.camera.position.add(move);
      this.controls.target.add(move);
    }
    const rot = (this.keys.has('q') ? 1 : 0) - (this.keys.has('e') ? 1 : 0);
    if (rot) {
      const off = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), rot * dt * 1.6);
      this.camera.position.copy(this.controls.target).add(off);
    }
  }

  // ---- Assets & world ----------------------------------------------------------------------

  setBakery(bakery: BlockBakery) {
    this.bakery = bakery;
    const a = bakery.atlas;
    this.atlasTex?.dispose();
    const tex = new THREE.DataTexture(a.data, a.width, a.height, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    tex.needsUpdate = true;
    this.atlasTex = tex;
    this.solidMat.map = tex;
    this.transMat.map = tex;
    this.solidMat.needsUpdate = true;
    this.transMat.needsUpdate = true;
    this.setGroundTexture(bakery);
    // Remesh everything with the new models.
    for (const key of [...this.chunks.keys()]) this.dropChunk(key);
    const all = new Set<string>();
    this.world.forEach((x, y, z) => all.add(`${Math.floor(x / 16)},${Math.floor(y / 16)},${Math.floor(z / 16)}`));
    for (const k of all) this.remesh(k);
  }

  private setGroundTexture(bakery: BlockBakery) {
    const mat = this.ground.material as THREE.MeshLambertMaterial;
    const img = bakery.atlas.images.get('minecraft:block/grass_block_top');
    mat.map?.dispose();
    if (!img) {
      mat.map = null;
      mat.color.set(0x7fae55);
      mat.needsUpdate = true;
      return;
    }
    // Tint the greyscale grass texture with the plains grass colour.
    const data = new Uint8Array(img.width * img.height * 4);
    const tint = [0x91 / 255, 0xbd / 255, 0x59 / 255];
    for (let i = 0; i < img.width * img.height; i++) {
      data[i * 4] = img.data[i * 4] * tint[0];
      data[i * 4 + 1] = img.data[i * 4 + 1] * tint[1];
      data[i * 4 + 2] = img.data[i * 4 + 2] * tint[2];
      data[i * 4 + 3] = 255;
    }
    const tex = new THREE.DataTexture(data, img.width, img.height, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(2048, 2048);
    tex.offset.set(0, 0);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.generateMipmaps = true;
    tex.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
    tex.needsUpdate = true;
    mat.map = tex;
    mat.color.set(0xffffff);
    mat.needsUpdate = true;
  }

  setWorld(world: VoxelWorld) {
    const dirty = world.dirtyChunks(this.world);
    this.world = world;
    for (const key of dirty) this.remesh(key);
    this.updateShadow(world.bounds());
  }

  getWorld(): VoxelWorld {
    return this.world;
  }

  private dropChunk(key: string) {
    const meshes = this.chunks.get(key);
    if (!meshes) return;
    for (const m of meshes) {
      this.chunkGroup.remove(m);
      m.geometry.dispose();
    }
    this.chunks.delete(key);
  }

  private remesh(key: string) {
    this.dropChunk(key);
    if (!this.bakery) return;
    const [cx, cy, cz] = key.split(',').map(Number);
    const { solid, translucent } = meshChunk(this.world, this.bakery, cx, cy, cz);
    const meshes: THREE.Mesh[] = [];
    if (solid) {
      const m = new THREE.Mesh(toGeometry(solid), this.solidMat);
      m.castShadow = true;
      m.receiveShadow = true;
      meshes.push(m);
    }
    if (translucent) {
      const m = new THREE.Mesh(toGeometry(translucent), this.transMat);
      m.receiveShadow = true;
      m.renderOrder = 1;
      meshes.push(m);
    }
    for (const m of meshes) this.chunkGroup.add(m);
    if (meshes.length) this.chunks.set(key, meshes);
  }

  private updateShadow(b: Bounds | null) {
    const min = b ? b.min : [-16, 0, -16];
    const max = b ? b.max : [16, 16, 16];
    const key = `${min}|${max}`;
    if (key === this.shadowKey) return;
    this.shadowKey = key;
    const center = new THREE.Vector3((min[0] + max[0] + 1) / 2, (min[1] + max[1] + 1) / 2, (min[2] + max[2] + 1) / 2);
    const radius = Math.max(24, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2 + 12);
    const dir = new THREE.Vector3(0.55, 1, 0.35).normalize();
    this.sun.position.copy(center).addScaledVector(dir, radius * 2);
    this.sun.target.position.copy(center);
    const cam = this.sun.shadow.camera;
    cam.left = -radius;
    cam.right = radius;
    cam.top = radius;
    cam.bottom = -radius;
    cam.near = 0.5;
    cam.far = radius * 4;
    cam.updateProjectionMatrix();
  }

  // ---- Picking ------------------------------------------------------------------------------

  private ray(ndcX: number, ndcY: number): THREE.Ray {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2(ndcX, ndcY), this.camera);
    return rc.ray;
  }

  /** Voxel DDA raycast against blocks and the ground plane. */
  raycastBlock(ndcX: number, ndcY: number, maxDist = 800): BlockHit | null {
    const ray = this.ray(ndcX, ndcY);
    const o = ray.origin;
    const d = ray.direction;
    let groundHit: BlockHit | null = null;
    if (d.y < -1e-6) {
      // Use the visible ground height so blocks at y = -1 (paths, plinths) stay pickable.
      const t = (GROUND_Y - o.y) / d.y;
      if (t > 0 && t < maxDist) {
        const p = o.clone().addScaledVector(d, t);
        groundHit = { x: Math.floor(p.x), y: -1, z: Math.floor(p.z), normal: [0, 1, 0], point: p, ground: true, dist: t };
      }
    }
    let x = Math.floor(o.x);
    let y = Math.floor(o.y);
    let z = Math.floor(o.z);
    const step = [Math.sign(d.x), Math.sign(d.y), Math.sign(d.z)];
    const tDelta = [Math.abs(1 / d.x), Math.abs(1 / d.y), Math.abs(1 / d.z)];
    // Axis-parallel rays: never step along that axis (avoids 0 × Infinity = NaN).
    const next = (p: number, s: number, f: number) => (s === 0 ? Infinity : (s > 0 ? Math.floor(p) + 1 - p : p - Math.floor(p)) * f);
    const tMax = [next(o.x, step[0], tDelta[0]), next(o.y, step[1], tDelta[1]), next(o.z, step[2], tDelta[2])];
    let t = 0;
    let normal: [number, number, number] = [0, 1, 0];
    const limit = groundHit ? groundHit.dist : maxDist;
    for (let i = 0; i < 4000 && t <= limit; i++) {
      if (this.world.getId(x, y, z) !== 0) {
        return { x, y, z, normal, point: o.clone().addScaledVector(d, t), ground: false, dist: t };
      }
      if (tMax[0] < tMax[1] && tMax[0] < tMax[2]) {
        x += step[0];
        t = tMax[0];
        tMax[0] += tDelta[0];
        normal = [-step[0], 0, 0];
      } else if (tMax[1] < tMax[2]) {
        y += step[1];
        t = tMax[1];
        tMax[1] += tDelta[1];
        normal = [0, -step[1], 0];
      } else {
        z += step[2];
        t = tMax[2];
        tMax[2] += tDelta[2];
        normal = [0, 0, -step[2]];
      }
    }
    return groundHit;
  }

  /** Intersection with the horizontal plane y = planeY. */
  planePoint(ndcX: number, ndcY: number, planeY: number): THREE.Vector3 | null {
    const ray = this.ray(ndcX, ndcY);
    const p = new THREE.Vector3();
    return ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -planeY), p) ? p : null;
  }

  /** Handle under the cursor (screen-space proximity). */
  pickHandle(clientX: number, clientY: number): string | null {
    const rect = this.canvas.getBoundingClientRect();
    let best: string | null = null;
    let bestD = 16;
    for (const { h, y } of this.handleData) {
      const p = new THREE.Vector3(h.x + 0.5, y + 0.5, h.z + 0.5).project(this.camera);
      if (p.z > 1) continue;
      const sx = rect.left + ((p.x + 1) / 2) * rect.width;
      const sy = rect.top + ((1 - p.y) / 2) * rect.height;
      const dd = Math.hypot(sx - clientX, sy - clientY);
      if (dd < bestD) {
        bestD = dd;
        best = h.id;
      }
    }
    return best;
  }

  // ---- Overlays -----------------------------------------------------------------------------

  setCursor(pos: [number, number, number] | null, color = 0xffffff) {
    this.cursor.visible = !!pos;
    if (pos) {
      this.cursor.position.set(pos[0] + 0.5, pos[1] + 0.5, pos[2] + 0.5);
      (this.cursor.material as THREE.LineBasicMaterial).color.set(color);
    }
  }

  setHandles(handles: Handle[], y: number, hover: string | null) {
    this.handleData = handles.map((h) => ({ h, y }));
    const seen = new Set<string>();
    for (const h of handles) {
      seen.add(h.id);
      let m = this.handleMeshes.get(h.id);
      if (!m) {
        const geo = h.kind === 'move' ? new THREE.OctahedronGeometry(0.55) : new THREE.SphereGeometry(0.42, 16, 12);
        m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ depthTest: false, transparent: true, opacity: 0.95 }));
        m.renderOrder = 20;
        this.handleMeshes.set(h.id, m);
        this.handleGroup.add(m);
      }
      const color = h.id === hover ? 0xfff3a0 : h.kind === 'move' ? 0x7cc6ff : h.kind === 'radius' ? 0xff9f7c : 0xffffff;
      (m.material as THREE.MeshBasicMaterial).color.set(color);
      m.position.set(h.x + 0.5, y + 0.5, h.z + 0.5);
      m.scale.setScalar(h.id === hover ? 1.3 : 1);
    }
    for (const [id, m] of this.handleMeshes) {
      if (!seen.has(id)) {
        this.handleGroup.remove(m);
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
        this.handleMeshes.delete(id);
      }
    }
  }

  setSelectionBounds(b: Bounds | null) {
    this.selectionBox.visible = !!b;
    if (b) {
      this.selectionBox.box.min.set(b.min[0] - 0.05, b.min[1] - 0.05, b.min[2] - 0.05);
      this.selectionBox.box.max.set(b.max[0] + 1.05, b.max[1] + 1.05, b.max[2] + 1.05);
    }
  }

  setGuide(points: Pt[], y: number) {
    const pts = points.map(([x, z]) => new THREE.Vector3(x + 0.5, y + 0.1, z + 0.5));
    this.guide.geometry.dispose();
    this.guide.geometry = new THREE.BufferGeometry().setFromPoints(pts);
    this.guide.computeLineDistances();
    this.guide.visible = pts.length > 1;
    this.guideDots.clear();
    for (const p of pts) {
      const dot = new THREE.Mesh(this.guideDotGeo, this.guideDotMat);
      dot.renderOrder = 12;
      dot.position.copy(p);
      this.guideDots.add(dot);
    }
  }

  setGridVisible(v: boolean) {
    this.grid.visible = v;
  }

  /** Frame the camera on a bounding box. */
  frameBounds(b: Bounds | null) {
    const min = b ? b.min : [-8, 0, -8];
    const max = b ? b.max : [8, 8, 8];
    const center = new THREE.Vector3((min[0] + max[0] + 1) / 2, (min[1] + max[1] + 1) / 3, (min[2] + max[2] + 1) / 2);
    const size = Math.max(12, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]));
    const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target).normalize();
    this.controls.target.copy(center);
    this.camera.position.copy(center).addScaledVector(dir, size * 1.6);
  }

  /** Horizontal camera direction as a Minecraft facing. */
  facing(): 'north' | 'south' | 'east' | 'west' {
    const d = new THREE.Vector3();
    this.camera.getWorldDirection(d);
    if (Math.abs(d.x) > Math.abs(d.z)) return d.x > 0 ? 'east' : 'west';
    return d.z > 0 ? 'south' : 'north';
  }
}
