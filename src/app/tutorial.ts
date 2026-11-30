import type { World, SpawnSurface } from '../core/world.ts';

/** First-run tutorial: a few steps, each checked against the live world (no scripted playback).
 *  App layer only: it reads the world and asks main.ts to swap the body; the core never knows about it. */
export interface TutorialSetup { species: string; spawn: SpawnSurface; floor: string; scale: number }
interface Memo { world: World; x: number; t: number }
export interface TutorialStep {
  title: string; text: string; lesson: string;
  setup?: TutorialSetup;
  done?: (w: World, m: Memo) => boolean;
}

export const TUTORIAL: TutorialStep[] = [
  {
    title: 'Walk', setup: { species: 'ant', spawn: 'floor', floor: 'paper', scale: 1 },
    text: 'You are a 5 mm ant. Hold <b>A</b> or <b>D</b> to walk.',
    lesson: 'Walking speed is capped near 0.25·√(g·L): small legs swing fast but cover little ground.',
    done: (w, m) => Math.abs(w.bug.pos.x - m.x) > 6 * w.bug.L,
  },
  {
    title: 'Climb a wall',
    text: 'Walk into a wall and keep holding the key, then hold <b>W</b> to climb. Get 10 body lengths up.',
    lesson: 'Weight grows with volume (L³) but pad grip only with pad size, so at 5 mm sticking easily beats gravity.',
    done: w => w.bug.pos.y > 10 * w.bug.L && w.tele.attached > 0,
  },
  {
    title: 'Feel the grip',
    text: '<b>Hold the left mouse button near the far edge of the screen</b> to pull the bug. The farther the cursor, the harder the pull (up to 30× your weight). Watch <i>grip margin</i> in the top-left panel fall until a pad peels off.',
    lesson: 'Adhesive pads are strong in shear but weak in peel. The steeper the pull angle, the less force it takes to peel a pad.',
    done: (w, m) => w.events.some(e => e.t > m.t),
  },
  {
    title: 'Jump', setup: { species: 'flea', spawn: 'floor', floor: 'paper', scale: 1 },
    text: 'Now you are a flea. <b>Hold Space</b> to wind the spring, aim with the mouse, and <b>release</b>.',
    lesson: 'Compare the jump height with the vacuum height in the panel. Air drag takes a much bigger share of a tiny jumper’s height.',
    done: w => !!w.jump.last?.landed,
  },
  {
    title: 'You’re ready',
    text: 'Each challenge tests one real physics idea. When you fail, the game shows you which force won.',
    lesson: 'Other keys: <b>F</b> force arrows · <b>T</b> slow motion · <b>R</b> reset · <b>Esc</b> menu.',
  },
];

export class Tutorial {
  i = 0;
  private memo: Memo | null = null;
  private doneAt = -1;            // performance.now() when the current step was completed
  private key = '';

  private panel: HTMLElement;
  private hooks: { apply: (s: TutorialSetup) => void; finish: (next: 'challenge' | 'lab' | 'menu') => void };
  constructor(panel: HTMLElement, hooks: Tutorial['hooks']) { this.panel = panel; this.hooks = hooks; }

  start() { this.i = 0; this.enter(); }

  private enter() {
    this.memo = null; this.doneAt = -1; this.key = '';
    const s = TUTORIAL[this.i].setup;
    if (s) this.hooks.apply(s);
  }

  private advance() {
    if (this.i < TUTORIAL.length - 1) { this.i++; this.enter(); }
  }

  /** Call once per rendered frame with the current world. */
  update(w: World, now: number): void {
    const step = TUTORIAL[this.i];
    if (!this.memo || this.memo.world !== w) this.memo = { world: w, x: w.bug.pos.x, t: w.t };   // re-armed after a reset (R)
    if (this.doneAt < 0 && step.done?.(w, this.memo)) this.doneAt = now;
    if (this.doneAt >= 0 && now - this.doneAt > 1600) { this.advance(); return this.update(w, now); }
    this.render(step);
  }

  private render(step: TutorialStep) {
    const ok = this.doneAt >= 0, last = this.i === TUTORIAL.length - 1;
    const key = `${this.i}|${ok}`;
    if (key === this.key) return;
    this.key = key;
    const dots = TUTORIAL.map((_, j) => `<i class="${j < this.i || (j === this.i && ok) ? 'on' : j === this.i ? 'cur' : ''}"></i>`).join('');
    let html = `<div class="dots">${dots}</div><h2>${this.i + 1}. ${step.title}</h2><p>${step.text}</p>`;
    if (ok) html += `<p class="ok">✓ Nice. ${step.lesson}</p>`;
    else if (last) html += `<p class="lesson">${step.lesson}</p>`;
    html += '<div class="btns">';
    if (last) html += `<button data-a="challenge" class="primary">Start Challenge 1</button><button data-a="lab">Physics lab</button>`;
    else html += `<button data-a="skip">Skip step</button><button data-a="menu">Exit</button>`;
    html += '</div>';
    this.panel.innerHTML = html;
    this.panel.querySelectorAll('button').forEach(b => b.addEventListener('click', () => {
      b.blur();
      const a = b.dataset.a!;
      if (a === 'skip') this.advance();
      else this.hooks.finish(a as 'challenge' | 'lab' | 'menu');
    }));
  }
}
