// three.js rendering of the document (edit pose) and of the running simulation.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import {
  P, BEAM_W, HOLE_R, FLOOR, LAYER, pinMembers, mountOf, anchorPos, BEAM_COLORS, GUIDE_R, GUIDE_OFF, isBeam, isBlock, isServo,
  fam, NVEC, toWorld, toFam, famQuat, partPose, docBounds, shaftMembers, servoSpec, servoLocalBox, wheelAxis, rampCorners, gearPhases, rimSize, beltRoute, isRod, footOf, RODS, SERVO_MODELS, SERVO_GAP, wheelWorld, stuckPairs,
} from './model.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

import { SUN, Finish, mirror, uni, HANDY } from './look.js';
import { softBox, soft, box, rod, once, moved, Solid, canvas, texture, relief } from './shapes.js';
import { Rod } from './rods.js';
import { Cord, CORD_R, ease, coil, reelOn, lengthOf, setThin } from './cord.js';

// [finishing passes, share of the screen's sharpness, size of the shadow map]
const LEVELS = [[2, 1, 3072], [1, 0.9, 2048], [0, 0.85, 1536], [0, 0.65, 1024], [0, 0.5, 1024]];

const shown = (o) => { for (; o; o = o.parent) if (!o.visible) return false; return true; };
const setQuat = (o, q) => o.quaternion.set(q[1], q[2], q[3], q[0]); // [w, x, y, z] -> three

