// params.json: the bridge from the simulator to the bench. Pure (no DOM, no Node APIs) so the browser, the headless tests and
// scripts/bench.ts all use the same code.
//
//   exportParams(species, scale)  ->  ParamsFile   (one file per body, at its physical size)
//   importParams(file)            ->  Species      (the simulator runs exactly what the file says)
//   predict(species)              ->  Predictions  (closed-form numbers a bench experiment should reproduce)
//   calibrate(file, measured)     ->  ParamsFile   (replace placeholder numbers by what the bench measured)
import type { Species, SilkParams } from './bug.ts';
import { scaleSpecies } from './bug.ts';
import { AIR_RHO, G, hover, padCapacity } from './physics.ts';
import { jumpConeMax } from './physics.ts';
import { MATERIALS } from './terrain.ts';
import { SILK, ANTENNA, silkArea, silkTmax } from './traits/sense.ts';
import { ETA, CHARGE_TIME } from './traits/jump.ts';

export const SCHEMA = 'bugslife.params/1';
export type Source = 'placeholder' | 'literature' | 'measured';

export interface ParamsFile {
  schema: typeof SCHEMA;
  species: { name: string; scale_vs_base: number; L_m: number; mass_kg: number; room_width_bodies: number };
  traits: {
    climb: { pad: { Gc_J_m2: number; b_m: number; tau_Pa: number; area_m2: number }; pads: number; gait_groups: number; materials: Record<string, { mu: number; adhesion: number }> };
    jump: { springE_J_per_kg: number; stroke_bodies: number; eta: number; charge_time_s: number };
    flight: null | { wing: { S_m2: number; r2_m: number; Phi_rad: number; CL: number; CD: number }; pSpec_W_per_kg: number; fuel_J_per_kg: number };
    sense: { silk: { diameter_over_L: number; sigma_Pa: number; E_Pa: number; damping_ratio: number; range_bodies: number; reel_bodies_per_s: number; winch_limit: number }; antenna: { reach_bodies: number; rays: number } };
  };
  sources: Record<string, Source>;          // per parameter path, e.g. "traits.climb.pad.Gc_J_m2": "measured"
  predictions: Predictions;                 // derived, recomputed on export/calibrate, never read back
  calibration: { key: string; parameter: string; old: number; new: number }[];
}

export interface Predictions {
  weight_N: number;
  climb: { pull_off_N_per_pad: Record<string, { shear_0deg: number; peel_30deg: number; peel_90deg: number }>; ceiling_safety_factor_paper: number; wall_safety_factor_paper: number };
  jump: { takeoff_speed_m_s: number; peak_g: number; spring_energy_J: number; vacuum_apex_m: number; cone_deg: Record<string, number> };
  flight: null | { hover_f_Hz: number; hover_P_W: number; hover_W_per_kg: number; muscle_W_per_kg: number; can_hover: boolean; max_hover_scale_factor: number; fuel_s_of_hover: number;
                   thrust_table: { f_Hz: number; thrust_N: number; thrust_over_weight: number; P_W: number }[] };
  sense: { silk_break_N: number; silk_break_over_weight: number; silk_stiffness_N_per_m_at_20L: number; antenna_reach_m: number };
}

const NPADS = 4;                                   // sim pads per body (a 2D stand-in for 6 legs)
const defaultSources = (sp: Species): Record<string, Source> => {
  const src: Source = sp.source === 'literature' ? 'literature' : 'placeholder';
  const o: Record<string, Source> = {};
  for (const k of ['species.L_m', 'species.mass_kg', 'traits.climb.pad.Gc_J_m2', 'traits.climb.pad.b_m', 'traits.climb.pad.tau_Pa', 'traits.climb.pad.area_m2',
    'traits.jump.springE_J_per_kg', 'traits.jump.stroke_bodies', 'traits.jump.eta', 'traits.sense.silk.sigma_Pa', 'traits.sense.silk.E_Pa', 'traits.sense.silk.diameter_over_L']) o[k] = src;
  if (sp.wing) for (const k of ['S_m2', 'r2_m', 'Phi_rad', 'CL', 'CD']) o[`traits.flight.wing.${k}`] = src;
  if (sp.wing) { o['traits.flight.pSpec_W_per_kg'] = src; o['traits.flight.fuel_J_per_kg'] = src; }
  return o;
};

