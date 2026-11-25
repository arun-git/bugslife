# Live a Bug's Life — Phase 1 Simulator Architecture

Status: v0.7. **M0–M6 are built** (playable, 67 headless regression checks passing). Sections 1, 6.1–6.4, 7, 8, 11 and 13 are updated with what the build taught us; the rest is still design. Per-pad parameters (Gc, τ, k, η) are order-of-magnitude placeholders, not sourced values.

## 1. Defaults I'm assuming (change any of these cheaply)

| Decision | Default | Why |
|---|---|---|
| Stack | Vite + TypeScript, HTML5 Canvas 2D, zero runtime deps | Runs locally with `npm run dev`; Canvas is enough for a 2D side view; WebGL only if overlays get heavy |
| World | 2D **side view** (x, y, body angle θ) | Wall, ceiling, jump and flight are all gravity phenomena — top-down hides them |
| Physics engine | **Hand-rolled**, not Matter/Planck | The point is teaching: every force must be a visible equation with SI parameters. A black-box engine hides the lesson |
| Units | SI throughout (m, kg, s, N, J) | Renderer owns pixels-per-metre; physics never sees pixels |
| Timestep | Fixed **1/480 s**, semi-implicit Euler, max 16 steps/frame | Stiff pad springs and tiny masses went unstable at 240 Hz in the build (period-2 chatter); 480 Hz with ω·dt ≤ 0.5 is stable. Fixed step = deterministic + replayable |
| Contacts | Bug = rigid body + **4 pads in 2 gait groups** vs terrain segments | Adhesion/friction live in the pad, which maps to a Phase 2 foot. Two pads were not enough: when one swings, the other becomes a pivot and the body flips |

## 2. Layers (dependencies point down only)

```
src/
  core/            PURE. No DOM, no canvas. Runs in Node => unit-testable, headless-replayable
    physics.ts       drag, peel, jump, hover, tether, FixedStep   (written + verified)
    world.ts         World { bug, terrain[], anchors[], t }
    bug.ts           BugState (pos, vel, θ, ω, energy, pads[], mode flags)
    terrain.ts       segments with material {mu, adhesionFactor, contamination}
    traits/          one file per shared-vocabulary trait
      climb.ts       Wall/Inverted Climbing
      jump.ts        Spring/Explosive Jump
      flight.ts      Low-Re Flight/Gliding
      sense.ts       Tactile Sensing & Grapple
    species.ts       presets + scaleBug()
    telemetry.ts     ring buffers + limiting-factor analyser
  input/
    collector.ts     DOM events -> InputFrame (the only DOM-touching input code)
    bindings.ts      key/mouse -> intents (rebindable)
  render/
    renderer.ts      reads world + alpha, draws; never mutates world
    overlays/        forceVectors, trajectory, hud, graphs, padStates
    camera.ts        zoom so the bug is ~80 px regardless of species scale
  challenges/
    schema.ts        JSON challenge definition
    runner.ts        evaluates goals against telemetry, emits "why" cards
  app/
    main.ts          rAF loop wiring: input -> FixedStep -> sim -> render
    ui.ts            species picker, scale slider, challenge menu, replay
```

Rule that keeps this clean: **`core/` never imports from `input/`, `render/`, or `app/`.** Input arrives as a plain `InputFrame` object. That one rule gives you headless tests, deterministic replays, and a clean path to reuse the trait parameters as Phase 2 firmware config.

## 3. Frame data flow

```
rAF(now)
  input.snapshot()        -> InputFrame {held keys, mouse world-pos, drag vector, edge events[]}
  loop.advance(now, dt => sim.step(dt, frame))    // 0..16 fixed steps (1/480 s each)
      for each trait (enabled): trait.step(ctx, dt)   // adds forces/torques, spends energy
      integrate (semi-implicit Euler)
      resolve pad contacts (friction cone + adhesion/peel)
      telemetry.push(step signals)
  renderer.draw(world.prev, world.curr, alpha, overlays)
```

