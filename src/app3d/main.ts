// 3D kitchen flight: three.js renderer + keyboard/mouse input around the pure core3d simulation.
// The renderer only reads simulation state; it never feeds anything back into the physics.
import * as THREE from 'three';
import { FixedStep } from '../core/physics.ts';
import { Game3, PAR } from '../core3d/game.ts';
import type { FlyInput } from '../core3d/fly.ts';
import type { Shape, Surface } from '../core3d/room.ts';
import { raycast, groundBelow } from '../core3d/room.ts';
import { v3, sub3, len3, norm3, add3, mul3 } from '../core3d/v3.ts';
import type { V3 } from '../core3d/v3.ts';

const $ = (id: string) => document.getElementById(id)!;
const canvas = $('c') as HTMLCanvasElement;

// ---------------------------------------------------------------- renderer + scene
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, logarithmicDepthBuffer: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x20252c);
const camera = new THREE.PerspectiveCamera(70, 1, 1e-4, 30);
scene.add(new THREE.HemisphereLight(0xfff6e8, 0x6b5a45, 1.4));
const sun = new THREE.DirectionalLight(0xfff1d6, 1.6); sun.position.set(6, 4, 2.5); scene.add(sun);
const bulbLight = new THREE.PointLight(0xffe2a8, 2.5, 4, 1.5); bulbLight.position.set(2.1, 1.66, 2.25); scene.add(bulbLight);

/** Speckle texture so surfaces show motion at bug scale (a flat colour gives no sense of speed at 3 cm from the camera). */
function speckle(color: number, tilePx = 0, size = 512): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const g = c.getContext('2d')!;
  const base = new THREE.Color(color);
  g.fillStyle = `#${base.getHexString()}`; g.fillRect(0, 0, size, size);
  let seed = color % 9973 + 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 9000; i++) {
    const k = 0.82 + rnd() * 0.36, col = base.clone().multiplyScalar(k);
    g.fillStyle = `#${col.getHexString()}`; const r = 0.6 + rnd() * 2.2;
    g.fillRect(rnd() * size, rnd() * size, r, r);
  }
  if (tilePx) { g.strokeStyle = 'rgba(0,0,0,0.25)'; g.lineWidth = 3; for (let x = 0; x <= size; x += tilePx) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, size); g.stroke(); g.beginPath(); g.moveTo(0, x); g.lineTo(size, x); g.stroke(); } }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const ROUGH: Record<Surface, number> = { wood: 0.7, tile: 0.45, ceramic: 0.3, glass: 0.1, paint: 0.8, metal: 0.35, fabric: 0.9, plant: 0.8 };

function buildShapes(shapes: Shape[]) {
  for (const s of shapes) {
    if (s.hidden) continue;
    let geo: THREE.BufferGeometry, sx: number, sz: number;
    const mesh = new THREE.Mesh();
    if (s.kind === 'box') {
      sx = s.max.x - s.min.x; const sy = s.max.y - s.min.y; sz = s.max.z - s.min.z;
      geo = new THREE.BoxGeometry(sx, sy, sz);
      mesh.position.set((s.min.x + s.max.x) / 2, (s.min.y + s.max.y) / 2, (s.min.z + s.max.z) / 2);
    } else {
      sx = sz = 2 * s.r;
      geo = new THREE.CylinderGeometry(s.r, s.r, s.y1 - s.y0, Math.max(16, Math.min(64, Math.round(s.r * 400))));
      mesh.position.set(s.x, (s.y0 + s.y1) / 2, s.z);
    }
    const tile = s.name === 'floor' ? 0.3 : s.name === 'splashback' ? 0.1 : 0;
    const texSpan = tile ? tile * 4 : 0.25;                          // metres covered by one texture
    const map = speckle(s.color, tile ? 128 : 0);
    map.repeat.set(Math.max(1, sx / texSpan), Math.max(1, (s.kind === 'box' ? Math.max(sz, s.max.y - s.min.y) : sz) / texSpan));
    const mat = new THREE.MeshStandardMaterial({ map, roughness: ROUGH[s.surface], metalness: s.surface === 'metal' ? 0.3 : 0 });
    if (s.emissive) { mat.emissive = new THREE.Color(s.emissive); mat.emissiveIntensity = 0.9; }
    if (s.surface === 'glass' && s.name === 'vase') { mat.transparent = true; mat.opacity = 0.75; }
    mesh.geometry = geo; mesh.material = mat;
    scene.add(mesh);
  }
}

