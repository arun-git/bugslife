import { World, EMPTY_INPUT } from '../core/world.ts';
import type { InputFrame, SpawnSurface } from '../core/world.ts';
import { SPECIES } from '../core/bug.ts';
import { exportParams, importParams } from '../core/params.ts';
import { MATERIALS } from '../core/terrain.ts';
import { CHALLENGES, ChallengeRun } from '../core/challenges.ts';
import { FixedStep, G } from '../core/physics.ts';
import { InputCollector } from '../input/collector.ts';
import { Renderer } from '../render/renderer.ts';
import { Tutorial } from './tutorial.ts';
import { CHAPTERS, LEVELS, findLevel, levelCode, nextLevel, par2, record, starsFor, unlocked } from '../campaign/campaign.ts';
import type { Progress } from '../campaign/campaign.ts';
import type { TutorialSetup } from './tutorial.ts';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const hud = document.getElementById('hud')!;
const scaleInput = document.getElementById('scale') as HTMLInputElement;
const scaleLabel = document.getElementById('scaleLabel')!;
const spawnSel = document.getElementById('spawn') as HTMLSelectElement;
const presets = document.getElementById('presets')!;
const speciesSel = document.getElementById('species') as HTMLSelectElement;
const floorSel = document.getElementById('floor') as HTMLSelectElement;
const challengeSel = document.getElementById('challenge') as HTMLSelectElement;
const chPanel = document.getElementById('challenge-panel') as HTMLDivElement;
for (const c of CHALLENGES) { const o = document.createElement('option'); o.value = c.id; o.textContent = c.title; challengeSel.appendChild(o); }

const renderer = new Renderer(canvas);
const input = new InputCollector(canvas);
const loop = new FixedStep(1 / 480, 16);

// optional deep-link: #spawn=ceiling&scale=10
const hp = new URLSearchParams(location.hash.slice(1));
let scale = Math.max(0.3, Math.min(300, Number(hp.get('scale')) || 1));
let spawn: SpawnSurface = (['floor', 'left', 'ceiling', 'right'].includes(hp.get('spawn') ?? '') ? hp.get('spawn') : 'floor') as SpawnSurface;
let speciesKey = (hp.get('species') ?? 'ant') in SPECIES ? (hp.get('species') ?? 'ant') : 'ant';
let floorKey = (hp.get('floor') ?? 'paper') in MATERIALS ? (hp.get('floor') ?? 'paper') : 'paper';
let run: ChallengeRun | null = null;                       // active challenge (null = free play)
let challengeId = hp.get('challenge') ?? '';
/** A campaign level wins over a built-in challenge of the same id (same physics; the campaign copy may differ in text). */
const findDef = (id: string) => findLevel(id)?.def ?? CHALLENGES.find(c => c.id === id);
const newWorld = () => {
  const def = findDef(challengeId);
  if (def) { run = ChallengeRun.make(def, scale); return run.world; }
  run = null;
  const w = new World(SPECIES[speciesKey], scale, spawn);
  w.segs[0].mat = MATERIALS[floorKey as keyof typeof MATERIALS];
  return w;
};
const startChallenge = (id: string) => {
  challengeId = id;
  const def = findDef(id);
  if (def) { scale = def.scale; scaleInput.value = String(Math.log10(scale)); }
  if (def) { speciesSel.value = def.species; floorSel.value = def.floor ?? 'paper'; spawnSel.value = def.spawn; }   // show what the challenge uses
  else { speciesSel.value = speciesKey; floorSel.value = floorKey; spawnSel.value = spawn; }                      // back to the free-play choices
  for (const el of [speciesSel, floorSel, spawnSel]) el.disabled = !!def;
};
{ const d0 = findDef(challengeId); if (d0) scale = d0.scale; }   // a deep-linked challenge starts at its own size
let world = newWorld();
let overlay = { forces: true, pads: true };
let timeScale = 1;
let simClock = 0, lastNow = -1;