Details that bite if skipped:
- **Edge events** (key down/up, mouse down/up) are queued with the frame and consumed by the *first* substep only. Otherwise a tap fires 4 times in a 4-step frame.
- **Held state** is sampled once per frame; that's fine for continuous forces.
- Keep `prev` and `curr` snapshots; render with `lerp(prev, curr, alpha)` so 480 Hz physics looks smooth at 60/144 Hz.
- On a tab-switch hitch, `FixedStep` clamps frame time to 100 ms and drops the backlog beyond `maxSteps` (verified at 240 Hz: a 2 s gap yields 8 steps, not 480).

## 4. Controls → physical intents

Inputs are mapped to *intents*, never directly to velocity. The physics decides what happens.

| Input | Intent | Physical meaning |
|---|---|---|
| A/D or ←/→ | Gait drive ±x along the surface | Traction force ≤ μ·N (+ adhesion term); costs P = F·v/η |
| W/S or ↑/↓ | Climb up/down along the surface tangent, or wing pitch in flight | Needs adhesion safety factor > 1 |
| Mouse position | Aim direction (shown as a ray + trajectory preview) | Defines takeoff angle φ / grapple direction |
| Hold Space (or LMB-hold) + drag back | Charge jump: drag distance → spring compression x | E = ½kx², capped by muscle energy and strain limit x_max |
| Release | Latch release | Power amplification: energy stored slowly, released in ~ms |
| LMB click on terrain | Fire tether/grapple anchor (raycast) | Spring-damper rope, snaps above T_max |
| RMB hold | Retract tether / probe with antenna | Tension control; antenna sweeps a short-range ray fan |
| Shift (flight) | Raise wingbeat frequency | Aero power ∝ f³: fast but exhausting |
| Mouse X/Y in flight | Stroke-amplitude bias L/R (roll/yaw), pitch | Asymmetric Φ => torque |
| E | Toggle adhesion pads (release/attach) | Peel vs. grip |
| Tab / F1 | Toggle physics overlay | Teaching layer on/off |

## 5. Core interfaces

```ts
// core/trait.ts — the shared biomechanical vocabulary lives here
export interface Trait {
  id: 'climb' | 'jump' | 'flight' | 'sense';
  params: Record<string, number>;            // SI, with units documented per key
  step(ctx: StepCtx, dt: number): void;      // apply forces, spend energy, emit telemetry
  overlays(ctx: StepCtx): OverlayPrimitive[];// data only; renderer draws it
  hardware: HardwareSpec;                    // Phase 2 mapping (see §6)
}

export interface StepCtx {
  bug: BugState; world: World; input: InputFrame; tele: Telemetry;
}

export interface InputFrame {
  held: ReadonlySet<string>;                 // 'KeyA', 'Space', ...
  edges: { type: 'down' | 'up'; code: string; t: number }[];
  mouse: { x: number; y: number; buttons: number };   // WORLD metres, not pixels
  drag: { active: boolean; dx: number; dy: number };  // metres, from press point
}
```

Each trait exports `params` as plain JSON. The same JSON becomes Phase 2's config (servo limits, spring constants) — one source of truth.

## 6. Mechanics: the math, the lesson, the hardware, the failure mode

