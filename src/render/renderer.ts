import type { World } from '../core/world.ts';
import type { PadState } from '../core/bug.ts';
import { G } from '../core/physics.ts';
import { planLaunch, trajectory } from '../core/traits/jump.ts';
import type { Goal } from '../core/challenges.ts';

export interface Camera { x: number; y: number; ppm: number }   // world centre (m) and pixels per metre

export interface OverlayOpts { forces: boolean; pads: boolean; goal?: Goal }

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Reads world state, never mutates it. */
export class Renderer {
  ctx: CanvasRenderingContext2D;
  cam: Camera = { x: 0, y: 0, ppm: 1 };
  private anchorY = 0;                                // screen y where the bug sprite is pinned
  private zoom = 1;                                   // < 1 zooms out to frame a charged jump
  private airZoom = 1;                                // zoom kept while the bug is airborne
  private plan: ReturnType<typeof planLaunch> = null;
  private trajDrag: { x: number; y: number }[] = [];
  private trajVac: { x: number; y: number }[] = [];
  w = 0; h = 0;

  private canvas: HTMLCanvasElement;
  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d')!;
    this.resize();
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const dpr = window.devicePixelRatio || 1;
    this.w = this.canvas.clientWidth; this.h = this.canvas.clientHeight;
    this.canvas.width = Math.round(this.w * dpr); this.canvas.height = Math.round(this.h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  toWorld = (sx: number, sy: number) => ({
    x: this.cam.x + (sx - this.w / 2) / this.cam.ppm,
    y: this.cam.y - (sy - this.h / 2) / this.cam.ppm,
  });
  /** Cursor as a world point relative to the bug, using the UNZOOMED scale and the bug sprite's current screen
   *  position. Aim then depends only on where the cursor is relative to the bug on screen, so zooming the camera
   *  out to frame a jump arc cannot change the aim (no feedback loop). */
  toWorldFromBug = (sx: number, sy: number, bug: { pos: { x: number; y: number }; L: number }) => {
    const base = 95 / bug.L;
    return { x: bug.pos.x + (sx - this.sx(bug.pos.x)) / base, y: bug.pos.y - (sy - this.sy(bug.pos.y)) / base };
  };
  private sx = (x: number) => this.w / 2 + (x - this.cam.x) * this.cam.ppm;
  private sy = (y: number) => this.h / 2 - (y - this.cam.y) * this.cam.ppm;

  /** Snap camera to the bug immediately (after reset / scale change). */
  snapCamera(world: World) {
    this.zoom = 1; this.airZoom = 1; this.anchorY = this.h / 2;
    this.cam.ppm = 95 / world.bug.L;
    this.cam.x = world.bug.pos.x; this.cam.y = world.bug.pos.y;
  }

  draw(world: World, alpha: number, o: OverlayOpts) {
    const { ctx } = this;
    const b = world.bug;
    const px = lerp(b.prevPos.x, b.pos.x, alpha), py = lerp(b.prevPos.y, b.pos.y, alpha);
    let dth = b.theta - b.prevTheta; dth = Math.atan2(Math.sin(dth), Math.cos(dth));
    const th = b.prevTheta + dth * alpha;

    // camera: smooth follow, zoom in body lengths. While a jump is wound the bug sprite is pinned to a fixed screen
    // point (so the cursor-relative aim is stable) and the zoom is chosen so the whole predicted arc fits.
    const J = world.jump;
    let zoomTarget = 1;
    this.plan = null;
    const ppm0 = 95 / b.L;
    const ax = this.w / 2, ay = this.h * (J.charging ? 0.72 : 0.5);
    this.anchorY += (ay - this.anchorY) * (J.charging ? 0.25 : 0.1);
    if (J.charging) {
      this.plan = planLaunch(world, J.aim, Math.max(J.f, 0.02));
      if (this.plan) {
        this.trajDrag = trajectory(world, this.plan, true); this.trajVac = trajectory(world, this.plan, false);
        let need = Infinity;
        for (const q of [...this.trajDrag, ...this.trajVac]) {
          const dx = q.x - px, dy = q.y - py;
          if (dx > 1e-12) need = Math.min(need, (this.w - 40 - ax) / dx); else if (dx < -1e-12) need = Math.min(need, (ax - 40) / -dx);
          if (dy > 1e-12) need = Math.min(need, (this.anchorY - 70) / dy); else if (dy < -1e-12) need = Math.min(need, (this.h - 40 - this.anchorY) / -dy);
        }
        zoomTarget = Math.max(0.01, Math.min(1, need / ppm0));
        this.airZoom = zoomTarget;
      }
    } else if (J.airborne) zoomTarget = this.airZoom;
    this.zoom += (zoomTarget - this.zoom) * 0.12;
    this.cam.ppm = ppm0 * this.zoom;
    const wantX = px - (ax - this.w / 2) / this.cam.ppm, wantY = py + (this.anchorY - this.h / 2) / this.cam.ppm;
    const k = J.charging ? 1 : (world.flight.on || world.sense.tether.active) ? 0.5 : 0.15;   // a flier at 60 body lengths/s needs a tighter follow
    this.cam.x += (wantX - this.cam.x) * k; this.cam.y += (wantY - this.cam.y) * k;

    ctx.clearRect(0, 0, this.w, this.h);
    const bg = ctx.createLinearGradient(0, 0, 0, this.h);
    bg.addColorStop(0, '#171b24'); bg.addColorStop(1, '#0f1218');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, this.w, this.h);

    if (world.rules.touchOnly) this.drawTouched(world); else this.drawRoom(world);
    if (o.goal) this.drawGoal(world, o.goal);
    this.drawBug(world, px, py, th, o);
    this.drawSense(world, px, py, th);
    this.drawJump(world, px, py);
  }