const fmtLen = (m: number) => (m >= 1 ? `${m.toFixed(2)} m` : m >= 0.01 ? `${(m * 100).toFixed(1)} cm` : `${(m * 1000).toFixed(1)} mm`);
const fmtMass = (kg: number) => (kg >= 1 ? `${kg.toFixed(1)} kg` : kg >= 1e-3 ? `${(kg * 1e3).toFixed(1)} g` : `${(kg * 1e6).toFixed(0)} mg`);
const sci = (n: number) => (n === 0 ? '0' : n.toExponential(1));

// ---- params.json export / import (M6) ----
const paramsMsg = document.getElementById('params-msg')!;
const importFile = document.getElementById('import-file') as HTMLInputElement;
document.getElementById('export-params')!.addEventListener('click', e => {
  const def = findDef(challengeId);
  const key = def ? def.species : speciesKey, sc = scale;
  const f = exportParams(SPECIES[key], sc);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(f, null, 2) + '\n'], { type: 'application/json' }));
  a.download = `${key}${sc === 1 ? '' : `-x${sc.toPrecision(3)}`}.params.json`; a.click(); URL.revokeObjectURL(a.href);
  paramsMsg.textContent = `exported ${a.download}`; (e.currentTarget as HTMLButtonElement).blur();
});
document.getElementById('import-params')!.addEventListener('click', e => { importFile.click(); (e.currentTarget as HTMLButtonElement).blur(); });
importFile.addEventListener('change', async () => {
  const file = importFile.files?.[0]; importFile.value = '';
  if (!file) return;
  try {
    const sp = importParams(JSON.parse(await file.text()));
    const key = `file:${file.name.replace(/\.json$/i, '')}`;
    SPECIES[key] = sp;
    if (!Array.from(speciesSel.options).some(o => o.value === key)) { const o = document.createElement('option'); o.value = key; o.textContent = `${sp.name} (${file.name})`; speciesSel.appendChild(o); }
    challengeSel.value = ''; startChallenge('');
    speciesKey = key; speciesSel.value = key; setScale(1);
    paramsMsg.textContent = `loaded ${file.name}: ${sp.name}, ${fmtLen(sp.L)}, ${fmtMass(sp.mass)}`;
  } catch (err) { paramsMsg.textContent = `import failed: ${(err as Error).message}`; }
});

function reset() {
  world = newWorld();
  renderer.snapCamera(world);
  loop.acc = 0;
}
function setScale(s: number) {
  scale = Math.max(0.3, Math.min(300, s));
  scaleInput.value = String(Math.log10(scale));
  reset();
}

challengeSel.addEventListener('change', () => { startChallenge(challengeSel.value); reset(); challengeSel.blur(); });
scaleInput.addEventListener('input', () => { scale = 10 ** Number(scaleInput.value); reset(); });
speciesSel.addEventListener('change', () => { speciesKey = speciesSel.value; reset(); speciesSel.blur(); });
floorSel.addEventListener('change', () => { floorKey = floorSel.value; reset(); floorSel.blur(); });
spawnSel.addEventListener('change', () => { spawn = spawnSel.value as SpawnSurface; reset(); spawnSel.blur(); });
(document.getElementById('reset') as HTMLButtonElement).addEventListener('click', () => { reset(); });
for (const s of [1, 3, 10, 30, 100]) {
  const btn = document.createElement('button');
  btn.textContent = `×${s}`;
  btn.addEventListener('click', () => { setScale(s); btn.blur(); });
  presets.appendChild(btn);
}