// ---------------------------------------------------------------- the fly model (built in body lengths; scaled by L)
function buildFly() {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x5a4a32, roughness: 0.6 });
  const thorax = new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 14), new THREE.MeshStandardMaterial({ color: 0x9a7a4a, roughness: 0.5 }));
  thorax.scale.set(0.42, 0.34, 0.34); thorax.position.set(0.1, 0.02, 0);
  const abdomen = new THREE.Mesh(new THREE.SphereGeometry(0.5, 20, 14), new THREE.MeshStandardMaterial({ color: 0xc9a060, roughness: 0.5 }));
  abdomen.scale.set(0.55, 0.36, 0.38); abdomen.position.set(-0.28, -0.02, 0);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.15, 16, 12), dark); head.position.set(0.38, 0.04, 0);
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xc0201a, roughness: 0.3 });
  for (const z of [-0.1, 0.1]) { const e = new THREE.Mesh(new THREE.SphereGeometry(0.09, 12, 10), eyeMat); e.position.set(0.42, 0.07, z); g.add(e); }
  g.add(thorax, abdomen, head);
  const legMat = new THREE.MeshStandardMaterial({ color: 0x3a3024 });
  for (const x of [0.22, 0.08, -0.06]) for (const z of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 0.32, 5), legMat);
    leg.position.set(x, -0.14, z * 0.17); leg.rotation.x = z * 0.7; g.add(leg);
  }
  const wingMat = new THREE.MeshStandardMaterial({ color: 0xdfe8f0, transparent: true, opacity: 0.45, side: THREE.DoubleSide, roughness: 0.2 });
  const wingGeo = new THREE.CircleGeometry(0.5, 24); wingGeo.scale(0.36, 1, 1); wingGeo.rotateX(-Math.PI / 2); wingGeo.translate(0, 0, 0.5);
  const wings = [1, -1].map(side => {
    const pivot = new THREE.Group(); pivot.position.set(0.12, 0.13, 0);
    const w = new THREE.Mesh(wingGeo, wingMat); w.scale.z = side; pivot.add(w); g.add(pivot);
    return { pivot, side };
  });
  return { g, wings };
}

// ---------------------------------------------------------------- markers
function ring(color: number) {
  const m = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 10, 48), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85 }));
  const glow = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, depthWrite: false }));
  const grp = new THREE.Group(); grp.add(m, glow); return grp;
}

// ---------------------------------------------------------------- state
let game: Game3;
let size = 1;
let flyModel: ReturnType<typeof buildFly>;
const cpRing = ring(0xfbbf24); scene.add(cpRing);
const sugarMarks: THREE.Mesh[] = [];
const shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 24), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.35, depthWrite: false }));
shadow.rotation.x = -Math.PI / 2; scene.add(shadow);
let built = false;
let lessonUntil = 0;
let yaw = 0, pitch = 0.3, camDist = 14;           // camDist in body lengths
const camPos = new THREE.Vector3();
let running = false, paused = true;

function newGame() {
  game = new Game3(size);
  if (!built) {
    buildShapes(game.shapes);
    for (const s of game.sugar) {
      const m = new THREE.Mesh(new THREE.CircleGeometry(s.r * 0.6, 32), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }));
      m.rotation.x = -Math.PI / 2; m.position.set(s.pos.x, s.pos.y + 0.0006, s.pos.z); scene.add(m); sugarMarks.push(m);
    }
    built = true;
  }
  if (flyModel) scene.remove(flyModel.g);
  flyModel = buildFly(); scene.add(flyModel.g);
  yaw = 0; pitch = 0.3; camDist = 14;
  camPos.set(game.fly.pos.x - 0.03 * size, game.fly.pos.y + 0.01 * size, game.fly.pos.z);
  lessonUntil = 0; $('lesson').hidden = true;
  lastEvent = 0;
}