export function predict(sp: Species): Predictions {
  const m = sp.mass, L = sp.L, W = m * G, p = sp.pad;
  const climb: Predictions['climb']['pull_off_N_per_pad'] = {};
  for (const [name, mat] of Object.entries(MATERIALS)) {
    const q = { ...p, Gc: p.Gc * mat.adhesion, tau: p.tau * mat.adhesion };
    climb[name] = { shear_0deg: padCapacity(q, 0), peel_30deg: padCapacity(q, Math.PI / 6), peel_90deg: padCapacity(q, Math.PI / 2) };
  }
  const v0 = Math.sqrt(2 * ETA * sp.springE), F = (m * v0 * v0) / (2 * sp.stroke * L);
  const cone: Record<string, number> = {};
  for (const [name, mat] of Object.entries(MATERIALS)) cone[name] = (jumpConeMax(F, mat.mu, NPADS * p.tau * mat.adhesion * p.area) * 180) / Math.PI;
  let flight: Predictions['flight'] = null;
  if (sp.wing) {
    const h = hover(m, sp.wing), Pmax = (sp.pSpec ?? 0) * m, w = sp.wing;
    const perKg1 = h.P / m;                                         // hover power per kg at this size
    const thrust_table = [0.5, 1, 1.5, 2].map(r => {
      const f = h.f * r, U = 2 * w.Phi * f * w.r2, T = 0.5 * AIR_RHO * w.CL * w.S * U * U;
      return { f_Hz: f, thrust_N: T, thrust_over_weight: T / W, P_W: 0.5 * AIR_RHO * w.CD * w.S * U ** 3 };
    });
    flight = { hover_f_Hz: h.f, hover_P_W: h.P, hover_W_per_kg: perKg1, muscle_W_per_kg: sp.pSpec ?? 0, can_hover: h.P <= Pmax,
               max_hover_scale_factor: (sp.pSpec ?? 0) > 0 ? ((sp.pSpec ?? 0) / perKg1) ** 2 : 0,   // P/m ~ sqrt(size): grow the body by this factor and hover power meets the muscle limit
               fuel_s_of_hover: (sp.fuelPerKg ?? 0) * m / h.P, thrust_table };
  }
  const sk: SilkParams = { ...SILK, ...sp.silk }, T = silkTmax(L, sk);
  return {
    weight_N: W,
    climb: { pull_off_N_per_pad: climb, ceiling_safety_factor_paper: (NPADS * climb.paper.peel_90deg) / W, wall_safety_factor_paper: (NPADS * climb.paper.shear_0deg) / W },
    jump: { takeoff_speed_m_s: v0, peak_g: F / W, spring_energy_J: sp.springE * m, vacuum_apex_m: (v0 * v0) / (2 * G), cone_deg: cone },
    flight,
    sense: { silk_break_N: T, silk_break_over_weight: T / W, silk_stiffness_N_per_m_at_20L: (sk.E * silkArea(L, sk)) / (20 * L), antenna_reach_m: ANTENNA.reach * L },
  };
}