function flightRows(F: typeof world.flight, b: typeof world.bug) {
  const row = (k: string, v: string) => `<div class="row"><span class="k">${k}</span><span>${v}</span></div>`;
  const perKg = (P: number) => `${(P / b.mass).toFixed(0)} W/kg`;
  let h = `<div style="margin-top:6px;color:#7dd3fc"><b>Flight</b> (V = wings ${F.on ? 'ON' : 'off'})</div>`;
  h += row('hover needs', `${F.hoverF.toFixed(0)} Hz · ${perKg(F.hoverP)}`);
  h += row('muscles supply (max)', perKg(F.Pmax));
  if (F.on) h += row('wing beat now', `${F.f.toFixed(0)} Hz · ${perKg(F.P)}`);
  h += row('fuel', `${(100 * F.fuel / F.fuelMax).toFixed(0)}% · ${F.hoverP > 0 ? (F.fuel / F.hoverP).toFixed(0) : '–'} s of hover`);
  if (!F.hoverOK) h += `<div style="color:#fca5a5">cannot hover: needs ${(F.hoverP / F.Pmax).toFixed(2)}× the available power</div>`;
  else if (F.on && F.limited === 'power') h += `<div style="color:#fbbf24">POWER-LIMITED</div>`;
  if (!F.on && F.limited === 'fuel') h += `<div style="color:#fbbf24">fuel exhausted</div>`;
  return h;
}

function senseRows(world: typeof import('../core/world.ts').World.prototype) {
  const S = world.sense, T = S.tether, b = world.bug;
  const row = (k: string, v: string) => `<div class="row"><span class="k">${k}</span><span>${v}</span></div>`;
  let h = `<div style="margin-top:6px;color:#fbbf24"><b>Senses</b></div>`;
  const recent = S.last && world.t - S.last.t < 0.5 ? S.last : null;
  h += row('antenna', recent ? `<b>${recent.mat}</b>${recent.dist > 0 ? ` · ${(recent.dist / b.L).toFixed(1)} L ahead` : ' · underfoot'}` : '–');
  if (T.active) {
    h += row('silk tension', `${(T.T * 1e3).toFixed(3)} mN · ${(100 * T.T / T.Tmax).toFixed(0)}% of ${(T.Tmax * 1e3).toFixed(2)} mN`);
    h += row('silk length', `${(T.len / b.L).toFixed(0)} L (rest ${(T.l0 / b.L).toFixed(0)} L)`);
  } else if (S.snaps.length) h += `<div style="color:#fca5a5">silk snapped at ${S.snaps[S.snaps.length - 1].weights.toFixed(1)} body weights</div>`;
  return h;
}

function updateHud() {
  const b = world.bug, t = world.tele;
  scaleLabel.textContent = `×${scale.toFixed(scale < 10 ? 2 : 0)} · ${fmtLen(b.L)}`;
  const row = (k: string, v: string) => `<div class="row"><span class="k">${k}</span><span>${v}</span></div>`;
  const F = world.flight;
  const margin = F.on ? '<span style="color:#7dd3fc">flying</span>' : t.attached === 0 ? '<span style="color:#f87171">FREE FALL</span>' : t.margin > 99 ? '&gt;99×' : `${t.margin.toFixed(1)}×`;
  hud.innerHTML =
    `<h1>${b.sp.name} · ${fmtMass(b.mass)} · weight ${sci(t.weight)} N</h1>` +
    row('pads attached', `${t.attached} / ${b.pads.length}${b.adhesionOn ? '' : ' (adhesion OFF)'}`) +
    row('grip margin (cap/load)', margin) +
    row('speed', `${(t.speed / b.L).toFixed(1)} L/s · ${(t.speed * 100).toFixed(1)} cm/s`) +
    row('Reynolds (body)', t.Re < 100 ? t.Re.toFixed(1) : t.Re.toExponential(1)) +
    row('sim time', `${world.t.toFixed(1)} s${timeScale < 1 ? ' (slow-mo)' : ''}`) +
    (b.sp.wing ? flightRows(F, b) : '') +
    senseRows(world) +
    (world.jump.charging ? row('spring charge', `${(world.jump.f * 100).toFixed(0)}%`) : '') +
    (world.jump.last ? `<div style="margin-top:6px;color:#93c5fd">last jump: v0 ${world.jump.last.v0.toFixed(2)} m/s at ${world.jump.last.angleDeg.toFixed(0)}° · ${world.jump.last.peakG.toFixed(0)} g peak${world.jump.last.slipped ? ' · <span style="color:#f87171">slipped</span>' : ''}<br>` +
      `height ${world.jump.last.landed ? fmtLen(world.jump.last.apex) : '…'} vs ${fmtLen(world.jump.last.apexVacuum)} in vacuum` +
      (world.jump.last.landed && world.jump.last.apexVacuum > 0 ? ` (${(100 * world.jump.last.apex / world.jump.last.apexVacuum).toFixed(0)}% — drag)` : '') + '</div>' : '') +
    (world.events.length ? `<div id="why">${world.explain()}</div>` : '');
}