export class View {
  constructor(container) {
    this.container = container;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true }));
    r.setPixelRatio(Math.min(2, window.devicePixelRatio));
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(r.domElement);
    this.labels = new CSS2DRenderer();
    this.labels.domElement.className = 'labels';
    container.appendChild(this.labels.domElement);

    const scene = (this.scene = new THREE.Scene());
    this.setTheme(false);
    this.persp = new THREE.PerspectiveCamera(35, 1, 1, 5000);
    this.ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, -5000, 5000);
    this.persp.up.set(0, 0, 1);
    this.ortho.up.set(0, 0, 1);
    this.orthoHalf = 150; // half height of the orthographic view (mm) at zoom 1
    this.persp.position.set(0, -500, 150);
    const cam = (this.camera = this.persp);
    this.controls = new OrbitControls(cam, r.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.15;
    this.controls.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    this.frontView(false);

    this.finish = new Finish(r);
    const hemi = (this.sky = new THREE.HemisphereLight(0xffffff, 0x9aa0a8, 1.9));
    hemi.position.set(0, -1, 1.2);
    scene.add(hemi);
    const sun = (this.sun = new THREE.DirectionalLight(0xffffff, 1.6));
    sun.position.set(-150, -260, 380);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -260, right: 260, top: 300, bottom: -100, near: 10, far: 1200 });
    sun.shadow.bias = -0.0004;
    scene.add(sun);

    this.scene.environment = this.mirror = mirror(r);
    this.scene.environmentIntensity = 0.3;
    // The graphics card can be taken away (sleep, a driver update). What the page has in its memory
    // comes back by itself, what was drawn on the card once has to be drawn again.
    r.domElement.addEventListener('webglcontextrestored', () => {
      const had = scene.environment;
      this.mirror = mirror(r);
      if (had) scene.environment = this.mirror;
      this.sun.shadow.map?.dispose(); this.sun.shadow.map = null;
      this.onRestored?.();
    });
    this.buildGround();
    this.world = new THREE.Group();
    scene.add(this.world);
    this.overlay = new THREE.Group();
    scene.add(this.overlay);

    this.beamGeo = new Map();
    this.objects = new Map(); // id -> {group, kind}
    this.stringLines = new Map();
    this.labelObjs = [];
    this.resize();
    new ResizeObserver(() => this.resize()).observe(container);
  }

  // How rich the picture is: 0 is everything (contact shadows, glow, sunbeams), then step by step
  // fewer passes and a coarser picture. Chosen by hand in the menu, or found by adapt().
  setQuality(q) {
    const a = (this.pace ||= { auto: true, level: 0, wait: 40, n: 0, sum: 0, before: 0 });
    a.auto = q === 'auto'; a.before = a.n = a.sum = 0;
    this.setLevel({ alta: 0, media: 1, bassa: 2 }[q] ?? (HANDY ? 1 : 0));
  }
  // If the picture cannot keep up, draw a simpler one: a smooth game beats a pretty one. When that
  // does not help the slowness comes from somewhere else, and the better picture comes back.
  adapt(ms, playing) {
    const a = this.pace;
    if (!a?.auto) return;
    // one long frame is a hiccup (a tab left, a piece being built), several in a row are the picture
    a.long = playing && ms > 250 ? (a.long || 0) + 1 : 0;
    if (!playing || (a.long && a.long < 5)) { a.n = a.sum = 0; a.wait = Math.max(a.wait, playing ? 5 : 20); return; }
    if (a.wait > 0 && !a.long) { a.wait--; return; }
    a.n++; a.sum += ms;
    if ((a.n < 20 && !a.long) || a.sum < 1500) return;
    const avg = a.sum / a.n;
    a.n = a.sum = 0;
    if (a.before && avg > a.before * 0.9) { this.setLevel(a.from); a.auto = false; }
    else if (avg > 24 && a.level < LEVELS.length - 1) { a.before = avg; a.from = a.level; this.setLevel(a.level + (avg > 34 && !a.level ? 2 : 1)); } // far too slow: straight to the light one
    else a.before = 0;
  }
  setLevel(level) {
    const [passes, sharp, size] = LEVELS[level], map = this.sun.shadow;
    Object.assign(this.pace, { level, wait: 20 });
    this.finish.level = this.finish.plain ? 0 : passes; this.sharp = sharp;
    this.shadeLand();
    const type = passes || !this.fp ? THREE.PCFSoftShadowMap : THREE.BasicShadowMap;
    if (this.renderer.shadowMap.type !== type) { this.renderer.shadowMap.type = type; this.scene.traverse((m) => { for (const q of [m.material].flat()) if (q) q.needsUpdate = true; }); }
    if (map.mapSize.x !== size) { map.mapSize.set(size, size); map.map?.dispose(); map.map = null; }
    this.resize();
  }

  // First person: the camera is moved by the player (world.js), not by the orbit controls.
  setFirstPerson(on) {
    this.setGlide(null);
    this.setOrthographic(false);
    this.camAnim = null;
    this.fp = on;
    this.controls.enabled = !on;
    Object.assign(this.persp, on ? { fov: 72, near: 0.6, far: 6000 } : { fov: 35, near: 1, far: 5000 });
    this.persp.updateProjectionMatrix();
    this.scene.fog = on ? new THREE.Fog(0xc6def7, 900, 2600) : null;
    this.daylight(on);
    this.groundMat.colorWrite = this.groundMat.depthWrite = !on;
    this.gridLines.visible = !on;
    (this.edgeMat ||= new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 })).visible = !on; // the project view has no shadows to show the edges
    this.setTheme(this.dark);
  }

  // In the world: a warm low sun, blue light from the sky, things that mirror it. In the project
  // view: an even light that hides nothing.
  daylight(on) {
    const { sky, sun, renderer: r } = this, cam = sun.shadow.camera;
    sky.color.set(on ? 0xb9d6ff : 0xffffff); sky.groundColor.set(on ? 0x8b9466 : 0x9aa0a8); sky.intensity = on ? 1.85 : 1.68;
    sky.position.set(0, on ? 0 : -1, on ? 1 : 1.2);
    sun.color.set(on ? 0xffe6bf : 0xffffff); sun.intensity = on ? 3.6 : 1.6;
    Object.assign(cam, on ? { left: -340, right: 340, top: 340, bottom: -340, near: 10, far: 1600 } : { left: -260, right: 260, top: 300, bottom: -100, near: 10, far: 1200 });
    cam.updateProjectionMatrix();
    sun.shadow.normalBias = on ? 0.25 : 0;
    this.scene.environment = this.mirror ||= mirror(r);
    this.scene.environmentIntensity = on ? 0.55 : 0.22;
    this.shadeLand();
    if (!on) { sun.position.set(-150, -260, 380); sun.target.position.set(0, 0, 0); sun.target.updateMatrixWorld(); r.toneMapping = THREE.NoToneMapping; }
  }
  // How the still shadow of the landscape is looked up: not at all in the project view.
  shadeLand() { uni.uLandOn.value = !this.fp || uni.uLand.value.image.width < 2 ? 0 : this.finish.level ? 1 : 2; }
  // The light follows the player.
  shine(x, y) {
    this.sun.position.copy(SUN).multiplyScalar(800).add(this.sun.target.position.set(x, y, 0));
    this.sun.target.updateMatrixWorld();
  }

  setTheme(dark) {
    this.dark = dark;
    if (this.fp) dark = false; // it is always day in the world
    this.scene.background = new THREE.Color(dark ? 0x1b1e23 : 0xe9ecef);
    if (this.groundMat) {
      this.groundMat.color.set(dark ? 0x3a4049 : 0xe4e7ec);
      this.gridLines.material.color.set(dark ? 0x4d545f : 0xc3c9d2);
    }
  }

  // Look from the front, framing what has been built.
  frontView(animate = true) { this.frame(new THREE.Vector3(0, -1, 0), animate); }
  // Three-quarter view from above: the natural one for building with blocks.
  isoView(animate = true) { this.frame(new THREE.Vector3(-0.6, -1, 0.72), animate); }

  frame(dir, animate = true) {
    if (this.fp) return;
    const b = this.doc ? docBounds(this.doc) : null;
    dir = dir.clone().normalize();
    const front = Math.abs(dir.y) > 0.99;
    const c = new THREE.Vector3(0, front ? -16 : -64, front ? 120 : 24);
    let size = front ? 260 : 190;
    if (b) {
      c.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
      const sx = b.max[0] - b.min[0], sy = b.max[1] - b.min[1], sz = b.max[2] - b.min[2];
      size = front ? Math.max(120, sx * 1.25, sz * 1.4) + 40 : Math.max(140, Math.hypot(sx, sy, sz) * 1.25) + 40;
    }
    this.animateView(dir, { target: c, size, animate });
  }

  // Distance that frames `size` mm in the perspective camera.
  distFor(size) { return size / (2 * Math.tan((this.persp.fov * Math.PI) / 360)); }

  // Swing the camera round to look along -dir (dir points from the target to the camera).
  // Keeps the current distance unless a size to frame is given.
  animateView(dir, { target = this.controls.target.clone(), size = null, animate = true } = {}) {
    dir = dir.clone().normalize();
    if (Math.abs(dir.z) > 0.999) dir.set(0, dir.z > 0 ? -1e-3 : 1e-3, Math.sign(dir.z)).normalize(); // exact top/bottom
    const cur = this.camera.position.clone().sub(this.controls.target);
    const fromDist = cur.length();
    const toDist = size ? this.distFor(size) : fromDist;
    if (size && this.camera === this.ortho) { this.orthoHalf = size / 2; this.ortho.zoom = 1; this.updateOrtho(); }
    const a = {
      q: new THREE.Quaternion().setFromUnitVectors(cur.clone().normalize(), dir),
      from: cur.clone().normalize(), fromDist, toDist,
      tf: this.controls.target.clone(), tt: target.clone(), t0: performance.now(), dur: animate ? 450 : 0,
    };
    this.camAnim = a;
    if (!animate) this.stepCamAnim();
  }

  stepCamAnim() {
    const a = this.camAnim;
    if (!a) return;
    const t = a.dur ? Math.min(1, (performance.now() - a.t0) / a.dur) : 1;
    const e = 1 - Math.pow(1 - t, 3);
    const q = new THREE.Quaternion().slerp(a.q, e);
    const dir = a.from.clone().applyQuaternion(q);
    const target = a.tf.clone().lerp(a.tt, e);
    const dist = a.fromDist + (a.toDist - a.fromDist) * e;
    this.controls.target.copy(target);
    this.camera.position.copy(target).addScaledVector(dir, dist);
    this.camera.lookAt(target);
    if (t >= 1) { this.camAnim = null; this.controls.update(); }
  }

  setOrthographic(on) {
    if (on === (this.camera === this.ortho)) return;
    const target = this.controls.target;
    const off = this.camera.position.clone().sub(target);
    if (on) {
      this.orthoHalf = off.length() * Math.tan((this.persp.fov * Math.PI) / 360);
      this.ortho.zoom = 1;
      this.ortho.position.copy(this.persp.position);
      this.camera = this.ortho;
      this.updateOrtho();
    } else {
      const half = this.orthoHalf / this.ortho.zoom;
      const dist = half / Math.tan((this.persp.fov * Math.PI) / 360);
      this.persp.position.copy(target).addScaledVector(off.normalize(), dist);
      this.camera = this.persp;
    }
    this.controls.object = this.camera;
    this.camera.lookAt(target);
    this.controls.update();
  }

  updateOrtho() {
    const asp = this.size ? this.size.w / Math.max(1, this.size.h) : 1;
    const h = this.orthoHalf;
    Object.assign(this.ortho, { left: -h * asp, right: h * asp, top: h, bottom: -h });
    this.ortho.updateProjectionMatrix();
  }

  resize() {
    const w = this.container.clientWidth, h = this.container.clientHeight;
    // in the world the picture is kept several times over while it is finished: not on a huge scale
    const ratio = Math.min(2, window.devicePixelRatio);
    this.renderer.setPixelRatio(this.fp ? Math.min(ratio * (this.sharp ?? 1), Math.sqrt(3.8e6 / Math.max(1, w * h))) : ratio);
    this.renderer.setSize(w, h);
    this.labels.setSize(w, h);
    this.size = { w, h };
    this.persp.aspect = w / Math.max(1, h);
    this.persp.updateProjectionMatrix();
    this.updateOrtho();
    for (const l of this.stringLines.values()) { l.material.resolution.set(w, h); l.userData.xray.material.resolution.set(w, h); }
  }

  // The ground to build on: a plain plane with light lines every five holes. In the world it is
  // only there to be aimed at, the grass is drawn by scenery.js.
  buildGround() {
    const w = FLOOR.x1 - FLOOR.x0 + P, d = FLOOR.y1 - FLOOR.y0 + P, cx = (FLOOR.x0 + FLOOR.x1) / 2, cy = (FLOOR.y0 + FLOOR.y1) / 2;
    this.groundMat = new THREE.MeshStandardMaterial({ color: 0xe4e7ec, roughness: 0.95 });
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(w, d), this.groundMat);
    ground.position.set(cx, cy, FLOOR.z);
    ground.receiveShadow = true;
    ground.userData.surface = 'floor';
    const pts = [], step = 5 * P;
    for (let x = FLOOR.x0 - P / 2; x <= FLOOR.x1 + P; x += step) pts.push(x, FLOOR.y0 - P / 2, 0, x, FLOOR.y1 + P / 2, 0);
    for (let y = FLOOR.y0 - P / 2; y <= FLOOR.y1 + P; y += step) pts.push(FLOOR.x0 - P / 2, y, 0, FLOOR.x1 + P / 2, y, 0);
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.gridLines = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xc3c9d2 }));
    this.gridLines.position.z = FLOOR.z + 0.15;
    this.gridLines.raycast = () => {};
    this.scene.add(ground, this.gridLines);
    this.surfaces = [ground];
  }

  beamGeometry(n) {
    if (this.beamGeo.has(n)) return this.beamGeo.get(n);
    const len = (n - 1) * P, r = BEAM_W / 2;
    const s = new THREE.Shape();
    s.moveTo(0, -r);
    s.lineTo(len, -r);
    s.absarc(len, 0, r, -Math.PI / 2, Math.PI / 2, false);
    s.lineTo(0, r);
    s.absarc(0, 0, r, Math.PI / 2, (3 * Math.PI) / 2, false);
    for (let i = 0; i < n; i++) {
      const h = new THREE.Path();
      h.absarc(i * P, 0, HOLE_R, 0, Math.PI * 2, true);
      s.holes.push(h);
    }
    const g = new THREE.ExtrudeGeometry(s, { depth: BEAM_W - 0.6, bevelEnabled: true, bevelThickness: 0.3, bevelSize: 0.3, bevelSegments: 2, curveSegments: 18 });
    g.rotateX(Math.PI / 2);
    g.translate(0, (BEAM_W - 0.6) / 2, 0);
    this.beamGeo.set(n, g);
    return g;
  }

  // Cable guides: a small eyelet on each side of the beam next to every hole, ring axis along the
  // beam, so a string can run along the beam and be kept in place.
  guideGeometry(n) {
    this.guideGeo ||= new Map();
    if (this.guideGeo.has(n)) return this.guideGeo.get(n);
    const parts = [];
    for (let i = 0; i < n; i++) for (const side of [1, -1]) {
      const t = new THREE.TorusGeometry(GUIDE_R, 0.42, 8, 16);
      t.rotateY(Math.PI / 2);
      t.translate(i * P, 0, side * GUIDE_OFF);
      parts.push(t);
    }
    const g = mergeGeometries(parts);
    parts.forEach((t) => t.dispose());
    this.guideGeo.set(n, g);
    return g;
  }

  // A block: one box, each cell face drawn with its hole.
  blockGeometry(s) {
    this.blockGeo ||= new Map();
    const key = s.join('x');
    if (this.blockGeo.has(key)) return this.blockGeo.get(key);
    const g = moved(softBox(...s.map((v) => v * P - 0.1), 0.5, P), ...s.map((v) => ((v - 1) * P) / 2));
    g.userData.edges = new THREE.EdgesGeometry(g.userData.hit);
    this.blockGeo.set(key, g);
    return g;
  }

  // One cell of a block: smooth plastic, a groove towards the next cell, a hole with a bevelled rim.
  // Returned as the maps of a material: colour, relief, and what is too deep to shine.
  blockSkin() {
    if (this.blockMaps) return this.blockMaps;
    const N = 256, R = N * (HOLE_R / P), m = N / 2, disc = (x, r, fill) => { x.fillStyle = fill; x.beginPath(); x.arc(m, m, r, 0, 7); x.fill(); };
    const colour = canvas(N, (x) => {
      x.fillStyle = '#fff'; x.fillRect(0, 0, N, N);
      x.strokeStyle = 'rgba(0,0,0,.2)'; x.lineWidth = 3; x.strokeRect(0, 0, N, N);
      disc(x, R + 1, 'rgba(0,0,0,.16)');
      const deep = x.createRadialGradient(m, m, 0, m, m, R - 5);
      deep.addColorStop(0, 'rgba(0,0,0,.6)'); deep.addColorStop(0.72, 'rgba(0,0,0,.5)'); deep.addColorStop(1, 'rgba(0,0,0,.18)');
      disc(x, R - 5, deep);
    });
    const height = canvas(N, (x) => {
      x.fillStyle = '#e0e0e0'; x.fillRect(0, 0, N, N);
      x.strokeStyle = '#a8a8a8'; x.lineWidth = 6; x.strokeRect(0, 0, N, N);
      for (let r = R + 8, k = 0; r > R - 10; r -= 1, k++) disc(x, r, `rgb(${[0, 0, 0].map(() => Math.round(224 - 190 * (k / 18) ** 1.4)).join(',')})`);
    });
    const dull = canvas(N, (x) => { x.fillStyle = 'rgb(255,255,0)'; x.fillRect(0, 0, N, N); disc(x, R - 4, 'rgb(90,235,0)'); x.strokeStyle = 'rgb(150,255,0)'; x.lineWidth = 5; x.strokeRect(0, 0, N, N); });
    const flat = texture(dull, { srgb: false });
    return (this.blockMaps = { map: texture(colour), normalMap: relief(height, 3), aoMap: flat, roughnessMap: flat });
  }
  blockMaterial(color) { return new THREE.MeshStandardMaterial({ color, roughness: 0.4, ...this.blockSkin() }); }

  // A wheel n cells wide, its axle along y before it is turned: tyre with treads, rim with holes.
  rimGeometry(n) {
    this.rimGeo ||= new Map();
    if (this.rimGeo.has(n)) return this.rimGeo.get(n);
    const r = (n * P) / 2 - 0.05, w = 7.2, inner = r * 0.66, treads = Math.round(r * 1.5);
    const shape = new THREE.Shape().absarc(0, 0, r - 0.7, 0, Math.PI * 2);
    shape.holes.push(new THREE.Path().absarc(0, 0, inner, 0, Math.PI * 2, true));
    const tyre = [new THREE.ExtrudeGeometry(shape, { depth: w, bevelEnabled: false, curveSegments: 40 }).translate(0, 0, -w / 2).rotateX(Math.PI / 2)];
    for (let i = 0; i < treads; i++) for (const s of [-1, 1]) tyre.push(new THREE.BoxGeometry(1.5, w * 0.46, 1.4).rotateX(s * 0.35).translate(r - 0.72, s * w * 0.25, 0).rotateY(((i + (s > 0 ? 0.5 : 0)) / treads) * Math.PI * 2).toNonIndexed());
    const disc = new THREE.Shape().absarc(0, 0, inner, 0, Math.PI * 2), k = n > 3 ? 5 : 3, at = inner * 0.6, hr = inner * (n > 3 ? 0.24 : 0.2);
    for (let i = 0; i < k; i++) { const a = (i / k) * Math.PI * 2; disc.holes.push(new THREE.Path().absarc(Math.cos(a) * at, Math.sin(a) * at, hr, 0, Math.PI * 2, true)); }
    const rim = new THREE.ExtrudeGeometry(disc, { depth: w * 0.62 - 0.8, bevelEnabled: true, bevelThickness: 0.4, bevelSize: 0.4, bevelOffset: -0.4, bevelSegments: 2, curveSegments: 28 }).translate(0, 0, -w * 0.31 + 0.4).rotateX(Math.PI / 2);
    for (const g of tyre) g.deleteAttribute('uv');
    const out = { tyre: mergeGeometries(tyre), rim, hub: new THREE.CylinderGeometry(3.3, 3.3, w + 0.8, 24) };
    this.rimGeo.set(n, out);
    return out;
  }
  // Its meshes, with the hub at the origin and the axle along world axis k.
  rimMeshes(n, k, color) {
    const q = this.rimGeometry(n), g = new THREE.Group(), std = (c, roughness, metalness = 0) => new THREE.MeshStandardMaterial({ color: c, roughness, metalness });
    const mat = std(color, 0.34);
    g.add(new THREE.Mesh(q.tyre, std('#26282d', 0.82)), new THREE.Mesh(q.rim, mat), new THREE.Mesh(q.hub, std('#cfd4db', 0.28, 0.85)));
    if (k === 0) g.rotation.z = Math.PI / 2; else if (k === 2) g.rotation.x = Math.PI / 2;
    return { g, mat };
  }

  // A gear n cells wide, 8n teeth, its axle along y before it is turned.
  gearGeometry(n) {
    return once(`gear ${n}`, () => {
      const T = 8 * n, r = (n * P) / 2, p = (Math.PI * 2) / T, w = 6.6, out = r + 0.85, foot = r - 1.05, bevel = 0.3, pts = [];
      for (let i = 0; i < T; i++) for (const [a, q] of [[-0.3, foot], [-0.13, out], [0.13, out], [0.3, foot]]) pts.push(new THREE.Vector2(Math.cos((i + a) * p) * q, Math.sin((i + a) * p) * q));
      const shape = new THREE.Shape(pts), hole = (x, y, q) => shape.holes.push(new THREE.Path().absarc(x, y, q, 0, Math.PI * 2, true));
      hole(0, 0, 2.6);
      const far = n / 2 - 1;
      for (let i = 1; i <= far; i++) for (const [x, y] of [[i, 0], [-i, 0], [0, i], [0, -i]]) hole(x * P, y * P, HOLE_R);
      if (far > 1) for (let k = 0; k < 4; k++) { const a = Math.PI / 4 + (k * Math.PI) / 2, at = r * 0.55; hole(Math.cos(a) * at, Math.sin(a) * at, r * 0.2); }
      const g = new THREE.ExtrudeGeometry(shape, { depth: w - 2 * bevel, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1, curveSegments: 14 }).translate(0, 0, -w / 2 + bevel).rotateX(Math.PI / 2);
      return g;
    });
  }
  gearMeshes(n, k, color, phase = 0) {
    const g = new THREE.Group(), turn = new THREE.Group(), mat = new THREE.MeshStandardMaterial({ color, roughness: 0.34, metalness: 0.45 });
    turn.add(new THREE.Mesh(this.gearGeometry(n), mat), new THREE.Mesh(once('gear hub', () => new THREE.CylinderGeometry(3.6, 3.6, 7.4, 24)), new THREE.MeshStandardMaterial({ color: '#cfd4db', roughness: 0.28, metalness: 0.85 })));
    turn.rotation.y = -phase; g.add(turn);
    if (k === 0) g.rotation.z = Math.PI / 2; else if (k === 2) g.rotation.x = Math.PI / 2;
    return { g, mat };
  }

  // A slope, in the frame of its block. Same six corners as in the physics.
  rampGeometry(p) {
    this.rampGeo ||= new Map();
    const key = JSON.stringify([p.s, p.ramp]);
    if (this.rampGeo.has(key)) return this.rampGeo.get(key);
    const c = rampCorners(p), mid = [0, 1, 2].map((k) => c.reduce((s, v) => s + v[k], 0) / 6), pos = [], uv = [];
    for (const f of [[0, 1, 3, 2], [2, 3, 5, 4], [0, 1, 5, 4], [0, 2, 4], [1, 3, 5]]) {
      const v = f.map((i) => new THREE.Vector3(...c[i])), n = v[1].clone().sub(v[0]).cross(v[2].clone().sub(v[0])).normalize();
      if (n.dot(v[0].clone().sub(new THREE.Vector3(...mid))) < 0) { v.reverse(); n.negate(); }
      const e = v[1].clone().sub(v[0]).normalize(), g = n.clone().cross(e);
      for (let i = 1; i + 1 < v.length; i++) for (const q of [v[0], v[i], v[i + 1]]) { pos.push(q.x, q.y, q.z); const d = q.clone().sub(v[0]); uv.push(d.dot(e) / 16, d.dot(g) / 16); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    g.userData.edges = new THREE.EdgesGeometry(g);
    this.rampGeo.set(key, g);
    return g;
  }
  gripSkin() { // a board with raised bars, so the wheels hold
    if (this.gripMaps) return this.gripMaps;
    const bars = (x, fill) => { x.fillStyle = fill; for (const [i, j] of [[0, 0], [1, 1]]) { x.beginPath(); x.roundRect(i * 64 + 8, j * 64 + 25, 48, 14, 7); x.fill(); } };
    const colour = canvas(128, (x) => { x.fillStyle = '#e9e9e9'; x.fillRect(0, 0, 128, 128); bars(x, '#fff'); x.strokeStyle = 'rgba(0,0,0,.16)'; x.lineWidth = 2; for (const [i, j] of [[0, 0], [1, 1]]) { x.beginPath(); x.roundRect(i * 64 + 8, j * 64 + 25, 48, 14, 7); x.stroke(); } });
    const height = canvas(128, (x) => { x.fillStyle = '#606060'; x.fillRect(0, 0, 128, 128); x.filter = 'blur(1.5px)'; bars(x, '#d8d8d8'); });
    return (this.gripMaps = { map: texture(colour), normalMap: relief(height, 2.4) });
  }
  // The plate of a crane: steel, a red ring, a copper heart, and a halo when it is on.
  magnetMeshes(p) {
    const g = new THREE.Group(), k = p.s.indexOf(Math.min(...p.s)), w = Math.min(...p.s.filter((_, i) => i !== k)) * P, h = p.s[k] * P;
    const mat = new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.32 }), steel = new THREE.MeshStandardMaterial({ color: '#7b828d', roughness: 0.32, metalness: 0.9 }), copper = new THREE.MeshStandardMaterial({ color: '#e89a55', roughness: 0.25, metalness: 1 });
    const cyl = (r, t, m) => { const q = new THREE.Mesh(this.discGeo ||= rod(1, 1, 1, 40), m); q.scale.set(r, t, r); g.add(q); return q; };
    const plate = new Solid(soft(w - 0.3, h - 1.8, w - 0.3, 0.5), steel); g.add(plate);
    cyl(w / 2 - 1.8, h - 0.4, mat); cyl(w / 2 - 5, h - 0.3, steel); cyl(w / 2 - 6.4, h - 0.2, copper);
    const halo = cyl(w / 2 + 1.6, h + 2.4, this.haloMat ||= new THREE.MeshBasicMaterial({ color: 0x55d8ff, transparent: true, opacity: 0.42, depthWrite: false }));
    halo.visible = false; halo.raycast = () => {}; halo.userData.flat = true;
    if (k === 0) g.rotation.z = Math.PI / 2; else if (k === 2) g.rotation.x = Math.PI / 2;
    return { g, mat, halo };
  }
  setMagnet(id, on) { const h = this.objects.get(id)?.halo; if (h) h.visible = on; }

  // Crates and balls: one picture per face, planks with the holes you can pin a beam to.
  toyGeometry(kind, n) {
    this.toyGeo ||= new Map();
    if (kind === 'skittle') return this.skittleGeo ||= new THREE.LatheGeometry([[0, 0], [5, 0], [5.6, 1], [6.3, 7], [6.2, 11], [4.4, 17], [3, 21.5], [3, 23], [4.1, 27], [3.6, 30], [2, 31.5], [0, 31.9]].map(([r, z]) => new THREE.Vector2(r, z)), 28).rotateX(Math.PI / 2).translate(P / 2, P / 2, -P / 2);
    const key = (kind === 'ball' ? 'o' : 'c') + n, w = n * P - 0.3, c = ((n - 1) * P) / 2;
    if (!this.toyGeo.has(key)) this.toyGeo.set(key, (kind === 'ball' ? moved(new THREE.SphereGeometry(w / 2, 40, 28), c, c, c) : moved(softBox(w, w, w, 0.7), c, c, c)));
    return this.toyGeo.get(key);
  }
  // Planks with their grain inside a frame, screwed at the corners; the heavy one is a steel box.
  toySkin(kind, n) {
    this.toyMaps ||= new Map();
    const key = kind + n;
    if (this.toyMaps.has(key)) return this.toyMaps.get(key);
    const S = 256, steel = kind === 'heavy', hole = (S / n) * 0.17, rnd = (i, j) => { const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return v - Math.floor(v); };
    const eachHole = (fn) => { for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) fn(((i + 0.5) * S) / n, ((j + 0.5) * S) / n); };
    let maps;
    if (kind === 'skittle') maps = { map: texture(canvas(S, (x) => { x.fillStyle = '#fff'; x.fillRect(0, 0, S, S); x.fillStyle = '#e0301e'; for (const u of [0.5, 0.62]) x.fillRect(0, S * (1 - u) - 9, S, 14); })) };
    else if (kind === 'ball') maps = { map: texture(canvas(S, (x) => { x.fillStyle = '#fff'; x.fillRect(0, 0, S, S); x.fillStyle = '#f6efe2'; for (let i = 0; i < 4; i++) x.fillRect((i * S) / 4, 0, S / 8, S); x.fillStyle = 'rgba(20,20,24,.85)'; x.fillRect(0, S / 2 - 7, S, 14); })) };
    else {
      const screws = [22, S - 22], colour = canvas(S, (x) => {
        x.fillStyle = '#fff'; x.fillRect(0, 0, S, S);
        for (let i = 0; i < 5; i++) {
          const y = (i * S) / 5;
          x.fillStyle = `rgba(0,0,0,${steel ? 0.02 : 0.03 + rnd(i, n) * 0.13})`; x.fillRect(0, y, S, S / 5);
          if (!steel) for (let k = 0; k < 26; k++) { // the grain
            const u = y + rnd(i, k) * (S / 5), a = rnd(k, i + 9) * 40;
            x.strokeStyle = `rgba(${k % 3 ? '70,38,10' : '255,225,170'},${0.05 + rnd(k, i) * 0.13})`; x.lineWidth = 1 + rnd(k, 3) * 1.6;
            x.beginPath(); x.moveTo(a, u); x.bezierCurveTo(S * 0.3, u + 4 * (rnd(k, 5) - 0.5), S * 0.6, u + 6 * (rnd(k, 6) - 0.5), S, u + 3 * (rnd(k, 7) - 0.5)); x.stroke();
          }
          if (!steel) { x.fillStyle = 'rgba(0,0,0,.45)'; x.fillRect(0, y - 1, S, 3); }
        }
        x.strokeStyle = steel ? 'rgba(20,24,32,.35)' : 'rgba(78,44,14,.5)'; x.lineWidth = 34; x.strokeRect(17, 17, S - 34, S - 34);
        x.strokeStyle = 'rgba(0,0,0,.4)'; x.lineWidth = 2; x.strokeRect(35, 35, S - 70, S - 70);
        x.fillStyle = 'rgba(0,0,0,.75)'; eachHole((a, b) => { x.beginPath(); x.arc(a, b, hole, 0, 7); x.fill(); });
        for (const a of screws) for (const b of screws) { x.fillStyle = steel ? '#c9cdd4' : '#b9b3a8'; x.beginPath(); x.arc(a, b, 7, 0, 7); x.fill(); x.strokeStyle = 'rgba(0,0,0,.6)'; x.lineWidth = 2; x.beginPath(); x.moveTo(a - 4, b - 3); x.lineTo(a + 4, b + 3); x.stroke(); }
      });
      const height = canvas(S, (x) => {
        x.fillStyle = '#909090'; x.fillRect(0, 0, S, S);
        if (!steel) for (let i = 0; i < 5; i++) { x.fillStyle = '#303030'; x.fillRect(0, (i * S) / 5 - 2, S, 5); }
        x.strokeStyle = '#d8d8d8'; x.lineWidth = 34; x.strokeRect(17, 17, S - 34, S - 34);
        x.fillStyle = '#202020'; eachHole((a, b) => { x.beginPath(); x.arc(a, b, hole, 0, 7); x.fill(); });
        x.fillStyle = '#fff'; for (const a of screws) for (const b of screws) { x.beginPath(); x.arc(a, b, 7, 0, 7); x.fill(); }
        x.filter = 'blur(1.2px)'; x.drawImage(x.canvas, 0, 0);
      });
      maps = { map: texture(colour), normalMap: relief(height, 1.6) };
    }
    this.toyMaps.set(key, maps);
    return maps;
  }

  labelTexture(text) {
    this.labelTex ||= new Map();
    if (this.labelTex.has(text)) return this.labelTex.get(text);
    const c = document.createElement('canvas');
    c.width = 256; c.height = 80;
    const x = c.getContext('2d');
    x.fillStyle = '#f4f5f7'; x.beginPath(); x.roundRect(2, 2, 252, 76, 12); x.fill();
    x.fillStyle = '#16181c'; x.font = '700 46px Archivo, Arial, sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(text, 128, 43);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    this.labelTex.set(text, t);
    return t;
  }

  // The look of a servo in its own frame (shaft at the origin pointing along -y, case behind it).
  // Returns the case and, apart, what turns with the shaft.
  servoMeshes(part) {
    const sp = servoSpec(part) || SERVO_MODELS.SG90, b = servoLocalBox(part);
    const body = new THREE.Group(), horn = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: sp.color, roughness: 0.32 }), topMat = new THREE.MeshStandardMaterial({ color: sp.top, roughness: 0.36 });
    const metal = new THREE.MeshStandardMaterial({ color: 0xd5dae1, roughness: 0.24, metalness: 0.95 }), dark = new THREE.MeshStandardMaterial({ color: 0x23262c, roughness: 0.5 });
    const X = b.h[0] * 2, L = b.h[1] * 2, Z = b.h[2] * 2, front = b.c[1] - b.h[1], add = (m, x, y, z) => { m.position.set(x, y, z); body.add(m); return m; };
    if (sp.name === 'N20') { // a brass gearbox, a steel can, a black cap
      add(new Solid(soft(X, 9, Z, 0.4), mat), b.c[0], front + 4.5, 0);
      add(new Solid(soft(X - 0.6, L - 10.5, Z - 0.6, 2.4), metal), b.c[0], front + 9 + (L - 10.5) / 2, 0);
      add(new THREE.Mesh(rod(Z * 0.4, Z * 0.4, 1.5, 24), dark), b.c[0], front + L - 0.75, 0);
      for (const x of [1, -1]) for (const z of [1, -1]) add(new THREE.Mesh(rod(0.9, 0.9, 0.5, 14), metal), b.c[0] + x * (X / 2 - 1.6), front - 0.2, z * (Z / 2 - 1.6));
    } else {
      // two halves with a thin gap, a lid of another colour, four screws that hold it
      add(new Solid(soft(X, L, Z, 0.7), mat), b.c[0], b.c[1], 0);
      add(new Solid(soft(X + 0.12, 0.35, Z + 0.12, 0.1), dark), b.c[0], front + L * 0.72, 0);
      add(new Solid(soft(X + 0.16, 1.4, Z + 0.16, 0.5), topMat), b.c[0], front + 0.6, 0);
      for (const x of [1, -1]) for (const z of [1, -1]) add(new THREE.Mesh(rod(1, 1, 0.5, 14), metal), b.c[0] + x * (X / 2 - 1.9), front - 0.25, z * (Z / 2 - 1.9));
      if (!sp.spin) {
        const reach = sp.body[1] * 0.85, at = X / 2 + reach / 4;
        add(new Solid(soft(X + reach, 2.4, Z, 0.5), mat), b.c[0], front + 5.5, 0);
        for (const x of [1, -1]) for (const z of sp.body[1] > 15 ? [1, -1] : [0]) add(new THREE.Mesh(rod(1.35, 1.35, 2.6, 18), dark), b.c[0] + x * at, front + 5.5, z * Z * 0.25);
      }
    }
    add(new THREE.Mesh(rod(b.h[2] * 0.86, b.h[2] * 0.92, SERVO_GAP + 0.9, 32), topMat), 0, front - (SERVO_GAP + 0.9) / 2 + 1.2, 0);
    for (const side of [1, -1]) {
      const lab = new THREE.Mesh(once(`label ${b.h[0]}`, () => new THREE.PlaneGeometry(Math.min(b.h[0] * 1.5, 26), Math.min(b.h[0] * 1.5, 26) * 0.3125)), new THREE.MeshStandardMaterial({ map: this.labelTexture(sp.name), roughness: 0.45 }));
      lab.position.set(b.c[0], b.c[1] + b.h[1] * (sp.name === 'N20' ? 0.4 : 0.12), side * (b.h[2] + (sp.name === 'N20' ? -0.24 : 0.1)));
      lab.rotation.set(0, side === 1 ? 0 : Math.PI, Math.PI);
      lab.userData.flat = true;
      body.add(lab);
    }
    const white = new THREE.MeshStandardMaterial({ color: 0xf4f5f7, roughness: 0.35 });
    const shaft = new THREE.Mesh(rod(HOLE_R * 0.88, HOLE_R * 0.88, LAYER + 2.4, 12), metal);
    shaft.position.y = -0.2;
    const disc = new THREE.Mesh(rod(5.6, 5.6, 1.1, 28), white);
    disc.position.y = LAYER / 2 + 0.55;
    const arm = new Solid(soft(15, 1.1, 5, 0.3), white);
    arm.position.set(3, LAYER / 2 + 0.55, 0);
    const screw = new THREE.Mesh(rod(1.5, 1.5, 0.9, 12), new THREE.MeshStandardMaterial({ color: 0x4a505a, roughness: 0.3, metalness: 0.9 }));
    screw.position.y = -LAYER / 2 - 1.5;
    horn.add(shaft, screw);
    if (!sp.spin) horn.add(disc, arm);
    return { body, horn, mat };
  }

  // One piece in its own frame: {g, mat}, and for a servo the horn that turns with its shaft.
  partMesh(p) {
    const g = new THREE.Group();
    let mat, horn, halo;
    if (p.toy) {
      mat = new THREE.MeshStandardMaterial({ color: p.color, roughness: { heavy: 0.38, ball: 0.3, skittle: 0.22 }[p.toy] ?? 0.72, metalness: p.toy === 'heavy' ? 0.75 : 0, ...this.toySkin(p.toy, p.s[0]) });
      g.add(new Solid(this.toyGeometry(p.toy, p.s[0]), mat));
    } else if (p.wheel) {
      const m = p.gear ? this.gearMeshes(rimSize(p), wheelAxis(p), p.color, this.phases?.get(p.id)) : this.rimMeshes(rimSize(p), wheelAxis(p), p.color);
      mat = m.mat; m.g.position.set(...p.s.map((v) => ((v - 1) * P) / 2));
      g.add(m.g);
    } else if (p.magnet) {
      const m = this.magnetMeshes(p);
      ({ mat, halo } = m); m.g.position.set(...p.s.map((v) => ((v - 1) * P) / 2));
      g.add(m.g);
    } else if (p.ramp) {
      mat = new THREE.MeshStandardMaterial({ color: p.color, roughness: 0.5, metalness: 0.25, ...this.gripSkin() });
      const geo = this.rampGeometry(p), edges = new THREE.LineSegments(geo.userData.edges, this.edgeMat ||= new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 }));
      edges.raycast = () => {};
      g.add(new THREE.Mesh(geo, mat), edges);
    } else if (isBlock(p)) {
      mat = this.blockMaterial(p.color || BEAM_COLORS[1]);
      const geo = this.blockGeometry(p.s);
      g.add(new Solid(geo, mat));
      const edges = new THREE.LineSegments(geo.userData.edges, this.edgeMat ||= new THREE.LineBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28 }));
      edges.raycast = () => {};
      g.add(edges);
    } else if (isServo(p)) {
      const sm = this.servoMeshes(p);
      mat = sm.mat;
      g.add(sm.body);
      horn = sm.horn;
    } else {
      mat = new THREE.MeshStandardMaterial({ color: p.color || BEAM_COLORS[(p.layer - 1) % BEAM_COLORS.length], roughness: 0.32 });
      g.add(new THREE.Mesh(this.beamGeometry(p.holes), mat), new THREE.Mesh(this.guideGeometry(p.holes), mat));
    }
    return { g, mat, horn, halo };
  }

  // ---------------------------------------------------------------- document
  rebuild(doc) {
    this.doc = doc;
    this.edition = (this.edition || 0) + 1;
    const was = this.glides ? new Map([...this.glides].map((id) => [id, this.objects.get(id)?.group]).filter(([, g]) => g)) : null;
    for (const o of this.objects.values()) o.group.removeFromParent();
    this.objects.clear();
    const horns = [];
    this.phases = gearPhases(doc);
    for (const p of doc.parts) {
      const { g, mat, horn, halo } = this.partMesh(p);
      if (horn) horns.push([p, horn]);
      g.traverse((m) => { if (m.isMesh) { m.castShadow = !m.userData.flat; m.receiveShadow = true; m.userData.id = p.id; m.userData.kind = 'part'; } });
      this.placePart(g, p);
      this.world.add(g);
      this.objects.set(p.id, { group: g, kind: 'part', mat, halo, home: g });
    }
    // what turns with a servo shaft rides on the first piece it drives
    for (const [p, horn] of horns) {
      horn.traverse((m) => { if (m.isMesh) { m.castShadow = true; m.userData.id = p.id; m.userData.kind = 'part'; } });
      const pose = partPose(p);
      horn.position.set(...pose.pos);
      setQuat(horn, pose.quat);
      const drives = shaftMembers(doc, p)[0];
      (drives ? this.objects.get(drives.id).group : this.objects.get(p.id).group).attach(horn);
    }
    for (const pin of doc.pins) this.objects.set(pin.id, { kind: 'pin', ...this.makePin(pin) });
    for (const pul of doc.pulleys) this.objects.set(pul.id, { kind: 'pulley', ...this.makeWheel(pul, 'pulley') });
    for (const w of doc.winches) this.objects.set(w.id, { kind: 'winch', ...this.makeWheel(w, 'winch') });
    // glue: a soft bead around the spot where two pieces were stuck together
    for (const g of stuckPairs(doc)) {
      const m = new THREE.Mesh(g.fill ? this.gooBox ||= new THREE.BoxGeometry(1, 1, 1) : this.gooGeo ||= new THREE.SphereGeometry(1, 20, 14), this.gooMat ||= new THREE.MeshStandardMaterial({ color: 0x63e06a, emissive: 0x1f8a35, emissiveIntensity: 0.55, roughness: 0.18, transparent: true, opacity: 0.82 }));
      m.scale.set(5.6, 5.6, 5.6); m.scale.setComponent(g.k, 1.7);
      if (g.fill) { const f = g.fill; g.p = f.min.map((v, k) => (v + f.max[k]) / 2); m.scale.set(...f.min.map((v, k) => f.max[k] - v + 0.2)); }
      m.raycast = () => {}; m.userData.goo = true;
      m.position.set(...g.p);
      this.objects.get(g.a).group.attach(m);
    }
    // pieces that were on their way somewhere keep going from where they were
    if (was) for (const [id, old] of was) {
      const o = this.objects.get(id);
      if (!o || o.kind !== 'part') continue;
      o.to = { p: o.group.position.clone(), q: o.group.quaternion.clone() };
      o.group.position.copy(old.position); o.group.quaternion.copy(old.quaternion);
    }
    this.applySchema();
    if (this.hidden) this.setHidden(this.hidden);
    this.syncStrings(null);
  }

  // ---- small movements that make changes readable: pieces glide to their new place, new ones pop up
  // Pieces in `ids` glide whenever the design is redrawn; null stops it (they are where they belong).
  setGlide(ids) {
    if (!ids) this.settle();
    this.glides = ids;
  }
  settle() { for (const o of this.objects.values()) { if (o.to) { o.group.position.copy(o.to.p); o.group.quaternion.copy(o.to.q); o.to = null; } } }
  // Just turned by `deg` about axis k through pivot: show them as they were, so they are seen turning.
  glideTurn(ids, k, deg, pivot) {
    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3().setComponent(k, 1), (-deg * Math.PI) / 180), c = new THREE.Vector3(...pivot);
    for (const id of ids) {
      const o = this.objects.get(id);
      if (o?.kind !== 'part') continue;
      const to = o.to || { p: o.group.position.clone(), q: o.group.quaternion.clone() };
      o.group.position.copy(to.p).sub(c).applyQuaternion(q).add(c);
      o.group.quaternion.copy(to.q).premultiply(q);
      o.to = to;
    }
  }
  // Just moved by d (mm): show them on their way there.
  glideFrom(ids, d) {
    for (const id of ids) {
      const o = this.objects.get(id);
      if (o?.kind !== 'part') continue;
      o.to = { p: o.group.position.clone(), q: o.group.quaternion.clone() };
      o.group.position.x -= d[0]; o.group.position.y -= d[1]; o.group.position.z -= d[2];
    }
  }
  pop(id) { (this.pops ||= new Map()).set(id, 0); }
  tickMotion(dt) {
    let busy = false;
    for (const o of this.objects.values()) {
      if (!o.to) continue;
      const a = 1 - Math.exp(-dt * 20);
      o.group.position.lerp(o.to.p, a); o.group.quaternion.slerp(o.to.q, a);
      if (o.group.position.distanceToSquared(o.to.p) < 0.002 && o.group.quaternion.angleTo(o.to.q) < 0.004) { o.group.position.copy(o.to.p); o.group.quaternion.copy(o.to.q); o.to = null; } else busy = true;
    }
    if (this.pops) for (const [id, t] of this.pops) {
      const g = this.objects.get(id)?.group, u = Math.min(1, t + dt * 5.5);
      g?.scale.setScalar(u >= 1 ? 1 : 1 - 0.32 * Math.exp(-5 * u) * Math.cos(9 * u));
      if (u >= 1 || !g) this.pops.delete(id); else this.pops.set(id, u);
    }
    return busy;
  }

  // Hide pieces from view (and from the mouse) without touching the design.
  setHidden(ids) {
    this.hidden = ids;
    for (const [id, o] of this.objects) o.group.visible = !ids.has(id);
  }

  // Schematic view: parts become ghosts, pulleys just their rim, strings thick and on top of everything,
  // each in its own colour, so what is connected to what reads at a glance.
  setSchema(on) {
    this.schema = on;
    this.sun.castShadow = !on;
    this.applySchema();
    for (const l of this.stringLines.values()) { l.material.depthTest = !on; l.material.needsUpdate = true; l.userData.xray.visible = !on; }
  }

  applySchema() {
    const on = !!this.schema;
    for (const o of this.objects.values()) {
      o.group.traverse((m) => {
        if (!m.isMesh) return;
        const mat = m.material;
        if (m.userData.base === undefined) m.userData.base = { transparent: mat.transparent, opacity: mat.opacity, depthWrite: mat.depthWrite, cast: m.castShadow };
        const b = m.userData.base;
        if (o.kind === 'pin') return;
        if (o.kind === 'pulley' && !m.userData.keep) { m.visible = !on; return; }
        mat.transparent = on ? true : b.transparent;
        mat.opacity = on ? (o.kind === 'part' ? 0.3 : 0.35) : b.opacity;
        mat.depthWrite = on ? false : b.depthWrite;
        m.castShadow = on ? false : b.cast;
        mat.needsUpdate = true;
      });
    }
  }

  placePart(g, p) {
    const pose = partPose(p);
    g.position.set(...pose.pos);
    setQuat(g, pose.quat);
  }

  // Pins/pulleys/winches ride on the front-most part they touch (so they follow it in the simulation).
  carrierFor(item) {
    if (item.kind === 'pinmem') {
      const mem = pinMembers(this.doc, item.pin).filter((m) => m.kind === 'part');
      return mem.length ? mem[mem.length - 1].part : null;
    }
    const mt = mountOf(this.doc, item);
    return mt.kind === 'part' ? mt.part : null;
  }

  // Put obj (already oriented for the world) at a world position, riding on carrier if there is one.
  attach(obj, carrier, worldPos) {
    obj.position.set(worldPos.x, worldPos.y, worldPos.z);
    if (carrier) this.objects.get(carrier.id).group.attach(obj);
    else this.world.add(obj);
  }

  makePin(pin) {
    const lo = Math.min(pin.lo, pin.hi), hi = Math.max(pin.lo, pin.hi);
    const { g, mat } = this.pinMesh(pin, (hi - lo) * LAYER + BEAM_W + 1.2);
    setQuat(g, famQuat(fam(pin)));
    const carrier = this.carrierFor({ kind: 'pinmem', pin });
    this.attach(g, carrier, toWorld(fam(pin), pin.x, pin.z, (lo + hi) / 2));
    return { group: g, mat };
  }
  pinMesh(pin, len) {
    const g = new THREE.Group();
    const color = pin.type === 'weld' ? 0xb3261e : pin.type === 'servo' ? 0x1e5bd6 : 0x6d737c;
    const mat = new THREE.MeshStandardMaterial(pin.type === 'hinge' ? { color: 0xaab1bb, roughness: 0.28, metalness: 0.9 } : { color, roughness: 0.38 });
    const shaft = new THREE.Mesh(pin.type === 'weld' ? box(HOLE_R * 1.3, len, HOLE_R * 1.3) : rod(HOLE_R * 0.92, HOLE_R * 0.92, len, 20), mat);
    if (pin.type === 'weld') shaft.rotation.y = Math.PI / 4;
    shaft.castShadow = true;
    const head = new THREE.Mesh(rod(HOLE_R * 1.25, HOLE_R * 1.25, 1.0, 24), mat);
    head.position.y = -len / 2;
    g.add(shaft, head);
    if (pin.type === 'servo') {
      const body = new THREE.Mesh(box(14, 6, 10), new THREE.MeshStandardMaterial({ color: 0x1e5bd6, roughness: 0.6 }));
      body.position.set(0, -len / 2 - 3.5, 0);
      body.castShadow = true;
      g.add(body);
    }
    g.traverse((o) => { if (o.isMesh) o.userData = { id: pin.id, kind: 'pin' }; });
    return { g, mat };
  }

  placeWheel(g, item) { const p = wheelWorld(item); g.position.set(p.x, p.y, p.z); setQuat(g, famQuat(fam(item), 0, item.dir || 1)); }
  // A string as something solid, for holograms and pictures.
  ropeMesh(pts, r, mat) {
    const g = new THREE.Group(), up = new THREE.Vector3(0, 1, 0);
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = new THREE.Vector3(...pts[i]), d = new THREE.Vector3(...pts[i + 1]).sub(a), L = d.length();
      if (L < 0.01) continue;
      const m = new THREE.Mesh(rod(1, 1, 1, 8), mat);
      m.scale.set(r, L, r);
      m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(up, d.divideScalar(L));
      g.add(m);
    }
    return g;
  }
  makeWheel(item, kind) {
    const g = this.wheelMesh(item, kind);
    if (g.userData.box && mountOf(this.doc, item).shaft) g.remove(g.userData.box); // the motor is the one behind it
    setQuat(g, famQuat(fam(item), 0, item.dir || 1));
    const carrier = this.carrierFor(item);
    this.attach(g, carrier, wheelWorld(item));
    return { group: g, mat: g.userData.mat };
  }
  // The turning part of a pulley of radius r (where the string runs), its axle along y.
  pulleyGeometry(r) {
    const h = 2, R = r - 0.1, deep = r - CORD_R - 0.1, inner = r >= 10 ? r * 0.74 : r >= 6 ? r * 0.66 : HOLE_R + 0.7, hub = HOLE_R + 0.8;
    const face = (k, at, hr) => { const s = new THREE.Shape().absarc(0, 0, inner + 0.1, 0, Math.PI * 2); for (let i = 0; i < k; i++) { const a = (i / k) * Math.PI * 2; s.holes.push(new THREE.Path().absarc(Math.cos(a) * at, Math.sin(a) * at, hr, 0, Math.PI * 2, true)); } return s; };
    return {
      rim: once(`pulley rim ${r}`, () => {
        const line = [[inner, -h], [R - 0.4, -h], [R, -h + 0.4], [R, -h + 1.1], [deep, -CORD_R], [deep, CORD_R], [R, h - 1.1], [R, h - 0.4], [R - 0.4, h], [inner, h], [inner, -h]].map(([x, y]) => new THREE.Vector2(x, y));
        const ring = mergeGeometries(line.slice(1).map((p, i) => new THREE.LatheGeometry([line[i], p], 48))); // edges stay sharp, the round is smooth
        if (r >= 10) return ring;
        // too small for holes: three dimples show it turning
        return mergeGeometries([ring, ...[0, 1, 2].map((i) => new THREE.CylinderGeometry(0.42, 0.42, 2 * h + 0.5, 10).translate((inner + R) / 2, 0, 0).rotateY((i / 3) * Math.PI * 2))]);
      }),
      web: once(`pulley web ${r}`, () => new THREE.ExtrudeGeometry(r >= 10 ? face(r >= 16 ? 6 : 5, (inner + hub) / 2, (inner - hub) * 0.36) : face(0), { depth: h * 1.1, bevelEnabled: false, curveSegments: 24 }).translate(0, 0, -h * 0.55).rotateX(Math.PI / 2)),
      hub: once('pulley hub', () => new THREE.CylinderGeometry(hub, hub, 2 * h + 0.8, 24)),
    };
  }
  wheelMesh(item, kind) {
    const g = new THREE.Group();
    const r = item.r;
    const w = BEAM_W - 0.8;
    if (kind === 'pulley') {
      // a grooved wheel on a bearing, held by a bolt: the groove is shallow, so a string in it stands out
      // and is seen from the side too, and what is on its face shows it turning
      const q = this.pulleyGeometry(r), std = (color, roughness, metalness = 0) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
      const mat = std('#eef1f5', 0.26), steel = std('#aab2bd', 0.25, 0.9), dark = std('#59616d', 0.5), spin = new THREE.Group();
      const rim = new THREE.Mesh(q.rim, mat);
      rim.userData.keep = true;
      q.web.userData.hit ||= new THREE.CylinderGeometry(r + 1.2, r + 1.2, w, 32); // aimed at as a whole disc, holes and groove included
      spin.add(rim, new Solid(q.web, dark), new THREE.Mesh(q.hub, steel));
      const axle = new THREE.Mesh(rod(HOLE_R * 0.9, HOLE_R * 0.9, w + LAYER - 1, 16), steel), bolt = new THREE.Mesh(rod(1.9, 1.9, 1.2, 6), std('#ff9f1c', 0.4));
      axle.position.y = LAYER / 2; bolt.position.y = -w / 2 - 0.2;
      g.add(spin, axle, bolt);
      g.userData.mat = mat; g.userData.spin = spin;
    } else {
      const mat = new THREE.MeshStandardMaterial({ color: 0x30343b, roughness: 0.5 });
      const drum = new THREE.Mesh(rod(r, r, w, 32), mat), spin = new THREE.Group();
      const cap = new THREE.Mesh(rod(r * 0.55, r * 0.55, w + 0.4, 6), new THREE.MeshStandardMaterial({ color: 0xff9f1c, roughness: 0.4 }));
      spin.add(drum, cap); g.userData.spin = spin;
      const box = new Solid(soft(r * 2.6, LAYER - 1, r * 2.6, 0.7), new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.45 }));
      box.position.y = LAYER;
      // two marks near the rim show it turning
      for (const k of [1, -1]) { const m = new THREE.Mesh(rod(1.1, 1.1, w + 0.5, 10), cap.material); m.position.x = k * r * 0.78; spin.add(m); }
      g.add(spin, box); g.userData.box = box;
      g.userData.mat = mat;
    }
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.userData = { ...o.userData, id: item.id, kind }; } });
    return g;
  }

  // ---------------------------------------------------------------- strings
  // paths: Map stringId -> array of [x,y,z] in mm (from the physics), or null to use straight anchor lines
  syncStrings(paths, tensions = {}, sim = null) {
    const doc = this.doc;
    const seen = new Set();
    for (const s of doc.strings) {
      seen.add(s.id);
      let pts = paths?.get(s.id);
      if (!pts) pts = (s.loop && beltRoute(doc, s)?.pts) || s.anchors.map((a) => anchorPos(doc, a)).filter(Boolean).map((p) => [p.x, p.y, p.z]);
      if (pts.length < 2) continue;
      let line = this.stringLines.get(s.id);
      if (!line) {
        const mat = new LineMaterial({ linewidth: 3.2, worldUnits: false, dashed: false, dashSize: 3, gapSize: 2.5 });
        mat.resolution.set(this.size.w, this.size.h);
        line = new Line2(new LineGeometry(), mat);
        line.userData = { id: s.id, kind: 'string' };
        line.renderOrder = 3;
        // the same string drawn faintly through beams and pulleys, so its whole route stays readable
        const xmat = new LineMaterial({ linewidth: 2, worldUnits: false, dashed: false, dashSize: 3, gapSize: 2.5, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false });
        xmat.resolution.set(this.size.w, this.size.h);
        const xray = new Line2(line.geometry, xmat);
        xray.renderOrder = 2;
        line.userData.xray = xray;
        this.overlay.add(xray, line);
        this.stringLines.set(s.id, line);
      }
      const xray = line.userData.xray;
      const drawn = s.kind === 'elastic' ? (pts.loose ? curls(pts) : zigzag(pts, line.userData)) : pts;
      const flat = drawn.flat();
      if (line.geometry.attributes.instanceStart?.count !== drawn.length - 1) {
        line.geometry.dispose();
        line.geometry = new LineGeometry();
        xray.geometry = line.geometry;
      }
      line.geometry.setPositions(flat);
      line.computeLineDistances();
      const T = tensions[s.id];
      const style = stringStyle(s, T, sim, stringColor(doc, s), this.schema);
      for (const l of [line, xray]) {
        l.material.color.set(style.color);
        if (l.material.dashed !== style.dashed) { l.material.dashed = style.dashed; l.material.needsUpdate = true; }
      }
      line.material.linewidth = this.selectedId === s.id || this.hoverString === s.id ? style.width + 2.5 : style.width;
      line.material.depthTest = !this.schema;
      xray.visible = !this.schema;
      xray.material.linewidth = Math.max(1.5, style.width * 0.6);
      line.userData.pts = pts;
      if (isRod(s)) { this.dressRod(s, line, pts, sim); continue; }
      line.userData.rod?.remove(); line.userData.rod = null;
      this.updateMarks(s, line, pts, style.color, T, sim);
      this.turnPulleys(s, line, pts, sim);
      line.visible = this.muted !== s.id;
      const cord = this.fp && !this.schema;
      if (!line.visible || cord) for (const o of [xray, ...['marks', 'arrow', 'dots', 'slide'].map((k) => line.userData[k])]) if (o) o.visible = false;
      if (cord) { this.dressCord(s, line, pts, T, sim); line.visible = false; }
      else if (line.userData.cord) line.userData.cord.visible = false;
    }
    for (const [id, l] of this.stringLines) if (!seen.has(id)) { l.removeFromParent(); l.geometry.dispose(); l.userData.cord?.remove(); l.userData.rod?.remove(); l.userData.xray.removeFromParent(); l.userData.marks?.removeFromParent(); l.userData.arrow?.removeFromParent(); l.userData.dots?.removeFromParent(); l.userData.slide?.removeFromParent(); l.geometry.dispose(); this.stringLines.delete(id); }
  }

  // A spring or a piston: a solid thing, bolted at both ends. The line is only what you aim at, and what
  // the drawing of the strings alone shows.
  dressRod(s, line, pts, sim) {
    const ud = line.userData, L = lengthOf(pts);
    if (ud.rod?.kind !== s.kind) { ud.rod?.remove(); ud.rod = new Rod(this.overlay, s.kind); }
    ud.cord?.remove(); ud.cord = null;
    for (const k of ['marks', 'arrow', 'dots', 'slide']) if (ud[k]) ud[k].visible = false;
    if (!sim || !ud.whole) ud.whole = L;
    line.visible = this.schema && this.muted !== s.id; ud.xray.visible = false;
    ud.rod.visible = !this.schema && this.muted !== s.id;
    if (ud.rod.visible) { ud.rod.lay(pts[0], pts[pts.length - 1], ud.whole, s.anchors.map((a) => this.footAt(footOf(this.doc, a)))); ud.rod.glow(this.selectedId === s.id || this.hoverString === s.id); }
  }
  footAt(f) {
    if (!f?.part) return f?.at;
    const o = this.objects.get(f.part)?.group;
    if (!o) return null;
    o.updateMatrixWorld();
    return o.localToWorld(new THREE.Vector3(...f.at)).toArray();
  }
  // The one you are about to place; `loose` while its other end only follows you.
  showRod(kind, pts, feet, loose = false) {
    this.showRoute(null);
    const r = this.rodDraft?.kind === kind ? this.rodDraft : (this.rodDraft?.remove(), this.rodDraft = new Rod(this.overlay, kind, new THREE.MeshStandardMaterial({ color: RODS[kind].color, roughness: 0.4, transparent: true, depthWrite: false })));
    r.main.opacity = loose ? 0.4 : 0.75;
    r.visible = pts?.length > 1;
    if (r.visible) r.lay(pts[0], pts[pts.length - 1], lengthOf(pts), feet.map((f) => this.footAt(f)));
  }

  // In the world a string is a cord (cord.js): wound on the drum of its winch, round where it bends,
  // hanging in a curve when it is loose. When it finds another way all of a sudden, it gets there in a moment
  // instead of jumping.
  dressCord(s, line, pts, T, sim) {
    const ud = line.userData, doc = this.doc, spring = s.kind === 'elastic', v = new THREE.Vector3(), q = new THREE.Quaternion();
    const cord = (ud.cord ||= new Cord(this.overlay, { plain: spring })), look = (ud.look ||= {});
    cord.visible = line.visible;
    if (!cord.visible) return;
    const x = T === undefined || !sim ? 0 : Math.min(1, T / (s.fmaxRef || 10)), hot = Math.max(0, (x - 0.55) / 0.45);
    cord.material.color.set(stringColor(doc, s)).lerp(HOT, hot * hot);
    cord.material.emissive.set(this.selectedId === s.id || this.hoverString === s.id ? 0x4a4a4a : 0x000000);
    const L = lengthOf(pts);
    if (!sim || !look.whole) look.whole = L;
    let path = pts, from = 0;
    for (const end of [0, 1]) {
      const a = s.anchors[end ? s.anchors.length - 1 : 0], w = a?.t === 'winch' && doc.winches.find((o) => o.id === a.id), o = w && this.objects.get(w.id)?.group;
      if (!o) continue;
      const c = o.getWorldPosition(v).toArray(), n = new THREE.Vector3(0, -1, 0).applyQuaternion(o.getWorldQuaternion(q)).toArray(), r = w.r + CORD_R * 0.8;
      const wound = Math.max(0.6, Math.min(5, 1.6 + (sim ? (look.whole - L) / (2 * Math.PI * r) : 0)));
      if (end) path = reelOn([...path].reverse(), c, n, r, s.wind === -1 ? 1 : -1, wound).reverse(); else { path = reelOn(path, c, n, r, s.wind === -1 ? 1 : -1, wound); from = 1; }
    }
    if (s.loop) { const p = pts.slip ?? 0, r = pts.round || 1; look.slid = sim && look.was !== undefined ? (look.slid || 0) + (p - look.was - Math.round((p - look.was) / r) * r) : 0; look.was = sim ? p : undefined; }
    let way = this.settleCord(look, ease(path, pts.loose), sim);
    if (spring) {
      const turns = look.whole / 2.6;
      if (pts.loose) way = coil(way, turns);
      else { const out = [path[0]]; for (let i = 1; i < path.length; i++) { const l = lengthOf([path[i - 1], path[i]]); if (l > 5) out.push(...coil([path[i - 1], path[i]], Math.max(2, Math.round((turns * l) / L))).slice(1)); else out.push(path[i]); } way = out; }
    }
    cord.lay(way, { radius: spring ? 0.34 : CORD_R, from: s.loop ? -look.slid : from ? -lengthOf(way) : 0 });
  }
  settleCord(look, way, sim) {
    const N = 40, at = [0]; for (let i = 1; i < way.length; i++) at.push(at[i - 1] + Math.hypot(way[i][0] - way[i - 1][0], way[i][1] - way[i - 1][1], way[i][2] - way[i - 1][2]));
    const L = at[at.length - 1] || 1, now = new Float32Array(3 * (N + 1)), t = performance.now();
    for (let i = 0, k = 1; i <= N; i++) { const s = (L * i) / N; while (k < way.length - 1 && at[k] < s) k++; const f = Math.min(1, (s - at[k - 1]) / (at[k] - at[k - 1] || 1)); for (let c = 0; c < 3; c++) now[3 * i + c] = way[k - 1][c] + (way[k][c] - way[k - 1][c]) * f; }
    const was = look.at, off = look.off, dt = t - (look.t || 0), sum = (a, b, i) => Math.hypot(a[3 * i] - b[3 * i], a[3 * i + 1] - b[3 * i + 1], a[3 * i + 2] - b[3 * i + 2]);
    look.at = now; look.t = t;
    if (!sim || !was || dt > 250) { look.off = null; return way; }
    let jump = 0; for (let i = 1; i < N; i++) jump = Math.max(jump, sum(now, was, i));
    if (off) { const k = Math.exp(-dt / 70); for (let i = 0; i < off.length; i++) off[i] *= k; }
    if (jump > 2.5 + 2.5 * Math.max(sum(now, was, 0), sum(now, was, N))) { // it went another way: start from where it was seen
      const o = (look.off = off || new Float32Array(3 * (N + 1)));
      for (let i = 0; i <= N; i++) for (let c = 0; c < 3; c++) o[3 * i + c] += was[3 * i + c] - now[3 * i + c];
    }
    const o = look.off;
    if (!o) return way;
    if (o.every((v) => Math.abs(v) < 0.05)) { look.off = null; return way; }
    return way.map((p, i) => { const f = (at[i] / L) * N, k = Math.min(N - 1, Math.floor(f)), g = f - k, e = Math.min(1, 6 * Math.min(at[i], L - at[i]) / L); return p.map((v, c) => v + e * (o[3 * k + c] * (1 - g) + o[3 * k + 3 + c] * g)); });
  }

  // The way a string is about to run, before you click: `pts` in mm, drawn like a real one. With
  // `loose` its last stretch is only following you. null takes it away.
  showRoute(pts, color, loose = false) {
    if (this.rodDraft) this.rodDraft.visible = false;
    const make = () => [[3.8, 1, true], [2.2, 0.55, false]].map(([linewidth, opacity, depthTest]) => {
      const l = new Line2(new LineGeometry(), new LineMaterial({ linewidth, worldUnits: false, dashSize: 3, gapSize: 2.5, transparent: true, opacity, depthTest, depthWrite: false }));
      l.material.resolution.set(this.size.w, this.size.h);
      l.renderOrder = 12; l.frustumCulled = false; l.raycast = () => {};
      this.overlay.add(l);
      return l;
    });
    this.routes ||= [make(), make()];
    if (this.fp) { // held in your hand: what is laid already, and the end that hangs from you to it
      this.drafts ||= [new Cord(this.overlay, { opacity: 0.92 }), new Cord(this.overlay, { opacity: 0.75 })];
      const n = pts?.length || 0, laid = loose ? pts?.slice(0, n - 1) : pts;
      for (const [k, on] of [[0, laid?.length > 1], [1, loose && n > 1]]) { this.drafts[k].visible = !!on; if (on) this.drafts[k].material.color.set(color); }
      if (laid?.length > 1) this.drafts[0].lay(ease(laid, false));
      if (loose && n > 1) {
        const [a, b] = [pts[n - 2], pts[n - 1]], L = lengthOf([a, b]), sag = Math.min(12, L * 0.14), hang = [];
        for (let i = 0; i <= 14; i++) { const t = i / 14, p = a.map((v, c) => v + (b[c] - v) * t); p[2] = Math.max(Math.min(FLOOR.z + CORD_R, p[2]), p[2] - 4 * sag * t * (1 - t)); hang.push(p); }
        this.drafts[1].lay(hang);
      }
    } else if (this.drafts) for (const d of this.drafts) d.visible = false;
    const cut = loose ? (pts?.length || 0) - 1 : pts?.length || 0;
    [pts?.slice(0, cut), loose ? pts?.slice(cut - 1) : null].forEach((list, k) => {
      for (const l of this.routes[k]) {
        l.visible = !!list && list.length > 1;
        if (!l.visible) continue;
        if (this.fp) { l.visible = l.material.depthTest === false && !k; if (!l.visible) continue; } // only where something hides it
        if (l.geometry.attributes.instanceStart?.count !== list.length - 1) { l.geometry.dispose(); l.geometry = new LineGeometry(); }
        l.geometry.setPositions(list.flat());
        l.material.color.set(color);
        l.material.resolution.set(this.size.w, this.size.h);
        if (k) { l.computeLineDistances(); if (!l.material.dashed) { l.material.dashed = true; l.material.needsUpdate = true; } }
      }
    });
  }

  // Direction marks: small arrowheads fixed on the string material, every few millimetres from the end
  // tied to the mechanism, pointing towards the winch. When the winch reels in they ride along the
  // string towards it and disappear into the drum, so you see which way the string slides.
  // In the simulation an arrow on the tied end shows the pull on that part.
  updateMarks(s, line, pts, color, T, sim) {
    const winchAtStart = s.anchors[0]?.t === 'winch';
    const winchAtEnd = s.anchors[s.anchors.length - 1]?.t === 'winch';
    let marks = line.userData.marks;
    this.updateSliding(s, line, pts, sim, !winchAtStart && !winchAtEnd && s.kind !== 'elastic' && s.anchors.length > 2);
    if (!winchAtStart && !winchAtEnd) { if (marks) marks.visible = false; if (line.userData.arrow) line.userData.arrow.visible = false; return; }
    const path = winchAtStart ? pts : [...pts].reverse(); // from the winch to the tied end
    if (!marks) {
      const geo = once('mark', () => new THREE.ConeGeometry(0.95, 2.6, 10));
      const mat = new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true });
      marks = new THREE.InstancedMesh(geo, mat, 160);
      marks.renderOrder = 5;
      marks.frustumCulled = false;
      marks.raycast = () => {};
      this.overlay.add(marks);
      line.userData.marks = marks;
    }
    marks.visible = true;
    marks.material.color.set(color);
    // arclength measured from the tied end
    const seg = [];
    let total = 0;
    for (let i = path.length - 1; i > 0; i--) {
      const a = path[i], b = path[i - 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      seg.push({ a, b, L, s0: total });
      total += L;
    }
    const spacing = 7, m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3();
    let n = 0, k = 0;
    for (let dist = spacing * 0.6; dist < total - 4 && n < 160; dist += spacing) {
      while (k < seg.length - 1 && dist > seg[k].s0 + seg[k].L) k++;
      const g = seg[k];
      if (!g || g.L < 1e-6) continue;
      const t = (dist - g.s0) / g.L;
      d.set(g.b[0] - g.a[0], g.b[1] - g.a[1], g.b[2] - g.a[2]).normalize().multiplyScalar(s.wind === -1 ? -1 : 1); // the way the string slides as the drum turns
      q.setFromUnitVectors(up, d);
      m.compose(new THREE.Vector3(g.a[0] + (g.b[0] - g.a[0]) * t, g.a[1] + (g.b[1] - g.a[1]) * t, g.a[2] + (g.b[2] - g.a[2]) * t), q, new THREE.Vector3(1, 1, 1));
      marks.setMatrixAt(n++, m);
    }
    marks.count = n;
    marks.instanceMatrix.needsUpdate = true;

    // pull on the tied end
    let arrow = line.userData.arrow;
    const show = sim && T > 0.005 && path.length >= 2;
    if (!show) { if (arrow) arrow.visible = false; return; }
    if (!arrow) {
      arrow = new THREE.ArrowHelper(new THREE.Vector3(1, 0, 0), new THREE.Vector3(), 10, color, 4, 3);
      arrow.traverse((o) => { if (o.material) { o.material.depthTest = false; o.material.transparent = true; } o.renderOrder = 6; o.raycast = () => {}; });
      this.overlay.add(arrow);
      line.userData.arrow = arrow;
    }
    arrow.visible = true;
    const end = path[path.length - 1], prev = path[path.length - 2];
    d.set(prev[0] - end[0], prev[1] - end[1], prev[2] - end[2]).normalize();
    arrow.position.set(end[0], end[1], end[2]);
    arrow.setDirection(d);
    const len = 6 + Math.min(1, T / (s.fmaxRef || 10)) * 26;
    arrow.setLength(len, 4.5, 3.2);
    arrow.setColor(color);
  }

  // A pulley turns as its string runs over it, the drum of a winch as it reels in.
  turnPulleys(s, line, pts, sim) {
    const ud = line.userData, tip = s.anchors[s.anchors.length - 1], drum = [s.anchors[0], tip].find((a) => a?.t === 'winch');
    if (!sim) { ud.ran = null; for (const id of s.anchors.flatMap((a) => [a.id, a.id2])) { const g = id !== undefined && this.objects.get(id)?.group.userData.spin; if (g) g.rotation.y = 0; } return; }
    if (s.loop || (!drum && !pts.over?.length)) { ud.ran = null; return; }
    const acc = [0], back = drum === s.anchors[0]; // measured from an end that is tied, where nothing slides
    for (let i = 1; i < pts.length; i++) acc.push(acc[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
    const total = acc[acc.length - 1], now = new Map(), v = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), q = new THREE.Quaternion();
    const roll = (id, at, i, run) => {
      if (sim.meta.pulleys[id]?.body) return; // it turns by itself: see applySimPose // `run` mm of string have gone by, forwards along the path
      const o = this.objects.get(id)?.group, spin = o?.userData.spin;
      if (!spin) return;
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], r = Math.max(2, this.doc.pulleys.find((w) => w.id === id)?.r || 8);
      o.getWorldPosition(c); n.set(0, 1, 0).applyQuaternion(o.getWorldQuaternion(q));
      const side = v.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(c.sub(new THREE.Vector3(...at))).dot(n);
      spin.rotation.y += (Math.sign(side) * run) / r;
    };
    (pts.over || []).forEach((id, j) => {
      const i = pts.wraps[j], u = back ? total - acc[i] : acc[i], was = ud.ran?.at.get(id);
      now.set(id, u);
      if (was !== undefined && Math.abs(u - was) < 25) roll(id, pts[i], i, back ? u - was : was - u);
    });
    if (drum && !sim.meta.pulleys[drum.id]?.body && ud.ran && Math.abs(total - ud.ran.total) < 25) { const g = this.objects.get(drum.id)?.group.userData.spin; if (g) g.rotation.y += ((ud.ran.total - total) / (this.doc.winches.find((w) => w.id === drum.id)?.r || 8)) * (s.wind === -1 ? 1 : -1); }
    ud.ran = { at: now, total };
  }

  // Strings tied at both ends (the coupling cords) slide over their pulleys as the joints turn.
  // Dots fixed on the cord material, counted from its first end, ride along with it; in the
  // simulation a big arrow on each pulley shows which way the cord is running over it right now.
  updateSliding(s, line, pts, sim, on) {
    const ud = line.userData;
    if (!on) { if (ud.dots) ud.dots.visible = false; if (ud.slide) ud.slide.visible = false; return; }
    const color = stringColor(this.doc, s);
    const mk = (geo, max, order) => {
      const mesh = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true }), max);
      mesh.renderOrder = order; mesh.frustumCulled = false; mesh.raycast = () => {};
      this.overlay.add(mesh);
      return mesh;
    };
    if (!ud.dots) ud.dots = mk(once('dot', () => new THREE.SphereGeometry(1.1, 10, 8)), 200, 5);
    if (!ud.slide) ud.slide = mk(once('slide', () => new THREE.ConeGeometry(2.5, 6.5, 14)), 16, 7);
    ud.dots.visible = true;
    ud.dots.material.color.set(color);
    ud.slide.material.color.set(color);
    // cumulative arclength from the first end
    const acc = [0];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      acc.push(acc[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]));
    }
    const total = acc[acc.length - 1];
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), d = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1), at = new THREE.Vector3();
    let n = 0, k = 1;
    for (let dist = 3; dist < total - 2 && n < 200; dist += 6) {
      while (k < pts.length - 1 && acc[k] < dist) k++;
      const a = pts[k - 1], b = pts[k], L = acc[k] - acc[k - 1];
      if (L < 1e-6) continue;
      const t = (dist - acc[k - 1]) / L;
      m.compose(at.set(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t), q.identity(), one);
      ud.dots.setMatrixAt(n++, m);
    }
    ud.dots.count = n;
    ud.dots.instanceMatrix.needsUpdate = true;

    // sliding over each pulley: how fast the arclength from the first end to the pulley changes
    const wraps = pts.wraps || [];
    const now = sim ? sim.time : null;
    const prev = ud.slidePrev;
    const vel = (ud.slideVel ||= []);
    const seen = (ud.slideSeen ||= []); // last direction and when it was last seen moving
    const wall = performance.now();
    if (!sim) { vel.length = 0; seen.length = 0; }
    if (sim && prev && prev.n === wraps.length && now > prev.time) {
      const dt = now - prev.time;
      wraps.forEach((wi, j) => {
        const v = (acc[wi] - prev.s[j]) / dt; // mm/s, > 0: the cord runs towards its first end
        vel[j] = (vel[j] ?? 0) * 0.7 + v * 0.3;
        if (Math.abs(vel[j]) > 0.3) seen[j] = { sign: vel[j] > 0 ? -1 : 1, at: wall, speed: Math.abs(vel[j]) };
      });
    }
    if (sim && (!prev || now !== prev.time)) ud.slidePrev = { time: now, n: wraps.length, s: wraps.map((wi) => acc[wi]) };
    if (!sim) ud.slidePrev = null;
    // keep each arrow up for a moment after the cord stops, so a quick move can still be read
    let c = 0;
    wraps.forEach((wi, j) => {
      const sj = seen[j];
      if (!sj || wall - sj.at > 1500 || wi < 1 || wi >= pts.length - 1) return;
      const a = pts[wi - 1], b = pts[wi + 1], p = pts[wi];
      d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize().multiplyScalar(sj.sign);
      q.setFromUnitVectors(up, d);
      const sc = 1 + Math.min(1, sj.speed / 30) * 0.5;
      // sit just ahead of the arc middle, on the way the cord is going
      m.compose(at.set(p[0] + d.x * 2.5, p[1] + d.y * 2.5, p[2] + d.z * 2.5), q, new THREE.Vector3(sc, sc, sc));
      ud.slide.setMatrixAt(c++, m);
    });
    ud.slide.count = c;
    ud.slide.visible = c > 0;
    ud.slide.instanceMatrix.needsUpdate = true;
  }

  // ---------------------------------------------------------------- simulation pose
  applySimPose(sim) {
    for (const p of this.doc.parts) {
      const pose = sim.bodyPose(p.id);
      const o = this.objects.get(p.id);
      if (!pose || !o) continue;
      o.group.position.set(pose.pos[0] * 1000, pose.pos[1] * 1000, pose.pos[2] * 1000);
      o.group.quaternion.set(pose.quat[1], pose.quat[2], pose.quat[3], pose.quat[0]);
    }
    for (const w of [...this.doc.pulleys, ...this.doc.winches]) { const a = sim.pulleyTurn(w.id), spin = this.objects.get(w.id)?.group.userData.spin; if (a !== null && spin) spin.rotation.y = -(w.dir || 1) * a; }
  }

  resetPose() {
    for (const p of this.doc.parts) { const o = this.objects.get(p.id); if (o) this.placePart(o.group, p); }
    for (const w of [...this.doc.pulleys, ...this.doc.winches]) { const spin = this.objects.get(w.id)?.group.userData.spin; if (spin) spin.rotation.y = 0; }
  }

  setHighlight(id, on, color = 0xffffff) {
    const o = this.objects.get(id);
    if (!o) {
      if (this.stringLines.has(id)) this.selectedId = on ? id : this.selectedId === id ? null : this.selectedId;
      return;
    }
    o.group.traverse((m) => {
      if (m.isMesh && m.material?.emissive && !m.userData.goo) { m.material.emissive.set(on ? color : 0x000000); m.material.emissiveIntensity = on ? 0.35 : 0; }
    });
  }

  // ---------------------------------------------------------------- labels
  setLabels(items) {
    for (const l of this.labelObjs) l.removeFromParent();
    this.labelObjs = [];
    for (const it of items) {
      const el = document.createElement('div');
      el.className = 'tag ' + (it.cls || '');
      el.textContent = it.text;
      const o = new CSS2DObject(el);
      o.position.set(...it.pos);
      this.scene.add(o);
      this.labelObjs.push(o);
    }
  }

  render() {
    if (this.camAnim) this.stepCamAnim();
    else if (!this.fp) this.controls.update();
    if (this.fp) { // what you hold is drawn last, over everything
      setThin((1.5 * Math.tan(((this.persp.fov / 2) * Math.PI) / 180)) / this.size.h);
      // while you work on strings you see them through the pieces too
      for (const [id, l] of this.stringLines) if (l.userData.cord) { l.userData.xray.visible = l.userData.cord.visible && !!(this.peek || this.selectedId === id); l.userData.xray.material.opacity = 0.4; }
      const h = this.hand;
      if (h) h.scene.environment = this.scene.environment;
      this.finish.render(this.scene, this.camera, h && (() => { const r = this.renderer; r.autoClear = false; r.clearDepth(); r.render(h.scene, h.camera); r.autoClear = true; }));
    } else this.renderer.render(this.scene, this.camera);
    this.labels.render(this.scene, this.camera);
  }

  // ---------------------------------------------------------------- picking helpers
  project(p) {
    const v = new THREE.Vector3(p.x, p.y, p.z).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.size.w, y: ((1 - v.y) / 2) * this.size.h, behind: v.z > 1 };
  }

  ray(sx, sy) {
    const rc = new THREE.Raycaster();
    rc.setFromCamera(new THREE.Vector2((sx / this.size.w) * 2 - 1, -(sy / this.size.h) * 2 + 1), this.camera);
    return rc;
  }

  // Intersection of the mouse ray with the plane y = Y.
  planePoint(sx, sy, Y) {
    return this.planeThrough(sx, sy, new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, Y, 0));
  }

  // Intersection of the mouse ray with the plane through `point` with the given normal.
  planeThrough(sx, sy, normal, point) {
    const rc = this.ray(sx, sy);
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, point);
    const out = new THREE.Vector3();
    return rc.ray.intersectPlane(plane, out) ? out : null;
  }

  // Where the mouse ray meets layer `layer` of family n, in the coordinates of that family.
  famPoint(sx, sy, n, layer) {
    const N = new THREE.Vector3(...NVEC[n]);
    const w = this.planeThrough(sx, sy, N, N.clone().multiplyScalar(layer * LAYER));
    return w ? toFam(n, w) : null;
  }

  // Unit vector from a world point towards the eye.
  toEye(p) {
    if (this.camera === this.ortho) return this.camera.getWorldDirection(new THREE.Vector3()).negate();
    return this.camera.position.clone().sub(new THREE.Vector3(p.x, p.y, p.z)).normalize();
  }
  // +1 when the eye is on the side layers of family n grow towards, seen from p; else -1.
  facing(n, p) {
    const N = NVEC[n], e = this.toEye(p);
    return e.x * N[0] + e.y * N[1] + e.z * N[2] >= 0 ? 1 : -1;
  }

  // First solid thing under the cursor (a piece or the ground), with the face normal.
  pickSurface(sx, sy) {
    const rc = this.ray(sx, sy);
    const hits = rc.intersectObjects([this.world, ...this.surfaces], true).filter((h) => h.object.isMesh && h.face && (h.object.userData.id !== undefined || h.object.userData.surface) && !this.skip?.has(h.object.userData.id) && shown(h.object));
    const h = hits[0];
    if (!h) return { ray: rc.ray, distance: Infinity };
    const normal = h.face.normal.clone().transformDirection(h.object.matrixWorld);
    return { ray: rc.ray, distance: h.distance, point: h.point, normal, id: h.object.userData.id, kind: h.object.userData.kind, surface: h.object.userData.surface };
  }

  // deep: a string counts also where it runs inside the groove of its own pulley.
  pickObject(sx, sy, deep = false) {
    const rc = this.ray(sx, sy);
    const hits = rc.intersectObjects([this.world], true).filter((h) => h.object.userData?.id !== undefined && !this.skip?.has(h.object.userData.id) && shown(h.object));
    // strings: screen distance to segments
    let best = null;
    for (const [id, line] of this.stringLines) {
      if (id === this.muted) continue;
      const pts = line.userData.pts || [];
      if (this.fp) { // up close: a string is hit when the ray passes near it and nothing is in front
        const a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Vector3(), front = hits[0]?.object.userData.id;
        const own = deep && front !== undefined && this.doc.strings.find((s) => s.id === id)?.anchors;
        const hide = !own ? 1.5 : own.some((x) => x.id === front || x.id2 === front) ? 9 : own.some((x) => x.t === 'guide' && x.part === front) ? 4 : 1.5; // inside an eyelet the ring is in front
        if (this.ends && pts.length > 1) for (const e of [pts[0], pts[pts.length - 1]]) { // its two ends are easier to catch
          a.set(...e); const dist = a.distanceTo(rc.ray.origin), d2 = rc.ray.distanceSqToPoint(a) * 0.3;
          if (d2 < 1.6 ** 2 + (dist * 0.006) ** 2 && dist < (hits[0]?.distance ?? Infinity) + 6 && (!best || d2 < best.d)) best = { d: d2, id, point: a.clone() };
        }
        for (let i = 0; i + 1 < pts.length; i++) {
          const d2 = rc.ray.distanceSqToSegment(a.set(...pts[i]), b.set(...pts[i + 1]), q);
          const dist = q.distanceTo(rc.ray.origin);
          if (d2 < 1.6 ** 2 + (dist * 0.006) ** 2 && dist < (hits[0]?.distance ?? Infinity) + hide && (!best || d2 < best.d)) best = { d: d2, id, point: q.clone() };
        }
        continue;
      }
      for (let i = 0; i + 1 < pts.length; i++) {
        const a = this.project({ x: pts[i][0], y: pts[i][1], z: pts[i][2] });
        const b = this.project({ x: pts[i + 1][0], y: pts[i + 1][1], z: pts[i + 1][2] });
        const d = segDist(sx, sy, a, b);
        if (d < 7 && (!best || d < best.d)) best = { d, id };
      }
    }
    if (best) return { id: best.id, kind: 'string', point: best.point };
    if (hits.length) return { id: hits[0].object.userData.id, kind: hits[0].object.userData.kind, point: hits[0].point, object: hits[0].object };
    return null;
  }
}