### 6.1 Wall / Inverted Climbing (`climb`)
- **Model.** Each pad is a tape-like adhesive (Kendall peel): `F_max(θ) = min( τ·A , Gc·b / (1 − cos θ) )`, θ = angle between the load and the surface plane. Shear (small θ) is strong; peeling (large θ) is weak. Friction cone on normal contact: `|F_t| ≤ μ(N + F_adh)`.
- **Hold test.** `SF = ΣF_max / (m·g)`; fall when SF < 1. On a ceiling the whole weight is peel/tension load.
- **Closed-form check (ant placeholder, 10 mg):** capacity/weight ≈ 184 at 5° (shear), 76 at 30°, 10 at 90°, 5.5 at 150° — same bug, 33× difference by load angle alone.
- **Measured in the M1 build (4 pads, glass, 4 s hold; "min margin" = worst capacity/load seen):**

  | Body scale | Wall (shear-loaded) | Ceiling (peel-loaded) |
  |---|---|---|
  | ×1 (5 mm) | holds, margin ~140 | holds, margin ~8 |
  | ×3 (1.5 cm) | holds | **falls** |
  | ×10 (5 cm) | holds | falls |
  | ×30 (15 cm) | holds (margin ~1.0, barely) | falls |
  | ×100 (50 cm) | **falls** | falls |

  Reading: the ceiling is peel-limited, so safety factor goes like 1/s² (capacity ∝ s, weight ∝ s³) and the ant-scale bug is already at its limit by ×3; the wall is shear-limited (1/s) and survives to ×30. **How you load the pads changes the size limit by an order of magnitude or more** (ceiling limit lies between ×1 and ×3, wall limit between ×30 and ×100). Margins at ×10–×30 are thin (≈1–3) because the wall also loads the upper pads in peel through the pitch-back moment of the centre of mass — a real effect the closed-form number misses.
- **Walking.** Speed is Froude-scaled, `v_max = 0.25·√(gL)`; measured 0.055 m/s for the 5 mm ant (11 body lengths/s) = target. A wall climb needs thrust > 1 body weight; thrust is applied at the stance pads, so traction (peel/friction capacity) limits gait too.
- **Build lessons (change these in later traits too):**
  1. A gait cannot be modelled as "stretch a spring to a fixed anchor until it steps": the stride would need ~5 body weights of spring force. Instead walking = leg thrust applied at the stance pads, with the spring re-referenced; capacity is still enforced.
  2. Need ≥2 pads per gait group; a single supporting pad becomes a pivot and the body flips.
  3. Corners need three explicit rules: hop to a surface that comes within 0.25 L (with a cooldown against ping-pong), lift pads off a surface you are walking away from, and weight steering toward the surface that blocks the way.
  4. Hard containment (nothing may leave the room) is required as a safety net; attach-time sweep tests alone let a spinning body tunnel through a floor.
- **Mouse tie-in.** Dragging the body "away" from the wall changes pull angle; drag too steeply and pads peel one by one (visible pad-state overlay).
- **Hardware (Phase 2).** Microfibre/gecko-tape pads or electroadhesive foot; test on glass vs. paper vs. dusty acrylic. **Failure mode:** contamination — add `terrain.contamination` that decays τ.