export function exportParams(base: Species, scale = 1): ParamsFile {
  const sp = scaleSpecies(base, scale);
  const materials: Record<string, { mu: number; adhesion: number }> = {};
  for (const [k, v] of Object.entries(MATERIALS)) materials[k] = { mu: v.mu, adhesion: v.adhesion };
  const sk: SilkParams = { ...SILK, ...sp.silk };
  return {
    schema: SCHEMA,
    species: { name: sp.name, scale_vs_base: scale, L_m: sp.L, mass_kg: sp.mass, room_width_bodies: sp.roomW ?? 100 },
    traits: {
      climb: { pad: { Gc_J_m2: sp.pad.Gc, b_m: sp.pad.b, tau_Pa: sp.pad.tau, area_m2: sp.pad.area }, pads: NPADS, gait_groups: 2, materials },
      jump: { springE_J_per_kg: sp.springE, stroke_bodies: sp.stroke, eta: ETA, charge_time_s: CHARGE_TIME },
      flight: sp.wing ? { wing: { S_m2: sp.wing.S, r2_m: sp.wing.r2, Phi_rad: sp.wing.Phi, CL: sp.wing.CL, CD: sp.wing.CD }, pSpec_W_per_kg: sp.pSpec ?? 0, fuel_J_per_kg: sp.fuelPerKg ?? 0 } : null,
      sense: { silk: { diameter_over_L: sk.dRatio, sigma_Pa: sk.sigma, E_Pa: sk.E, damping_ratio: sk.zeta, range_bodies: sk.range, reel_bodies_per_s: sk.reel, winch_limit: sk.winchLimit }, antenna: { reach_bodies: ANTENNA.reach, rays: ANTENNA.angles.length } },
    },
    sources: defaultSources(sp), predictions: predict(sp), calibration: [],
  };
}

const num = (v: unknown, name: string, positive = true): number => {
  if (typeof v !== 'number' || !isFinite(v) || (positive && v <= 0)) throw new Error(`params: ${name} must be a ${positive ? 'positive ' : ''}finite number, got ${String(v)}`);
  return v;
};

/** Build a Species from a params file. The result is at physical size: run it at scale 1. Validates every number it uses. */
export function importParams(f: ParamsFile): Species {
  if (!f || f.schema !== SCHEMA) throw new Error(`params: unsupported schema ${String((f as { schema?: string })?.schema)}`);
  const s = f.species, c = f.traits.climb, j = f.traits.jump, fl = f.traits.flight, se = f.traits.sense;
  const sp: Species = {
    name: String(s.name), L: num(s.L_m, 'species.L_m'), mass: num(s.mass_kg, 'species.mass_kg'),
    pad: { Gc: num(c.pad.Gc_J_m2, 'pad.Gc'), b: num(c.pad.b_m, 'pad.b'), tau: num(c.pad.tau_Pa, 'pad.tau'), area: num(c.pad.area_m2, 'pad.area') },
    source: Object.values(f.sources).some(v => v === 'placeholder') ? 'placeholder' : 'literature',
    springE: num(j.springE_J_per_kg, 'jump.springE'), stroke: num(j.stroke_bodies, 'jump.stroke'), roomW: num(s.room_width_bodies, 'room_width_bodies'),
    silk: { dRatio: num(se.silk.diameter_over_L, 'silk.diameter_over_L'), sigma: num(se.silk.sigma_Pa, 'silk.sigma'), E: num(se.silk.E_Pa, 'silk.E'), zeta: num(se.silk.damping_ratio, 'silk.zeta'),
            range: num(se.silk.range_bodies, 'silk.range'), reel: num(se.silk.reel_bodies_per_s, 'silk.reel'), winchLimit: num(se.silk.winch_limit, 'silk.winch_limit') },
  };
  if (fl) {
    sp.wing = { S: num(fl.wing.S_m2, 'wing.S'), r2: num(fl.wing.r2_m, 'wing.r2'), Phi: num(fl.wing.Phi_rad, 'wing.Phi'), CL: num(fl.wing.CL, 'wing.CL'), CD: num(fl.wing.CD, 'wing.CD') };
    sp.pSpec = num(fl.pSpec_W_per_kg, 'flight.pSpec'); sp.fuelPerKg = num(fl.fuel_J_per_kg, 'flight.fuel');
  }
  return sp;
}

/** What a bench rig can report. Every field is optional; give what you measured. */
export interface Measured {
  mass_kg?: number; L_m?: number;
  pad_pull_off_peel90_N?: { material: keyof typeof MATERIALS; N: number };     // one pad, pulled at 90 degrees off the surface
  pad_shear_N?: { material: keyof typeof MATERIALS; N: number };               // one pad, pulled along the surface
  takeoff_speed_m_s?: number;                                                  // full-charge jump
  thrust_N?: { f_Hz: number; N: number };                                      // tethered wing on a load cell
  aero_power_W?: { f_Hz: number; W: number };                                  // electrical power x drivetrain efficiency (aerodynamic part)
  silk_break_N?: number;
}