// Elastic drawn as a spring: each straight stretch gets a fixed number of coils, chosen the first
// time it is drawn, so the coils open up as the band stretches.
// An elastic lying loose: small curls all along it.
function curls(pts) {
  const out = [pts[0]];
  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], x = b[0] - a[0], y = b[1] - a[1], L = Math.hypot(x, y) || 1;
    for (const [t, e] of [[0.25, 1.4], [0.75, -1.4]]) out.push([a[0] + x * t + (-y / L) * e, a[1] + y * t + (x / L) * e, a[2] + (b[2] - a[2]) * t]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}
function zigzag(pts, store) {
  const segs = pts.length - 1;
  if (!store.coils || store.coils.length !== segs) {
    store.coils = [];
    for (let i = 0; i < segs; i++) {
      const L = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1], pts[i + 1][2] - pts[i][2]);
      store.coils.push(L > 5 ? Math.max(2, Math.round(L / 2.6)) : 0);
    }
  }
  const out = [pts[0]];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), dir = new THREE.Vector3(), n = new THREE.Vector3();
  for (let i = 0; i < segs; i++) {
    a.set(...pts[i]); b.set(...pts[i + 1]);
    const k = store.coils[i];
    if (k) {
      dir.subVectors(b, a);
      n.crossVectors(dir, new THREE.Vector3(0, 1, 0));
      if (n.lengthSq() < 1e-8) n.set(1, 0, 0);
      n.normalize().multiplyScalar(1.6);
      const lead = 0.12; // straight bit at each end
      for (let j = 0; j <= 2 * k; j++) {
        const t = lead + ((1 - 2 * lead) * j) / (2 * k);
        const side = j === 0 || j === 2 * k ? 0 : j % 2 ? 1 : -1;
        const p = a.clone().lerp(b, t).addScaledVector(n, side);
        out.push([p.x, p.y, p.z]);
      }
    }
    out.push(pts[i + 1]);
  }
  return out;
}