### 6.2 Spring / Explosive Jump (`jump`)
- **Model.** Stored energy `E = ½kx²`; `v0 = √(2ηE/m)`; takeoff impulse `J = m·v0`; peak accel `a = v0²/(2·s)` over leg stroke s.
- **Friction cone.** Takeoff angle φ above horizontal needs `tan φ ≥ 1/μ`, else the foot slips and the launch clamps to the cone edge.
- **Closed-form check (flea-ish: 1 mg, k=40 N/m, x=0.1 mm, η=0.6, stroke 0.2 mm):** E = 0.2 µJ, v0 ≈ 0.49 m/s, peak ≈ 61 g. Aimed at 30° on μ=0.5 it **slips and clamps to 63.4°** — the game tells you why your shallow jump went straight up.
- **As built (M2).** Hold Space winds the spring over 0.8 s (`E = Emax·f²`, so half charge = half speed); the cursor, measured from the bug sprite on screen, sets the aim; release launches. The cone uses adhesive shear as well as friction: `F·sin β ≤ μ·F·cos β + S`. Spring energy scales with body mass (`springE`, J/kg), so takeoff speed is size-independent by construction.
- **Measured (flea placeholder: 2 mm, 0.64 mg, 3 J/kg, η = 0.6):** v0 = 1.9 m/s, peak ≈ 370 g (probably high; stroke length is a guess). Apex versus a vacuum parabola, with the room tall enough not to clip: **82%** at ×1 (14.1 cm vs 17.1 cm in the sim run, Re ≈ 250), 94% at ×3, 99% at ×10. Same takeoff speed, different jump, because drag ∝ L² and weight ∝ L³ — but with these placeholder drag numbers the penalty is ~20% at flea size, not dramatic. (An earlier version of this doc said 45%; that was the flea hitting a too-short ceiling, not drag.) Sticky clean pads give a ~90° cone (no slip ever); on a dusty floor only friction is left, the cone shrinks to ≈ atan μ (17°) and a shallow aim slips and clamps to the cone edge. **Contamination turns a sticky jumper into a friction-limited one.**
- **UI lessons.** (1) Zoom out to frame the whole arc while charging. (2) Pin the bug sprite to a fixed screen point and compute aim relative to it, otherwise camera zoom moves the sprite under the cursor and the aim drifts (a feedback loop). (3) Hard containment must leave the pads some slack, otherwise it, not the pad springs, carries the weight and low-adhesion pads flicker on and off. (4) Rooms must be tall relative to the jump: a 25 L, then a 40 L ceiling both clipped the flea's ~70 L jump and made drag look 2× worse than it is. The room is now 120 L tall. Always compare apex against an unclipped reference before believing a drag number.
- **Mouse tie-in (original design).** Press → drag back sets x (and shows a spring gauge), cursor direction sets φ, trajectory preview shows both *vacuum* and *with-drag* arcs (small bugs lose a lot to drag — Stokes term dominates).
- **Landing lessons (found while building the challenges).** (1) A bug that lands on its back stays there forever unless something rights it, so there is now a self-righting torque after 0.3 s of lying ungripped on a surface (real insects use legs and wings; it costs them time). (2) Ungripped contact had no friction, so a hop on dust ended in an endless skate: the hard-contact path now applies Coulomb friction to the stopping impulse. (3) Surface normals must always point into the room: with the old 'face the pad' rule a pad that sank below the floor attached with a downward normal and the next jump went into the floor. (4) The flea's room is 300 body lengths wide, otherwise 45 cm goals do not fit in a 20 cm room.
- **Hardware.** Latch + spring (or SMA/paper-clip prototype), cam-driven slow wind-up, servo-triggered release. **Failure mode:** structural fragility under 50+ g and latch jitter; log release angle noise.