/** Replace the parameters a measurement pins down. Returns a new file; the old values stay in `calibration`. */
export function calibrate(file: ParamsFile, m: Measured): ParamsFile {
  const out: ParamsFile = JSON.parse(JSON.stringify(file));
  importParams(out);                                  // validate the input file first
  const log = out.calibration;
  const set = (key: string, path: string, old: number, nu: number, apply: () => void) => { apply(); out.sources[path] = 'measured'; log.push({ key, parameter: path, old, new: nu }); };
  const c = out.traits.climb.pad;
  if (m.mass_kg !== undefined) set('mass_kg', 'species.mass_kg', out.species.mass_kg, num(m.mass_kg, 'mass_kg'), () => { out.species.mass_kg = m.mass_kg!; });
  if (m.L_m !== undefined) set('L_m', 'species.L_m', out.species.L_m, num(m.L_m, 'L_m'), () => { out.species.L_m = m.L_m!; });
  if (m.pad_pull_off_peel90_N) {
    const adh = MATERIALS[m.pad_pull_off_peel90_N.material].adhesion, Gc = num(m.pad_pull_off_peel90_N.N, 'peel N') / (c.b_m * adh);   // F = Gc b / (1 - cos 90deg)
    set('pad_pull_off_peel90_N', 'traits.climb.pad.Gc_J_m2', c.Gc_J_m2, Gc, () => { c.Gc_J_m2 = Gc; });
  }
  if (m.pad_shear_N) {
    const adh = MATERIALS[m.pad_shear_N.material].adhesion, tau = num(m.pad_shear_N.N, 'shear N') / (c.area_m2 * adh);
    set('pad_shear_N', 'traits.climb.pad.tau_Pa', c.tau_Pa, tau, () => { c.tau_Pa = tau; });
  }
  if (m.takeoff_speed_m_s !== undefined) {
    const E = num(m.takeoff_speed_m_s, 'takeoff speed') ** 2 / (2 * out.traits.jump.eta);                 // v0 = sqrt(2 eta E_per_kg)
    set('takeoff_speed_m_s', 'traits.jump.springE_J_per_kg', out.traits.jump.springE_J_per_kg, E, () => { out.traits.jump.springE_J_per_kg = E; });
  }
  const fl = out.traits.flight;
  if (fl && m.thrust_N) {
    const U = 2 * fl.wing.Phi_rad * num(m.thrust_N.f_Hz, 'f') * fl.wing.r2_m, CL = (2 * num(m.thrust_N.N, 'thrust')) / (AIR_RHO * fl.wing.S_m2 * U * U);
    set('thrust_N', 'traits.flight.wing.CL', fl.wing.CL, CL, () => { fl.wing.CL = CL; });
  }
  if (fl && m.aero_power_W) {
    const U = 2 * fl.wing.Phi_rad * num(m.aero_power_W.f_Hz, 'f') * fl.wing.r2_m, CD = (2 * num(m.aero_power_W.W, 'power')) / (AIR_RHO * fl.wing.S_m2 * U ** 3);
    set('aero_power_W', 'traits.flight.wing.CD', fl.wing.CD, CD, () => { fl.wing.CD = CD; });
  }
  if (m.silk_break_N !== undefined) {
    const A = silkArea(out.species.L_m, { ...SILK, dRatio: out.traits.sense.silk.diameter_over_L }), sigma = num(m.silk_break_N, 'silk N') / A;
    set('silk_break_N', 'traits.sense.silk.sigma_Pa', out.traits.sense.silk.sigma_Pa, sigma, () => { out.traits.sense.silk.sigma_Pa = sigma; });
  }
  out.predictions = predict(importParams(out));
  return out;
}
