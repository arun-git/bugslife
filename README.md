# Live a Bug's Life — Phase 1 simulator (M0–M6)

Physics-first 2D side-view bug simulator. Hand-rolled SI-unit physics, fixed 480 Hz timestep, no runtime dependencies.

## Run
```bash
npm install
npm run dev          # http://localhost:5173
npm test             # headless physics regression tests (Node 22+)
npm run build        # typecheck + production build
npm run pars         # solver time and 3-star par for every campaign level
npm run standalone   # one self-contained dist/live-a-bugs-life.html (double-click to play)
```
Deep links: `index.html#spawn=ceiling&scale=10&species=flea&floor=dusty` (spawn = floor | left | ceiling | right, species = ant | flea | fly, challenge = ceiling-crossing | dusty-hopper | high-jump | size-limit, floor = paper | glass | dusty).

## Publish
- **GitHub Pages:** `.github/workflows/pages.yml` builds, tests and deploys on every push to `main`. Turn it on once in Settings > Pages > Source = GitHub Actions (private repos need a paid plan for Pages).
- **itch.io:** `npm run standalone`, then upload `dist/live-a-bugs-life.html` as an HTML game (rename it `index.html` or zip it). Suggested embed size 1280×800.

The game opens on a title screen with a 5-step tutorial (`src/app/tutorial.ts`); any `#…` deep link skips the title. Esc returns to the menu.

**Campaign** (`src/campaign/campaign.ts`): 21 levels in 5 chapters (Climb, Jump, Fly, Feel, Silk) built from the six built-in challenges and the bot-validated `e5/accepted/` specs. ★ = goal reached, ★★★ = within `par3`, ★★ = halfway between `par3` and the time limit. `par3` is 1.5× the scripted solver's time (`npm run pars` prints them; `npm test` checks the solver still earns 3 stars everywhere). The first level of each chapter is open and each win unlocks the next; progress is kept in the browser's localStorage. The scale slider is only shown on the two levels whose lesson is changing size (2-6, 3-5).

## Controls
WASD / arrows walk and climb (screen-relative) · hold mouse = pull the bug toward the cursor (up to 30 body weights; a peel test) ·
**hold Space** winds the jump spring (aim with the mouse; the friction cone and the vacuum-vs-drag arc are drawn), **release** jumps · E toggle pad adhesion · F force overlay · T slow motion · R reset. Slider / ×N buttons = square-cube scale lab.

## Layout (dependencies point down only)
- `src/core/` pure simulation, no DOM: `physics.ts` (drag, Kendall peel, jump, jump cone, hover, tether, FixedStep), `terrain.ts`, `bug.ts`, `world.ts`, `traits/climb.ts`, `traits/jump.ts`
- `src/input/collector.ts` DOM events -> `InputFrame`
- `src/render/renderer.ts` Canvas 2D, reads world only
- `src/app/main.ts` rAF loop wiring
- `tests/headless.ts` regression checks (holds, scale sweep, corners, pull/peel, determinism, jump speed/cone/drag)

## Model in one paragraph
Four sticky pads in two gait groups. Each attached pad is a damped spring to a surface anchor; its demanded force is checked against capacity
(Kendall peel `Gc*b/(1-cos θ)` capped by shear `τA`, plus friction `μN` when pushing). Over capacity = the pad peels. Walking is thrust applied at the
stance pads (so traction limits apply), speed is Froude-scaled (`0.25*sqrt(gL)`). All pad parameters are placeholders (`source: 'placeholder'`).

## Jump model (M2)
Spring energy `E = Emax·f²` (f = charge 0..1, wound over 0.8 s), `v0 = sqrt(2·η·E/m)` with η = 0.6. Spring energy scales with body mass (`springE` J/kg), so
takeoff speed is size-independent, while drag (∝ L² vs weight ∝ L³) makes small bodies lose far more height. The feet can push at an angle `β` from the surface
normal only while `F·sin β ≤ μ·F·cos β + S` (S = adhesive shear of the attached pads); beyond that the foot slips and the launch clamps to the cone edge.
Sticky clean pads give a ~90° cone; a dusty floor leaves only friction (cone ≈ atan μ).