### 6.3 Low-Re Flight / Gliding (`flight`)
- **Model (tier 1, quasi-steady).** `L̄ = ½ρ·CL·S·Ū²`, `Ū = 2Φ f r₂` (Φ stroke amplitude, r₂ second-moment radius). Hover frequency `f = √(2mg/(ρ·CL·S)) / (2Φ r₂)`. Profile power `P ≈ ½ρ·CD·S·Ū³ ∝ f³`.
- **Verified (fruit-fly-ish: 1 mg, S = 4 mm², Φ = 2.4 rad, r₂ = 1.4 mm, CL = CD = 1.5):** hover at **~246 Hz**, ~16 µW (~16 W/kg) — the right order of magnitude for a real fly. Scaling the same shape ×10 drops f to ~78 Hz while specific power rises to ~51 W/kg: bigger fliers flap slower but work harder per kilo.
- **Reynolds readout.** `Re = ρ·U·c/μ`: ant walking ≈ 17, fly wing ≈ 90 — air is *viscous* at their scale, not "thin."
- **As built (M4).** A fly-by-wire controller (W/S/A/D command a velocity; thrust vector from a velocity loop plus gravity feed-forward; stroke-plane tilt limited to ±40°; the body leans 0.6× the tilt) drives the quasi-steady wing. Muscle power is capped at `pSpec` W/kg (placeholder 45 = 2.5× the ×1 fly's hover power) and a fuel store drains at the profile power (placeholder 720 J/kg = 40 s of hover at ×1). Species `Fly` = ant ×0.5 body (2.5 mm, 1.25 mg) with the wing numbers above.
- **Measured.** ×1 fly: hover at 275 Hz, 22.6 µW = 18 W/kg, 14 cm/s top speed (60 body lengths/s commanded). Frequency falls as s^-½ (275 → 194 → 137 Hz at ×1/×2/×4) and power per kg rises as s^½ (18 → 26 → 36 W/kg). **A ×6 fly climbs poorly (44 W/kg of 45) and a ×8 fly (51 W/kg) cannot leave the floor** — the "why flying insects stay small" lesson, with the caveat that real wings and muscles do not scale exactly this way (muscle fraction, wing area allometry and amplitude all shift), so treat the cutoff size as a property of the placeholders, not of nature.
- **Not modelled yet.** Induced power (cruise costs the same as hover here), α-dependent lift, body pitch dynamics, wing inertia and elastic storage, ground effect.
- **Tier 2 (later).** α-dependent CL(α)/CD(α) with leading-edge-vortex stall; added mass/rotational lift. Don't start here.
- **Gliding.** Simple polar (CL, CD vs α); gives the "why bugs can't glide far" lesson.
- **Hardware.** Start with a flapping-wing bench rig (tethered, load cell) before free flight; measure F vs. f and compare to the sim's `L̄`. **Failure mode:** battery power density, wing flexibility. (Ties to your existing flapping-robot side research.)

### 6.4 Tactile Sensing & Grapple (`sense`)
- **Sensing.** Antenna = short-range ray fan (length ~1–2 body lengths, angular noise); "touch-only" mode darkens the world except what's been palpated — a fair test of the controller.
- **Grapple tether.** `T = k(ℓ − ℓ₀) + c·ℓ̇` (tension-only); snaps above `T_max = σ_silk·A`. Verified: 1 N under limit holds; stretched past `T_max = 2 N` snaps.
- **As built (M5).** Antenna = fan of 5 rays (±70°, 1.5 body lengths) from the head; every hit is stored in a 0.25 L grid with its material, and a *touch-only* room draws only those points. Tether = RMB to fire (ray from the rear spinneret toward the cursor, range 130 L, a gameplay value), RMB again to cut, Q/C reel in/out (5 L/s, winch limited to 70% of Tmax). Rope rest length starts at the shot distance (taut, zero tension); `k = E·A/l0`, `c = 2ζ√(k·m)` (ζ = 0.3), force acts at the spinneret so the body pendulums and spins. Silk diameter = 4e-4 L, σ = 1 GPa, E = 10 GPa (placeholders).
- **Measured.** Tmax = 3.14 mN at ×1 = 32 body weights (static safety factor ∝ 1/size). A hanging ant settles at l − l0 = mg/k (0.940 vs 0.937 mm, closed form). ×10 still lifts (T = 0.33 Tmax); a ×40 ant is not liftable (winch limit 0.56 body weights) and one that hangs from silk snaps at 0.8 body weights. Silk lifts the ant 118 body lengths up a dusty wall in ~24 s.
- **Lesson.** Pendulum swing energy, rope stretch as spring, why a thin silk is strong *for its size* but still has a hard limit.
- **Hardware.** Whisker/strain-gauge or IR time-of-flight array + a tether spool with current-sensed tension.

## 7. Telemetry and the "why" engine

- `Telemetry`: ring buffers (last ~10 s, decimated from the 480 Hz step) for `speed, Re, Fadh/mg (SF), Ftrac/μN, E_muscle, P, Gload, tension`.
- **Limiting-factor analyser** runs on challenge failure: ranks candidate causes by margin, e.g. *"Fell at t=3.2 s: adhesion SF 0.7 at 142° pull angle (peel-limited). Try approaching in shear."*
- Every trait emits `explain(): string[]` in plain language — this is the "learning lab" half of the product.
- Replays: store `InputFrame[]` + RNG seed; the pure core makes replay bit-reproducible (needs only a fixed step and seeded noise).

## 8. Challenge format (data, not code)

```json
{
  "id": "ceiling-crossing-01",
  "species": "ant", "scale": 1.0,
  "terrain": [{"type":"seg","a":[0,0],"b":[1,0],"mat":"glass"}],
  "goal": {"reach": {"x": 0.6, "y": 0.1}, "within_s": 30},
  "constraints": {"energy_j": 0.002},
  "lesson": "Shear vs. peel loading on ceilings"
}
```
Runner evaluates `goal`/`constraints` against telemetry and attaches the analyser's explanation.

**As built (M3).** `src/core/challenges.ts` holds the definitions as TypeScript data (species, scale, spawn, floor material, rules such as `noWalk`, `goal`, `timeLimit`), not JSON yet; goals are `ceilingFar | distance | height` on the centre of mass. `ChallengeRun.update(dt)` runs after every physics step. The analyser (`explainLoss`) reads the peel-event log, the per-jump log (cone, slip, apex vs vacuum) and the worst grip margin, and writes lines like *"Last pad to let go: t=17.1 s on glass, load … N > capacity … N at 82° pull angle: peel-limited"*, *"2 of 4 aims were outside the friction cone (17° from vertical on dusty, μ=0.3)"*, *"drag took 18% (Reynolds ≈ 253)"*.

| Challenge | Start | Goal | What it teaches | Scripted-bot result |
|---|---|---|---|---|
| 1 Ceiling crossing | ant ×1, floor | on the ceiling at ≥60% of the width, 45 s | peel vs shear; a ×1.5 ant cannot climb the wall (margin 1.03×) | wins in ~19 s at ×1; ×1.5 loses |
| 2 Dusty hopper | flea, dusty floor, walking disabled | 45 cm from start, 20 s | friction cone (17°) | cone-edge hops win in ~7 s; straight-up hops reach 9 cm |
| 3 Same legs, bigger body | flea ×1, clean floor | COM 18 cm up, one jump | drag ∝ L² vs weight ∝ L³ | ×1 reaches 15.1 cm (drag took 18%); ×5 wins |
| 4 Size limit (M4) | fly ×8, floor | hover at 20 cm for 2 s, 30 s | hover power/kg ∝ √size vs fixed muscle power | ×8 cannot lift off (51 W/kg needed vs 45); ×3 wins in ~3 s |
| 5 Blind forager (M5) | ant ×1, dark room | feel the sugar patch (right wall, half height), 90 s | sensing reach (1.5 L) vs speed; dust patch is a hazard | right wall wins in ~13 s; left wall stalls at the dust decoy; floor pacing times out |
| 6 Silk ladder (M5) | ant ×1, both walls dusty | reach the top, 60 s | silk strength ∝ L² vs weight ∝ L³ | silk + winch wins in ~24 s at ×1 and ×10; ×40 cannot lift |

## 9. Species presets

Start with 3 only: **ant** (climb), **flea/cricket-like jumper** (jump), **fly** (flight). `sense` is a shared module any of them can equip. Presets = `{L, mass, pads, wing, spring, energyBudget}`; all derived quantities (areas, inertia) come from `scaleBug`, never hand-typed.

## 10. Testing strategy
- Node-run unit tests on `core/`: hover frequency vs. closed form, SF scaling slope, friction-cone clamp, tether snap, energy conservation of a frictionless jump (drag off).
- Golden replay: a recorded input script must produce identical final state across runs.
- Dev overlay toggles: pad states, force vectors, contact normals, step count/alpha.

## 11. Milestones (don't over-build)

| M | Deliverable | Done when |
|---|---|---|
| M0 ✅ | Loop + canvas + terrain + one rigid body falling with drag | Fixed step stable; Re/drag readout correct |
| M1 ✅ | `climb` + A/D/W/S + pad overlay + scale slider + mouse peel test | Ant sticks to wall, ceiling; ×100 ant falls on the wall, ×3 on the ceiling; floor→wall→ceiling traversal works |
| M2 ✅ | `jump` with Space charge, mouse aim, cone overlay + trajectory preview | Slip-on-shallow-angle works and is explained (dusty floor); takeoff speed size-independent; drag penalty shrinks with size |
| M3 ✅ | "Why" analyser + challenge runner + 3 challenges (ceiling crossing, dusty hopper, same legs bigger body) | Each challenge is won by a scripted bot, lost by a wrong strategy, and the failure text names the limiting factor with numbers |
| M4 ✅ | `flight` tier 1 | Hover with frequency/power trade-off; size limit demonstrable; fuel and power caps |
| M5 ✅ | `sense` (antenna + silk tether) | Touch-only course completable; silk snaps above Tmax; scaling lesson shown |
| M6 ✅ | Export `params.json` per trait for Phase 2 | Same JSON loads in a bench-test script (`scripts/bench.ts`); export → import reproduces every species exactly; predictions match the sim; calibration changes what the sim does |

## 12. Trade-offs and risks (stated plainly)
- **Hand-rolled contacts** are more work and need care (penalty springs are stiff; clamp friction). Payoff: transparent physics. Fallback: swap contact solving for Planck.js but keep trait force models.
- **2D side view** can't show yaw/roll honestly; flight roll in 2D is a simplification (treated as asymmetric thrust → torque).
- **Quasi-steady aerodynamics** is wrong in detail (unsteady effects matter at these Re); good enough for scaling lessons, not for predicting a real wing.
- **Placeholder parameter values** (Gc, τ, k, η) are order-of-magnitude. Tag each with `source: 'placeholder'` until sourced from literature or your bench tests.

## 13. Next experiments
1. **Bench-check the in-sim claim "the peel-loaded (ceiling) size limit is at least 10× lower than the shear-loaded (wall) one"**: stick the same tape pad to 3D-printed bodies at 3–4 scales, load one in pure shear (wall) and one in peel (ceiling), and compare the failure scale ratio to the sim's. If it disagrees, fit Gc and τ to the measurements and remove the `placeholder` tags.
1b. M6 is done (`src/core/params.ts`, `scripts/bench.ts`, `params/*.json`, `docs/phase2-bench-protocol.md`). Next build step: the standalone 3D flight sandbox (see phase1-3d-plan.md); the bench numbers from item 1 feed it through `params.json`. A live telemetry graph panel (ring buffers, section 7) is still undone; the analyser works from event logs for now.
2. Check the jump friction-cone clamp against a simple physical test: a small spring-loaded launcher on glass vs. sandpaper at shallow angles, and fit the stroke length (the peak-g estimate depends on it).

## 14. params.json (M6)
- **Schema `bugslife.params/1`:** `species` (name, `scale_vs_base`, L, mass, room width), `traits.{climb,jump,flight,sense}` in SI units (flight is `null` for a wingless body), `sources` (a tag per parameter path), `predictions`, `calibration` (log of replaced values).
- **Export bakes the scaled absolute values.** `importParams` returns a `Species` to be run at scale 1, so a file means the same thing in the browser, the headless tests and a bench script. Round trip is exact (tested for all species at ×1 and ×4).
- **Predictions are derived, never read back.** `predict()` uses `padCapacity`, `jumpConeMax`, `hover` and the silk formulas the sim uses; tests check the sim against them (ceiling safety factor, takeoff speed and peak g, dusty cone to 0.5°, hover frequency and power, silk Tmax). If a prediction and the sim ever disagree, one of them has a bug.
- **Calibration replaces one parameter per measurement** (Gc from peel pull-off, τ from shear, springE from takeoff speed, CL from thrust, CD from aero power, σ from silk break load; also mass and L), tags it `measured`, logs old and new, and recomputes predictions. Import validates every number (schema, positive and finite).
- **Silk is now per-species** (`Species.silk` overrides the defaults in `sense.ts`), which is what lets a calibrated thread reach the simulator.