// ---------------------------------------------------------------- input
const held = new Set<string>();
let takeoffEdge = false, wingsEdge = false;
addEventListener('keydown', e => {
  if (e.code === 'Escape') { showStart(); return; }
  if (!running) return;
  if (e.code === 'Space' || e.code.startsWith('Arrow')) e.preventDefault();
  if (!held.has(e.code)) {
    if (e.code === 'Space') takeoffEdge = true;
    if (e.code === 'KeyV') wingsEdge = true;
    if (e.code === 'KeyR') { newGame(); }
  }
  held.add(e.code);
});
addEventListener('keyup', e => held.delete(e.code));
addEventListener('blur', () => held.clear());
canvas.addEventListener('click', () => { if (running && document.pointerLockElement !== canvas) canvas.requestPointerLock?.(); });
addEventListener('mousemove', e => {
  if (document.pointerLockElement !== canvas) return;
  yaw += e.movementX * 0.0025;
  pitch = Math.max(-1.2, Math.min(1.35, pitch + e.movementY * 0.0025));
});
addEventListener('wheel', e => { camDist = Math.max(5, Math.min(120, camDist * (e.deltaY > 0 ? 1.12 : 1 / 1.12))); }, { passive: true });

function readInput(): FlyInput {
  const k = (...c: string[]) => c.some(x => held.has(x)) ? 1 : 0;
  if (k('ArrowLeft')) yaw -= 0.03; if (k('ArrowRight')) yaw += 0.03;
  if (k('ArrowUp')) pitch = Math.max(-1.2, pitch - 0.02); if (k('ArrowDown')) pitch = Math.min(1.35, pitch + 0.02);
  const f = v3(Math.cos(yaw), 0, Math.sin(yaw)), r = v3(-Math.sin(yaw), 0, Math.cos(yaw));
  const fw = k('KeyW') - k('KeyS'), st = k('KeyD') - k('KeyA');
  let m = add3(mul3(f, fw), mul3(r, st)); if (len3(m) > 1) m = norm3(m);
  const up = k('Space', 'KeyE') - k('ShiftLeft', 'ShiftRight', 'KeyQ', 'KeyC');
  const inp: FlyInput = { move: v3(m.x, up, m.z), heading: f, takeoff: takeoffEdge, wings: wingsEdge };
  takeoffEdge = wingsEdge = false;
  return inp;
}