let panelKey = '';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const starStr = (n: number, of = 3) => '★'.repeat(n) + '☆'.repeat(of - n);
let recorded: ChallengeRun | null = null;           // the run whose win was already saved
let lastResult: { stars: number; improved: boolean; best: number } | null = null;
function updateChallengePanel() {
  if (!run) { chPanel.hidden = true; panelKey = ''; return; }
  chPanel.hidden = false;
  const r = run, d = r.def;
  const lvl = mode === 'challenge' ? findLevel(d.id) : undefined;
  if (lvl && r.status === 'won' && recorded !== r) {
    recorded = r;
    const improved = record(progress, lvl, r.endT);
    if (improved) saveProgress();
    lastResult = { stars: starsFor(lvl, r.endT), improved, best: progress[d.id].best };
  }
  const secs = r.status === 'running' ? Math.ceil(r.timeLeft) : -1;
  const key = `${d.id}|${r.status}|${secs}|${Math.round(r.progress * 100)}|${mode}`;
  if (key === panelKey) return;
  panelKey = key;
  chPanel.classList.toggle('result', r.status !== 'running');
  const head = lvl ? `<span class="code">${levelCode(d.id)}</span> ${esc(d.title)}` : esc(d.title);
  let html = '';
  if (r.status === 'running') {
    html = `<h2>${head}</h2><div>${esc(d.brief)}</div>` +
      `<div class="bar"><i style="width:${Math.round(r.progress * 100)}%"></i></div>` +
      `<div class="sub"><span>${secs} s left</span>${lvl ? `<span>★★★ ≤ ${lvl.par3} s · ★★ ≤ ${par2(lvl)} s</span>` : ''}</div>`;
  } else if (r.status === 'won') {
    html = `<div class="kicker">${head}</div>`;
    if (lvl && lastResult) html += `<div class="stars">${starStr(lastResult.stars)}</div>` +
      `<h2 class="win">Done in ${r.endT.toFixed(1)} s${lastResult.improved ? ' · new best' : ''}</h2>` +
      (lastResult.stars < 3 ? `<div class="sub">${lastResult.stars === 2 ? `★★★ needs ≤ ${lvl.par3} s` : `★★ needs ≤ ${par2(lvl)} s`}</div>` : '');
    else html += `<h2 class="win">Success</h2>`;
    html += `<div class="why">${r.lines.filter(l => !(lvl && /^Time [\d.]+ s\.$/.test(l))).map(l => `<p>${esc(l)}</p>`).join('')}</div>`;
  } else {
    html = `<div class="kicker">${head}</div><h2 class="lose">${esc(r.summary)}</h2>` +
      `<div class="why lose"><b>Why it failed</b>${r.lines.map(l => `<p>${esc(l)}</p>`).join('')}</div>`;
  }
  if (r.status !== 'running') {
    const nx = lvl ? nextLevel(d.id) : CHALLENGES[CHALLENGES.indexOf(d) + 1];
    const canNext = nx && (lvl ? unlocked(progress, (nx as { def: { id: string } }).def.id) : r.status === 'won');
    html += `<div class="btns">${r.status === 'won' && canNext ? '<button id="next" class="primary">Next level</button>' : ''}<button id="retry"${r.status === 'lost' ? ' class="primary"' : ''}>Retry (R)</button>${lvl ? '<button id="to-levels">All levels</button>' : ''}</div>`;
  }
  chPanel.innerHTML = html;
  document.getElementById('retry')?.addEventListener('click', () => reset());
  document.getElementById('to-levels')?.addEventListener('click', () => enterMode('levels'));
  document.getElementById('next')?.addEventListener('click', () => {
    if (lvl) { const n = nextLevel(d.id)!; enterMode('challenge', n.def.id); return; }
    const n = CHALLENGES[CHALLENGES.indexOf(d) + 1]; challengeSel.value = n.id; startChallenge(n.id); reset();
  });
}