function segDist(px, py, a, b) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L = dx * dx + dy * dy;
  let t = L ? ((px - a.x) * dx + (py - a.y) * dy) / L : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + t * dx), py - (a.y + t * dy));
}

export const STRING_COLORS = ['#e8590c', '#1c7ed6', '#2f9e44', '#c2255c', '#7048e8', '#0c8599', '#e67700', '#5c940d', '#d6336c', '#3b5bdb'];
const HOT = new THREE.Color('#ff2a12'); // a string about to give all it has
export const stringColor = (doc, s) => STRING_COLORS[Math.max(0, doc.strings.indexOf(s)) % STRING_COLORS.length];

// Colour and width of a string: its own colour while building and in the schematic view,
// a cool-to-warm tension scale in the normal simulation view.
export function stringStyle(s, T, sim, identity, schema) {
  const base = s.kind === 'elastic' ? 3 : 3.4;
  if (T === undefined || sim === null) return { color: identity, dashed: false, width: schema ? base + 1.2 : base };
  const ref = s.fmaxRef || 10;
  const x = Math.min(1, T / ref);
  if (T < 0.005 && s.touch !== false) return { color: identity, dashed: false, width: schema ? base + 1.2 : base - 0.4 };
  if (T < 0.005) return { color: schema ? identity : '#8b919b', dashed: true, width: 2.6 };
  if (schema) return { color: identity, dashed: false, width: base + 1 + 3 * x };
  const c = new THREE.Color().setHSL(0.58 - 0.58 * x, 0.85, 0.55);
  return { color: '#' + c.getHexString(), dashed: false, width: base };
}

export { THREE };