  /** Dashed amber marker for the active challenge's goal, labelled with its distance/height. */
  private drawGoal(world: World, g: Goal) {
    const { ctx } = this;
    ctx.save();
    ctx.strokeStyle = '#fbbf24'; ctx.fillStyle = '#fbbf24'; ctx.lineWidth = 2; ctx.setLineDash([10, 7]);
    ctx.font = '12px ui-sans-serif, system-ui';
    const line = (x0: number, y0: number, x1: number, y1: number) => { ctx.beginPath(); ctx.moveTo(this.sx(x0), this.sy(y0)); ctx.lineTo(this.sx(x1), this.sy(y1)); ctx.stroke(); };
    if (g.kind === 'height' || g.kind === 'hold') {
      line(0, g.y, world.W, g.y);
      ctx.fillText(`goal: ${(g.y * 100).toFixed(0)} cm${g.kind === 'hold' ? ` for ${g.t} s` : ''}`, Math.max(8, Math.min(this.w - 90, this.sx(world.bug.pos.x) + 14)), this.sy(g.y) - 6);
    } else if (g.kind === 'distance') {
      const gx = world.startX + g.dx;
      line(gx, 0, gx, world.H);
      ctx.fillText(`goal: ${(g.dx * 100).toFixed(0)} cm from start`, this.sx(gx) + 8, Math.max(24, Math.min(this.h - 40, this.sy(world.bug.pos.y) - 40)));
    } else if (g.kind === 'top') {
      line(0, world.H - 3 * world.bug.L, world.W, world.H - 3 * world.bug.L);
      ctx.fillText('goal: the top', Math.max(8, Math.min(this.w - 90, this.sx(world.bug.pos.x) + 14)), this.sy(world.H - 3 * world.bug.L) - 6);
    } else if (g.kind === 'touch') {
      // hidden by design: no marker in a touch-only room
    } else {
      const gx = g.xFrac * world.W;
      line(gx, world.H, gx, world.H - 8 * world.bug.L);
      ctx.fillText('goal: reach here on the ceiling', this.sx(gx) + 8, this.sy(world.H) + 24);
    }
    ctx.restore();
  }

