// A scripted pilot for the 3D course. Used by the tests to prove the course can be finished on the fuel the physics gives,
// and to set the star times. It flies straight lines between hand-placed waypoints (no path planning).
import type { V3 } from './v3.ts';
import { v3, sub3, dist3 } from './v3.ts';
import type { FlyInput } from './fly.ts';
import type { Game3 } from './game.ts';

export type Wp = { p: V3; kind: 'fly' | 'land' | 'refuel' };
const fly = (x: number, y: number, z: number): Wp => ({ p: v3(x, y, z), kind: 'fly' });
const land = (x: number, y: number, z: number): Wp => ({ p: v3(x, y, z), kind: 'land' });
const refuel = (x: number, y: number, z: number): Wp => ({ p: v3(x, y, z), kind: 'refuel' });

/** Route through every checkpoint, refuelling at the sugar bowl and the jam. */
export const ROUTE: Wp[] = [
  fly(0.3, 1.0, 0.4), fly(0.62, 1.1, 0.3), fly(1.0, 1.06, 0.36),
  refuel(1.32, 0.97, 0.2),
  fly(1.0, 1.25, 0.65), fly(0.6, 2.3, 0.55), fly(0.45, 2.3, 0.2), fly(0.45, 2.3, 0.6),
  fly(-0.12, 1.25, 0.82),
  fly(2.1, 1.55, 2.25),
  refuel(2.4, 0.772, 2.3),
  fly(2.0, 1.3, 2.1), fly(1.8, 1.2, 2.05),
  land(3.44, 1.0, 1.6),
];
/** Same course with no stops for sugar (should run dry). */
export const ROUTE_NO_SUGAR: Wp[] = ROUTE.filter(w => w.kind !== 'refuel');

export class Autopilot {
  i = 0;
  route: Wp[];
  constructor(route: Wp[]) { this.route = route; }
  done() { return this.i >= this.route.length; }
  input(g: Game3): FlyInput {
    const f = g.fly, w = this.route[this.i];
    const none: FlyInput = { move: v3(), heading: v3(1, 0, 0), takeoff: false, wings: false };
    if (!w) return none;
    if (f.perch) {
      const full = f.fuel >= 0.999 * f.fuelMax;
      if (w.kind !== 'fly' && dist3(f.pos, w.p) < 0.05) {          // sat on the target
        if (w.kind === 'refuel' && !full) return none;
        this.i++;
      }
      return { ...none, takeoff: true };
    }
    const landing = w.kind !== 'fly';
    const aim = landing ? v3(w.p.x, w.p.y + 0.03, w.p.z) : w.p;
    const e = sub3(aim, f.pos), eh = Math.hypot(e.x, e.z);
    if (!landing && dist3(f.pos, w.p) < 0.015) { this.i++; return this.input(g); }
    const kp = 3;                                                   // 1/s: slow down over the last ~10 cm
    let mx = (e.x * kp) / f.vRef, mz = (e.z * kp) / f.vRef;
    const mh = Math.hypot(mx, mz); if (mh > 1) { mx /= mh; mz /= mh; }
    let my = Math.max(-1, Math.min(1, (e.y * kp) / (0.5 * f.vRef)));
    if (landing && eh < 0.01) my = -1;                              // over the spot: let down
    return { move: v3(mx, my, mz), heading: eh > 1e-3 ? v3(e.x, 0, e.z) : f.heading, takeoff: false, wings: false };
  }
}