function frame(now: number) {
  if (lastNow < 0) lastNow = now;
  simClock += (now - lastNow) * timeScale; lastNow = now;

  const raw: InputFrame = input.snapshot((sx, sy) => renderer.toWorldFromBug(sx, sy, world.bug));
  renderer.lastMouse = { x: 0, y: 0 };
  // app-level keys (never reach the core)
  const coreEdges: InputFrame['edges'] = [];
  for (const e of raw.edges) {
    if (e.type === 'down' && e.code === 'Escape') { enterMode(mode === 'title' ? 'lab' : 'title'); continue; }
    if (mode === 'title' || mode === 'levels') continue;                     // the title screen swallows game keys
    if (e.type === 'down') {
      if (e.code === 'KeyR') { reset(); continue; }
      if (e.code === 'KeyF') { overlay = { forces: !overlay.forces, pads: !overlay.forces }; continue; }
      if (e.code === 'KeyT') { timeScale = timeScale === 1 ? 0.15 : 1; continue; }
    }
    coreEdges.push(e);
  }

  let first = true;
  const res = loop.advance(simClock, dt => {
    const idle = mode === 'title' || mode === 'levels';
    world.step(dt, { held: idle ? EMPTY_INPUT.held : raw.held, edges: first ? coreEdges : EMPTY_INPUT.edges, mouse: idle ? EMPTY_INPUT.mouse : raw.mouse });
    run?.update(dt);
    first = false;
  });

  // mouse position in screen space for the pull line
  renderer.lastMouse = { x: input.screen.x, y: input.screen.y };

  renderer.draw(world, res.alpha, { ...overlay, goal: run?.def.goal });
  updateHud();
  updateChallengePanel();
  if (mode === 'tutorial') tutorial.update(world, now);
  requestAnimationFrame(frame);
}

