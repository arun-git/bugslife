import type { InputFrame } from '../core/world.ts';

/** The only DOM-touching input code. Produces plain InputFrame objects for the pure core. */
export class InputCollector {
  private held = new Set<string>();
  private edges: { type: 'down' | 'up'; code: string }[] = [];
  private mouseScreen = { x: 0, y: 0, down: false };

  constructor(canvas: HTMLCanvasElement) {
    const prevent = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);
    window.addEventListener('keydown', e => {
      if (prevent.has(e.code)) e.preventDefault();
      if (e.repeat) return;
      this.held.add(e.code);
      this.edges.push({ type: 'down', code: e.code });
    });
    window.addEventListener('keyup', e => {
      this.held.delete(e.code);
      this.edges.push({ type: 'up', code: e.code });
    });
    window.addEventListener('blur', () => { this.held.clear(); this.mouseScreen.down = false; });
    canvas.addEventListener('mousemove', e => { this.mouseScreen.x = e.offsetX; this.mouseScreen.y = e.offsetY; });
    canvas.addEventListener('mousedown', e => {
      if (e.button === 2) { this.held.add('Mouse2'); this.edges.push({ type: 'down', code: 'Mouse2' }); }
      if (e.button === 0) this.mouseScreen.down = true; this.mouseScreen.x = e.offsetX; this.mouseScreen.y = e.offsetY; });
    window.addEventListener('mouseup', e => {
      if (e.button === 2) { this.held.delete('Mouse2'); this.edges.push({ type: 'up', code: 'Mouse2' }); }
      if (e.button === 0) this.mouseScreen.down = false;
    });
    canvas.addEventListener('contextmenu', e => e.preventDefault());
  }

  get screen() { return this.mouseScreen; }

  /** Sample once per render frame. `toWorld` converts screen px to world metres. */
  snapshot(toWorld: (sx: number, sy: number) => { x: number; y: number }): InputFrame {
    const w = toWorld(this.mouseScreen.x, this.mouseScreen.y);
    const frame: InputFrame = {
      held: new Set(this.held),
      edges: this.edges,
      mouse: { x: w.x, y: w.y, down: this.mouseScreen.down },
    };
    this.edges = [];
    return frame;
  }
}