// ---------------------------------------------------------------- HUD
const fmtLen = (m: number) => (m >= 1 ? `${m.toFixed(2)} m` : m >= 0.01 ? `${(m * 100).toFixed(1)} cm` : `${(m * 1000).toFixed(1)} mm`);
let lastEvent = 0;
function hud(now: number) {
  const g = game, f = g.fly, c = g.next;
  $('h-cp').textContent = c ? `Checkpoint ${g.cp + 1} / ${g.cps.length}` : 'Done';
  $('h-goal').textContent = c ? c.name : '';
  $('h-time').textContent = `${g.t.toFixed(1)} s  (★★★ ≤ ${PAR.three} s)`;
  const burn = f.on ? f.P : f.hoverP;
  $('h-fuel').textContent = `${Math.round(100 * f.fuel / f.fuelMax)}%  ≈ ${(f.fuel / burn).toFixed(0)} s of flight`;
  const fb = $('b-fuel') as HTMLElement; fb.style.width = `${100 * f.fuel / f.fuelMax}%`; fb.style.background = f.fuel / f.fuelMax < 0.25 ? '#f87171' : '#86efac';
  $('h-power').textContent = `${(f.P / f.mass).toFixed(0)} / ${(f.Pmax / f.mass).toFixed(0)} W/kg`;
  const pb = $('b-power') as HTMLElement; pb.style.width = `${Math.min(100, 100 * f.P / f.Pmax)}%`; pb.style.background = f.limited === 'power' ? '#f87171' : '#93c5fd';
  ($('b-hover') as HTMLElement).style.left = `${Math.min(100, 100 * f.hoverP / f.Pmax)}%`;
  $('h-f').textContent = f.on ? `${f.f.toFixed(0)} Hz` : 'wings folded';
  $('h-speed').textContent = `${(f.speed * 100).toFixed(1)} cm/s · ${(f.speed / f.L).toFixed(0)} L/s`;
  $('h-re').textContent = f.Re.toFixed(0);
  $('h-alt').textContent = fmtLen(Math.max(0, f.pos.y - f.r - groundBelow(g.shapes, f.pos)));
  const st = $('status');
  let text = '', cls = '';
  if (g.onSugar) { text = f.fuel >= f.fuelMax ? `Full. Space to take off.` : `Drinking from the ${g.onSugar.name}…`; cls = 'good'; }
  else if (f.perch) { text = f.fuel > 0 ? `Sitting on the ${f.perch.shape.name}. Space to take off.` : 'Out of fuel.'; }
  else if (!f.on && f.fuel <= 0) { text = 'Out of fuel: falling!'; cls = 'warn'; }
  else if (!f.on) { text = 'Wings folded: falling. Press V to restart them.'; cls = 'warn'; }
  else if (f.limited === 'power') { text = 'Power limited: the flight muscles are at their maximum.'; cls = 'warn'; }
  else if (f.fuel / f.fuelMax < 0.25) { text = 'Fuel low. Land on sugar.'; cls = 'warn'; }
  st.textContent = text; st.className = cls;

  // newest checkpoint lesson
  for (; lastEvent < g.events.length; lastEvent++) {
    const e = g.events[lastEvent];
    if (e.kind === 'checkpoint') {
      const cp = g.cps.find(x => x.name === e.text);
      if (cp) { $('lesson').innerHTML = `<b>✓ ${cp.name}.</b> ${cp.lesson}`; $('lesson').hidden = false; lessonUntil = now + 9000; }
    }
  }
  if (lessonUntil && now > lessonUntil) { $('lesson').hidden = true; lessonUntil = 0; }

  // direction marker toward the next checkpoint
  const ar = $('arrow');
  if (c) {
    const p = new THREE.Vector3(c.pos.x, c.pos.y, c.pos.z).project(camera);
    const behind = p.z > 1;
    let x = p.x, y = p.y;
    if (behind) { x = -x; y = -y; }
    const onScreen = !behind && Math.abs(x) < 0.92 && Math.abs(y) < 0.88;
    if (!onScreen) { const s = Math.min(0.92 / Math.max(Math.abs(x), 1e-6), 0.88 / Math.max(Math.abs(y), 1e-6)); x *= s; y *= s; }
    const sx = (x + 1) / 2 * innerWidth, sy = (1 - y) / 2 * innerHeight;
    ar.style.left = `${sx}px`; ar.style.top = `${sy}px`;
    const ang = onScreen ? 90 : Math.atan2(-y, x) * 180 / Math.PI;
    (ar.firstElementChild as HTMLElement).style.transform = `rotate(${ang}deg)`;
    const d = len3(sub3(c.pos, f.pos));
    $('arrow-d').textContent = `${c.name} · ${fmtLen(d)}`;
    ar.hidden = false;
  } else ar.hidden = true;
}

// ---------------------------------------------------------------- camera
const tmpV = new THREE.Vector3();
function updateCamera(pos: V3) {
  const L = game.fly.L;
  const dir = v3(Math.cos(pitch) * Math.cos(yaw), -Math.sin(pitch), Math.cos(pitch) * Math.sin(yaw));   // camera look direction
  let d = camDist * L;
  const back = mul3(dir, -1);
  const hit = raycast(game.shapes, pos, back, d + 2 * L);
  if (hit.shape) d = Math.max(2 * L, Math.min(d, hit.t - 1.5 * L));
  const want = add3(pos, mul3(back, d));
  camPos.lerp(tmpV.set(want.x, want.y, want.z), 0.25);
  camera.position.copy(camPos);
  camera.near = Math.max(2e-5, 0.15 * L); camera.updateProjectionMatrix();
  camera.lookAt(pos.x, pos.y, pos.z);
}