// ---- title screen, tutorial, menu ----
const titleEl = document.getElementById('title')!;
const tutPanel = document.getElementById('tutorial')!;
const menuBtn = document.getElementById('menu-btn') as HTMLButtonElement;
const controlsEl = document.getElementById('controls')!, helpEl = document.getElementById('help')!;
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode: fine */ } },
};
let mode: 'title' | 'levels' | 'tutorial' | 'challenge' | 'lab' = 'title';
const PROGRESS_KEY = 'bugslife.progress/1';
let progress: Progress = {};
try { progress = JSON.parse(store.get(PROGRESS_KEY) ?? '{}') ?? {}; } catch { progress = {}; }
const saveProgress = () => store.set(PROGRESS_KEY, JSON.stringify(progress));
const levelsEl = document.getElementById('levels')!;
const tutorial = new Tutorial(tutPanel, {
  apply: (s: TutorialSetup) => {
    challengeId = ''; challengeSel.value = ''; startChallenge('');
    speciesKey = s.species; floorKey = s.floor; spawn = s.spawn;
    speciesSel.value = speciesKey; floorSel.value = floorKey; spawnSel.value = spawn;
    setScale(s.scale);
  },
  finish: next => {
    if (next !== 'menu') store.set('bugslife.tutorialDone', '1');
    if (next === 'challenge') enterMode('challenge', LEVELS[0].def.id);
    else enterMode(next === 'menu' ? 'title' : next);
  },
});
function enterMode(m: typeof mode, chId = '') {
  mode = m;
  const lvl = m === 'challenge' ? findLevel(chId) : undefined;
  titleEl.hidden = m !== 'title';
  levelsEl.hidden = m !== 'levels';
  tutPanel.hidden = m !== 'tutorial';
  menuBtn.hidden = m === 'title' || m === 'levels';
  helpEl.hidden = !(m === 'lab' || (m === 'challenge' && !lvl));     // campaign briefs already say which keys to use
  controlsEl.hidden = !(m === 'lab' || (m === 'challenge' && (!lvl || lvl.allowScale)));
  controlsEl.classList.toggle('scale-only', !!lvl);
  if (m === 'tutorial') tutorial.start();
  if (m === 'challenge') { challengeSel.value = chId; startChallenge(chId); reset(); }
  if (m === 'lab') { challengeSel.value = ''; startChallenge(''); reset(); }
  if (m === 'title') updateTitle();
  if (m === 'levels') renderLevels();
}
function updateTitle() {
  const done = store.get('bugslife.tutorialDone') === '1';
  document.getElementById('t-tutorial')!.className = done ? '' : 'primary';
  document.getElementById('t-challenges')!.className = done ? 'primary' : '';
}
function renderLevels() {
  const total = LEVELS.reduce((n, l) => n + (progress[l.def.id]?.stars ?? 0), 0);
  let html = `<div class="lv-head"><h2>Levels</h2><span>${total} / ${3 * LEVELS.length} ★</span><button id="lv-back">Back (Esc)</button></div>`;
  CHAPTERS.forEach((c, ci) => {
    html += `<section><h3>${ci + 1}. ${esc(c.title)} <small>${esc(c.trait)}</small></h3><div class="tiles">`;
    c.levels.forEach((l, li) => {
      const open = unlocked(progress, l.def.id), p = progress[l.def.id];
      html += `<button class="tile${p ? ' won' : ''}" data-id="${l.def.id}"${open ? '' : ' disabled'}>` +
        `<span class="code">${ci + 1}-${li + 1}</span><span class="name">${esc(l.def.title)}</span>` +
        `<span class="st">${open ? starStr(p?.stars ?? 0) : '🔒'}</span>${p ? `<span class="best">best ${p.best.toFixed(1)} s</span>` : ''}</button>`;
    });
    html += '</div></section>';
  });
  levelsEl.querySelector('.card')!.innerHTML = html;
  levelsEl.querySelectorAll<HTMLButtonElement>('.tile').forEach(b => b.addEventListener('click', () => enterMode('challenge', b.dataset.id!)));
  document.getElementById('lv-back')!.addEventListener('click', () => enterMode('title'));
}
document.getElementById('t-tutorial')!.addEventListener('click', () => enterMode('tutorial'));
document.getElementById('t-challenges')!.addEventListener('click', () => enterMode('levels'));
document.getElementById('t-lab')!.addEventListener('click', () => enterMode('lab'));
menuBtn.addEventListener('click', () => { menuBtn.blur(); enterMode('title'); });
if (matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches) (titleEl.querySelector('.touch') as HTMLElement).hidden = false;

renderer.snapCamera(world);
scaleInput.value = String(Math.log10(scale));
spawnSel.value = spawn; speciesSel.value = speciesKey; floorSel.value = floorKey;
if (findDef(challengeId)) { challengeSel.value = challengeId; startChallenge(challengeId); } else challengeId = '';
if (location.hash.length > 1) enterMode(challengeId ? 'challenge' : 'lab', challengeId); else enterMode('title');
requestAnimationFrame(frame);

// handy for debugging in the console
(window as unknown as { __world: () => World; G: number }).__world = () => world;
(window as unknown as { G: number }).G = G;