## Challenges (M3)
Pick one in the **Mode** menu (or deep-link `#challenge=ceiling-crossing | dusty-hopper | high-jump`). Each is data in `src/core/challenges.ts`
(species, scale, start, floor material, rules, goal, time limit); a generic runner checks the goal every physics step and, on failure, the analyser
names the limiting factor with numbers: the last pad to let go (load vs capacity, pull angle, peel- or shear-limited), launches that fell outside the
friction cone, or how much of the ballistic height drag took. Every challenge is solved (and its failure path hit) by a scripted bot in `tests/headless.ts`.

Also new in M3: a self-righting reflex (a bug on its back flips after 0.3 s), Coulomb friction on ungripped contact (landings skid to a stop), a 120-body-length
tall room (300 wide for the flea), and always-inward surface normals.

## Flight (M4)
Pick **Fly** and press **V** to start the wings; W/S climb or descend, A/D fly sideways, V stops (the feet regrip when you land). It is a fly-by-wire
model: you command a velocity, the controller computes the thrust vector, and the quasi-steady wing turns thrust into wing-beat frequency
(`L = ½ρ·CL·S·U²`, `U = 2Φ·f·r₂`). Profile power `P = ½ρ·CD·S·U³` is capped by the muscles (`pSpec` W/kg, placeholder 45) and drains a fuel store
(`fuelPerKg`, placeholder = 40 s of hover at ×1). Scaling the same shape: wing-beat frequency ∝ size^-½, power per kg ∝ size^+½, so a ×8 fly
(51 W/kg needed vs 45 available) cannot leave the floor. Challenge 4 ("Size limit") starts there. Tier 1 ignores induced power, wing-stroke
dynamics and body pitch dynamics (the body just leans with the stroke plane).

## Senses and silk (M5)
**Antenna:** a fan of five short rays (1.5 body lengths) from the head, always on. Whatever they, or the feet, touch is remembered with its material.
In *touch-only* challenges the room is not drawn at all, only the points you have palpated. **Silk:** right-click shoots a thread at the cursor
(right-click again cuts it), hold **Q** to reel in and **C** to pay out. The thread is a tension-only spring-damper `T = k(l - l0) + c*dl/dt` that snaps
above `Tmax = sigma*A`; its diameter scales with body length (4e-4 L, placeholder spider-dragline numbers: 1 GPa, 10 GPa), so strength grows as L²
and weight as L³: a ×1 ant has a ~31× safety factor, a ×40 ant cannot even be lifted (the winch refuses to load the silk beyond 70% of Tmax).
Challenges 5 (*Blind forager*) and 6 (*Silk ladder*) use these. The shot range (130 body lengths) is a gameplay value, not physics.

## Params and the bench (M6)
*Export params* in the UI (or `npm run params` for the shipped ×1 bodies in `params/`) writes a `bugslife.params/1` file: the body's size and mass, pad, jump, wing and silk numbers
in SI units, a `sources` tag for every parameter (`placeholder` / `literature` / `measured`), and a `predictions` block (pull-off per pad and surface, takeoff speed, friction cone,
hover frequency and power, thrust table, silk break load) computed with the same formulas the simulator uses. *Import params* runs any such file.
`npm run bench -- params/fly.json` prints the test sheet; add `--measured m.json [--out cal.json]` to compare measurements with the predictions and write a calibrated file.
The full procedure is in `docs/phase2-bench-protocol.md`. `src/core/params.ts` is pure TypeScript, so a Phase 2 control script can import it unchanged.


## 3D Kitchen Flight: art credits

The 3D beta (`/3d/`) lights the kitchen with a real interior HDRI and uses scanned PBR textures for the floor, tiles,
wood and walls. All of them are **CC0 (public domain) from [Poly Haven](https://polyhaven.com)**; authors and sources
are listed in [`public/3d/CREDITS.md`](public/3d/CREDITS.md). Before/after screenshots: [`docs/3d-look/`](docs/3d-look/).