// ---------------------------------------------------------------- loop
const loop = new FixedStep(1 / 480, 40);
function frame(now: number) {
  requestAnimationFrame(frame);
  if (!game) return;
  if (running && !paused) {
    const inp = readInput();
    let first = true;
    loop.advance(now, dt => { game.step(dt, first ? inp : { ...inp, takeoff: false, wings: false }); first = false; });
    if (game.status !== 'playing' && $('result').hidden) showResult();
  } else loop.last = now;
  const f = game.fly;   // 480 Hz steps are fine-grained enough that render interpolation is not needed
  const pos = f.pos;
  flyModel.g.position.set(pos.x, pos.y, pos.z);
  flyModel.g.quaternion.set(f.q.x, f.q.y, f.q.z, f.q.w);
  flyModel.g.scale.setScalar(f.L);
  // wings: shown at a slowed 30 Hz so the eye can see them (the real 275 Hz is a blur)
  const beat = f.on ? Math.sin(now / 1000 * 2 * Math.PI * 30) : 0;
  for (const w of flyModel.wings) { w.pivot.rotation.set(w.side * (f.on ? 0.9 * beat : -1.35), f.on ? 0 : w.side * -0.15, 0); }
  // blob shadow
  const gy = groundBelow(game.shapes, pos), h = pos.y - gy;
  shadow.position.set(pos.x, gy + 0.0004, pos.z); shadow.scale.setScalar(f.L * 0.5 * (1 + h / (40 * f.L)));
  (shadow.material as THREE.MeshBasicMaterial).opacity = 0.4 / (1 + h / (30 * f.L));
  // checkpoint marker
  const c = game.next;
  cpRing.visible = !!c;
  if (c) { cpRing.position.set(c.pos.x, c.pos.y, c.pos.z); cpRing.scale.setScalar(c.r); cpRing.lookAt(camera.position); }
  for (const m of sugarMarks) (m.material as THREE.MeshBasicMaterial).opacity = 0.4 + 0.25 * Math.sin(now / 300);
  updateCamera(pos);
  renderer.render(scene, camera);
  if (running) hud(now);
}

function resize() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
}
addEventListener('resize', resize); resize();

// ---------------------------------------------------------------- menus
for (const b of Array.from(document.querySelectorAll<HTMLButtonElement>('#sizes button'))) b.addEventListener('click', () => {
  size = Number(b.dataset.s); for (const o of Array.from(document.querySelectorAll('#sizes button'))) o.classList.toggle('on', o === b);
});
function showStart() {
  running = false; paused = true; document.exitPointerLock?.();
  $('start').hidden = false; $('result').hidden = true;
  for (const id of ['hud', 'keys', 'arrow', 'lesson']) $(id).hidden = true;
}
function start() {
  newGame(); running = true; paused = false;
  $('start').hidden = true; $('result').hidden = true; $('hud').hidden = false; $('keys').hidden = false;
  canvas.requestPointerLock?.();
}
function showResult() {
  const g = game;
  document.exitPointerLock?.();
  const card = $('result-card'); card.className = `card ${g.status}`;
  $('r-title').textContent = g.status === 'won' ? 'You made it to the window!' : g.fly.hoverOK ? 'Out of fuel' : 'Too big to fly';
  const s = g.stars();
  $('r-stars').textContent = g.status === 'won' ? '★'.repeat(s) + '☆'.repeat(3 - s) : '';
  $('r-lines').innerHTML = g.lines.map(l => `<p>${l}</p>`).join('') + (g.status === 'won' && s < 3 ? `<p>3 stars: finish within ${PAR.three} s.</p>` : '');
  $('result').hidden = false;
}
$('go').addEventListener('click', start);
$('again').addEventListener('click', start);
$('r-menu').addEventListener('click', e => { e.preventDefault(); showStart(); });

newGame();
requestAnimationFrame(frame);
