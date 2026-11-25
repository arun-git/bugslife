# Phase 2 bench protocol: from `params.json` to measured numbers and back

Status: v0.1, written with M6. Every number in the shipped `params/*.json` is tagged `placeholder`. This document says how to replace them with measurements, one trait at a time, without building the whole robot first.

## The loop

1. **Export** the body you intend to build: in the simulator pick species + size slider, press *Export params* (or `npm run params` for the three shipped ×1 bodies). A bench robot is far bigger than an ant, so export at the size you will actually build; the file stores absolute SI values and `scale_vs_base`.
2. **Read the test sheet:** `npm run bench -- params/<file>.json`. It prints what the simulator predicts for every quantity below, with its source tag.
3. **Measure** (sections 1-5). Write the results into a small JSON file, only the fields you measured:
   ```json
   { "mass_kg": 0.052, "pad_pull_off_peel90_N": {"material": "paper", "N": 1.4},
     "takeoff_speed_m_s": 2.1, "thrust_N": {"f_Hz": 18, "N": 0.31}, "silk_break_N": 9.5 }
   ```
4. **Compare and calibrate:** `npm run bench -- params/<file>.json --measured bench/run1.json --out params/<file>-cal.json`. It prints measured/predicted per quantity (within 20% is marked ok), then writes a calibrated file: the pinned parameters are replaced, tagged `measured`, and logged in `calibration` with their old values.
5. **Import** the calibrated file in the simulator (*Import params*) and replay the challenges. The question is always: *does the lesson survive the new numbers?*

Rule: calibrate one subsystem at a time and keep the previous file. A parameter that comes out 3x off is a finding, not a nuisance; write it down before overwriting.

## What each measurement pins down

| Measured field | Parameter it replaces | Formula the sim uses | Bench method |
|---|---|---|---|
| `mass_kg`, `L_m` | species mass, body length | square-cube scaling hangs off these | scale to 0.01 g or better; ruler/calipers |
| `pad_pull_off_peel90_N` | pad `Gc` (adhesion energy, J/m2) | `F = Gc*b / (1 - cos(theta))`, theta = 90 deg | one pad glued to a rigid backing, pulled **perpendicular** to the surface at constant slow speed (about 1 mm/s) on a load cell; peak force; median of at least 5 |
| `pad_shear_N` | pad `tau` (shear strength, Pa) | `F = tau * area` | same pad, pulled **along** the surface; peak force; median of at least 5 |
| `takeoff_speed_m_s` | `springE_J_per_kg` (effective, includes efficiency) | `v0 = sqrt(2 * eta * E/m)`, eta = 0.6 | 240 fps phone video of the launcher, speed at the last frame in contact; or apex height with drag corrected |
| `thrust_N` | wing `CL` | `T = 0.5 * rho * CL * S * U^2`, `U = 2*Phi*f*r2` | wing driven on a lever over a load cell (or a precision scale) at a known frequency and stroke amplitude |
| `aero_power_W` | wing `CD` | `P = 0.5 * rho * CD * S * U^3` | electrical power times a **measured** drivetrain efficiency; skip it if you do not know the efficiency |
| `silk_break_N` | silk `sigma` | `Tmax = sigma * A` | pull the actual thread (monofilament, spider silk substitute) to breaking in a slow ramp; median of 5 |

Always measure pad forces on the same surface the simulator calls `paper`. The per-material multipliers for glass, dusty, sugar are themselves placeholders (the calibration divides by the material's multiplier, so measuring on a surface with an unverified multiplier hides one error inside another).

Two inputs to check by hand before calibrating: the silk calibration uses the file's `diameter_over_L`; set it to your real thread diameter divided by body length first. The thrust calibration uses the file's `Phi` (stroke amplitude, rad) and `r2` (radius of the second moment); set those to what your mechanism does before reading `CL` as a property of the wing.

## Experiments that test the *lessons*, not just the numbers

These are the claims the game teaches. Each one can fail on the bench, and that is the point.

1. **Ceiling vs wall (peel vs shear).** Same pad, same body mass, one rig hanging by shear, one by peel. Prediction from the sim: the size limit on the ceiling is at least 10x lower than on the wall (architecture doc, section 13.1). Add mass in steps until the pad lets go; compare the ratio, not the absolute values.
2. **Jump friction cone.** Launcher on glass vs sandpaper at shallow angles. Prediction: the foot slips when the launch direction is further from the surface normal than the cone half-angle printed by `npm run bench` (about 17 deg on the dusty surface for the ×1 flea numbers; it depends on the peak force, so on the stroke), and peak g depends on the stroke you really have (measure it).
3. **Thrust scales with f².** Three drive frequencies at fixed amplitude. If thrust does not follow f² (within about 15%), the quasi-steady model is wrong for your wing, and the flight lesson about hover frequency vs size needs a correction term.
4. **Hover power vs size.** Measure electrical power for the same wing at hover thrust with 2 wing sizes; the sim says power per kg rises with the square root of size.
5. **Silk (or any tether) strength vs weight.** Break loads of 3 thread diameters: strength should go as d^2 while the body you could hang from it goes as L^3.

## Not calibrated here (and why)

Charge efficiency `eta` and charge time of the jump spring (one number each; fix them by changing `springE` instead), silk damping ratio and reel speed (control choices on a robot), antenna reach (a design choice, not a property to be measured), muscle power limit `pSpec` and fuel store (an electric bench robot has a battery and motor curve instead; replace `pSpec`/`fuel` by hand from their datasheets and note it in `sources`).

## Safety

Springs that launch a body at 2 m/s and batteries that feed a motor at several amps are ordinary hobby hazards: eye protection for every jump and wing test, a shield or cage around the launcher, a fuse or current limit on the battery.