  /** Touch-only room: nothing is drawn except the points the antennae or feet have felt (they fade with age but never vanish). */
  private drawTouched(world: World) {
    const { ctx } = this;
    const col: Record<string, string> = { glass: '#7fb8d6', paper: '#d9c49a', dusty: '#9ca3af', sugar: '#f472b6' };
    const r = Math.max(2, 0.12 * world.bug.L * this.cam.ppm);
    for (const p of world.sense.touched.values()) {
      const age = world.t - p.t;
      ctx.globalAlpha = Math.max(0.35, 1 - age / 40);
      ctx.fillStyle = col[p.mat] ?? '#fff';
      ctx.beginPath(); ctx.arc(this.sx(p.x), this.sy(p.y), r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.fillStyle = 'rgba(255,255,255,0.45)'; ctx.font = '12px ui-sans-serif, system-ui';
    ctx.fillText('touch-only: the room is dark, antennae reach 1.5 body lengths', 16, this.h - 90);
  }

  /** Antenna rays and the silk tether (colour shows tension as a share of the silk's breaking load). */
  private drawSense(world: World, px: number, py: number, th: number) {
    const { ctx } = this, S = world.sense, b = world.bug;
    ctx.save(); ctx.lineWidth = 1;
    for (const ry of S.rays) {
      ctx.strokeStyle = ry.hit ? 'rgba(251,191,36,0.85)' : 'rgba(251,191,36,0.22)';
      ctx.beginPath(); ctx.moveTo(this.sx(ry.o.x), this.sy(ry.o.y)); ctx.lineTo(this.sx(ry.p.x), this.sy(ry.p.y)); ctx.stroke();
    }
    const T = S.tether;
    if (T.active) {
      const c = Math.cos(th), s = Math.sin(th), lx = -0.45 * b.L * world.facing;
      const ox = px + lx * c, oy = py + lx * s;
      const u = Math.min(1, T.T / T.Tmax);
      ctx.strokeStyle = `rgb(${Math.round(226 + 29 * u)},${Math.round(232 - 150 * u)},${Math.round(240 - 170 * u)})`;
      ctx.lineWidth = 1.5 + 2.5 * u;
      ctx.beginPath(); ctx.moveTo(this.sx(ox), this.sy(oy)); ctx.lineTo(this.sx(T.anchor.x), this.sy(T.anchor.y)); ctx.stroke();
      ctx.fillStyle = '#e2e8f0'; ctx.beginPath(); ctx.arc(this.sx(T.anchor.x), this.sy(T.anchor.y), 4, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }

  private drawRoom(world: World) {
    const { ctx } = this;
    // room interior tint
    ctx.fillStyle = 'rgba(255,255,255,0.025)';
    ctx.fillRect(this.sx(0), this.sy(world.H), world.W * this.cam.ppm, world.H * this.cam.ppm);
    for (const s of world.segs) {
      ctx.strokeStyle = s.mat.color; ctx.lineWidth = 6; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(this.sx(s.a.x), this.sy(s.a.y)); ctx.lineTo(this.sx(s.b.x), this.sy(s.b.y)); ctx.stroke();
      if (s.mat.name === 'dusty') {            // dust specks
        ctx.fillStyle = 'rgba(200,200,200,0.35)';
        const n = 60;
        for (let i = 0; i < n; i++) {
          const u = (i * 0.6180339) % 1;
          const x = s.a.x + (s.b.x - s.a.x) * u, y = s.a.y + (s.b.y - s.a.y) * u;
          ctx.fillRect(this.sx(x) + ((i * 7) % 9) - 4, this.sy(y) + ((i * 13) % 9) - 4, 2, 2);
        }
      }
    }
    // material labels: pinned to the screen next to each surface that is in view
    ctx.font = '12px ui-sans-serif, system-ui'; ctx.fillStyle = 'rgba(255,255,255,0.6)';
    for (const s of world.segs) {
      const label = `${s.mat.name}  μ=${s.mat.mu}  adhesion ×${s.mat.adhesion}`;
      if (Math.abs(s.a.y - s.b.y) < 1e-9) {                       // floor / ceiling
        const y = this.sy(s.a.y), inside = s.a.y < world.H / 2 ? -10 : 20;
        if (y > 30 && y < this.h - 10) ctx.fillText(label, this.w - 250, y + inside);
      } else {                                                    // walls
        const x = this.sx(s.a.x), left = s.a.x < world.W / 2;
        if (x > 10 && x < this.w - 10) ctx.fillText(label, left ? x + 10 : x - 230, 230);
      }
    }
  }

  private padColor(p: PadState) {
    if (p.peelFlash > 0) return '#ff4d4d';
    if (!p.attached) return '#6b7280';
    const u = Math.min(1, p.util);
    return u < 0.5 ? '#4ade80' : u < 0.8 ? '#fbbf24' : '#fb923c';
  }

  private drawBug(world: World, px: number, py: number, th: number, o: OverlayOpts) {
    const { ctx } = this;
    const b = world.bug, ppm = this.cam.ppm, L = b.L * ppm;
    const cx = this.sx(px), cy = this.sy(py);
    const face = world.facing;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-th);
    ctx.scale(face, 1);

    // legs: from body to each pad (pad positions are in the body frame)
    ctx.strokeStyle = '#d6c7a1'; ctx.lineWidth = Math.max(1.5, L * 0.025); ctx.lineCap = 'round';
    for (const p of b.pads) {
      const lx = p.local.x * ppm, ly = -p.local.y * ppm;
      const hipX = lx * 0.55, hipY = -L * 0.05;
      ctx.beginPath(); ctx.moveTo(hipX, hipY); ctx.lineTo(hipX + (lx - hipX) * 0.5, hipY + (ly - hipY) * 0.35 - L * 0.06); ctx.lineTo(lx, ly); ctx.stroke();
    }
    // body: abdomen, thorax, head (+x is forward)
    ctx.fillStyle = '#2b2118';
    ctx.beginPath(); ctx.ellipse(-0.28 * L, -0.02 * L, 0.3 * L, 0.2 * L, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(0.1 * L, -0.02 * L, 0.18 * L, 0.14 * L, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(0.38 * L, 0.0, 0.13 * L, 0.11 * L, 0, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#2b2118'; ctx.lineWidth = Math.max(1, L * 0.02);
    ctx.beginPath(); ctx.moveTo(0.46 * L, -0.03 * L); ctx.quadraticCurveTo(0.62 * L, -0.2 * L, 0.7 * L, -0.12 * L); ctx.stroke();
    ctx.fillStyle = '#e8d9b5'; ctx.beginPath(); ctx.arc(0.42 * L, -0.03 * L, Math.max(1.5, L * 0.018), 0, Math.PI * 2); ctx.fill();

    // wings (schematic side view): faded fan = stroke amplitude Phi, solid wing = a slowed-down snapshot of the beat
    const wing = b.sp.wing, Fl = world.flight;
    if (wing && Fl.on) {
      const Rw = 0.95 * L, hx = 0.1 * L, hy = -0.1 * L, half = wing.Phi / 2;
      ctx.save(); ctx.translate(hx, hy);
      ctx.fillStyle = 'rgba(186,230,253,0.14)'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, Rw, -Math.PI / 2 - half, -Math.PI / 2 + half); ctx.closePath(); ctx.fill();
      const a = half * Math.sin(world.t * 2 * Math.PI * 6);              // drawn at 6 Hz so the eye can follow it; the real beat is in the HUD
      ctx.rotate(a); ctx.fillStyle = 'rgba(186,230,253,0.55)'; ctx.strokeStyle = 'rgba(224,242,254,0.9)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(0, -Rw / 2, Rw * 0.16, Rw / 2, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    // pads
    for (const p of b.pads) {
      ctx.fillStyle = this.padColor(p);
      ctx.beginPath(); ctx.arc(p.local.x * ppm, -p.local.y * ppm, Math.max(3, L * 0.045), 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();

    if (!o.forces) return;
    // force overlays in world orientation
    const unit = 0.9 * L;                              // 1 body weight == 0.9 body lengths of arrow
    const mg = b.mass * G;
    const arrow = (x0: number, y0: number, fx: number, fy: number, color: string, w = 2) => {
      const dx = (fx / mg) * unit, dy = -(fy / mg) * unit;
      const l = Math.hypot(dx, dy); if (l < 2) return;
      ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x0 + dx, y0 + dy); ctx.stroke();
      const a = Math.atan2(dy, dx), hs = Math.min(9, l * 0.4);
      ctx.beginPath(); ctx.moveTo(x0 + dx, y0 + dy);
      ctx.lineTo(x0 + dx - hs * Math.cos(a - 0.4), y0 + dy - hs * Math.sin(a - 0.4));
      ctx.lineTo(x0 + dx - hs * Math.cos(a + 0.4), y0 + dy - hs * Math.sin(a + 0.4)); ctx.closePath(); ctx.fill();
    };
    arrow(cx, cy, 0, -mg, '#60a5fa', 2.5);              // gravity (1 body weight)
    for (const p of b.pads) {
      if (!p.attached) continue;
      const wx = b.pos.x + (p.pos.x - b.pos.x), wy = p.pos.y;
      arrow(this.sx(wx), this.sy(wy), p.force.x, p.force.y, '#f472b6', 2);
    }
    if (world.tele.pulling) {
      const mx = this.lastMouse.x, my = this.lastMouse.y;
      ctx.setLineDash([6, 5]); ctx.strokeStyle = '#facc15'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(mx, my); ctx.stroke(); ctx.setLineDash([]);
    }
    if (o.pads) {                                      // pad capacity bars
      for (const p of b.pads) {
        if (!p.attached) continue;
        const x = this.sx(p.pos.x), y = this.sy(p.pos.y) + 10;
        ctx.fillStyle = 'rgba(255,255,255,0.15)'; ctx.fillRect(x - 12, y, 24, 4);
        ctx.fillStyle = this.padColor(p); ctx.fillRect(x - 12, y, 24 * Math.min(1, p.util), 4);
      }
    }
  }

  /** Charge gauge, friction cone, aim, and predicted flight paths (vacuum vs. with drag) while the spring is wound. */
  private drawJump(world: World, px: number, py: number) {
    const J = world.jump, { ctx } = this;
    const plan = this.plan;
    if (!J.charging || !plan) return;
    const b = world.bug, ppm = this.cam.ppm, L = b.L * ppm;
    const cx = this.sx(px), cy = this.sy(py);
    const nAng = Math.atan2(-plan.normal.y, plan.normal.x);          // canvas angle of the surface normal (y flipped)
    const reach = 2.2 * L;

    // friction cone: directions the feet can push without slipping
    ctx.fillStyle = plan.slipped ? 'rgba(248,113,113,0.12)' : 'rgba(74,222,128,0.12)';
    ctx.strokeStyle = plan.slipped ? 'rgba(248,113,113,0.6)' : 'rgba(74,222,128,0.6)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, reach, nAng - plan.coneMax, nAng + plan.coneMax); ctx.closePath(); ctx.fill(); ctx.stroke();

    // trajectories
    const draw = (pts: { x: number; y: number }[], color: string, dash: number[]) => {
      ctx.setLineDash(dash); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.beginPath();
      pts.forEach((q, i) => (i ? ctx.lineTo(this.sx(q.x), this.sy(q.y)) : ctx.moveTo(this.sx(q.x), this.sy(q.y)))); ctx.stroke(); ctx.setLineDash([]);
    };
    draw(this.trajVac, 'rgba(148,163,184,0.8)', [6, 5]);
    draw(this.trajDrag, '#f8fafc', []);

    // aim (thin) and actual launch direction (bold) -- they differ when the feet slip
    const arrow = (dx: number, dy: number, color: string, w: number) => {
      ctx.strokeStyle = color; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + dx * 1.5 * L, cy - dy * 1.5 * L); ctx.stroke();
    };
    arrow(J.aim.x, J.aim.y, 'rgba(255,255,255,0.45)', 1);
    arrow(plan.dir.x, plan.dir.y, plan.slipped ? '#f87171' : '#4ade80', 3);

    // charge gauge: ring around the body
    ctx.lineWidth = 5; ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.beginPath(); ctx.arc(cx, cy, 0.95 * L, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = `hsl(${120 - 120 * J.f}, 85%, 55%)`;
    ctx.beginPath(); ctx.arc(cx, cy, 0.95 * L, -Math.PI / 2, -Math.PI / 2 + J.f * Math.PI * 2); ctx.stroke();

    ctx.font = '12px ui-sans-serif, system-ui'; ctx.fillStyle = '#f8fafc';
    ctx.fillText(`v0 ${plan.v0.toFixed(2)} m/s · ${plan.peakG.toFixed(0)} g peak`, cx + 1.05 * L, cy - 1.0 * L);
    if (plan.slipped) {
      ctx.fillStyle = '#fca5a5';
      ctx.fillText(`SLIP: aim ${(Math.abs(plan.aimAngle) * 57.3).toFixed(0)}° off normal, cone only ±${(plan.coneMax * 57.3).toFixed(0)}°`, cx + 1.05 * L, cy - 1.0 * L + 16);
    }
  }

  lastMouse = { x: 0, y: 0 };
}
