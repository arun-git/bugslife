# Live a Bug's Life — 3D plan (Phase 1.5)

Status: step 2 (3D flight sandbox) has a first playable slice: the "Kitchen Flight" beta at `/3d/` (`src/core3d/`, `src/app3d/`, `tests/fly3d.ts`). In-plane 3D flight reproduces the 2D flight exactly (0 m deviation over 3 s). 3D climbing/jumping (step 3) not started.

## Decision
Do **not** convert the whole simulator to 3D now. Order of work:
1. Finish 2D M4–M6 (flight tier 1, `sense`, `params.json` export). `params.json` is the bridge to Phase 2 hardware and the 3D core will reuse it.
2. Build a **standalone 3D flight sandbox** (open space, no terrain). It is where 3D adds the most physics (roll/yaw/pitch stability, 6-DOF control, the thing a physical bio-bot must actually do) and it avoids the hardest 3D problem, surface transitions. It can share ideas and code with the separate flapping-wing hover simulation.
3. Only then do **3D climbing/jumping**, in the stages below.

Rejected: "2.5D" (extruding the 2D sim into a 3D look). It looks like 3D but teaches none of the 3D physics, which violates "physics first".

## What changes when the core goes 3D
| Area | 2D today | 3D needs | Difficulty |
|---|---|---|---|
| Math | `V{x,y}`, angle θ, scalar inertia | Vec3, quaternion orientation, inertia tensor, torque = r×F | Moderate |
| Legs | 4 pads in 2 gait groups | 6 legs, tripod gait (2 groups of 3) | Moderate |
| Terrain | CCW line segments | planes/triangles, closest point on triangle, box room | Moderate |
| Edges / corners | floor→wall→ceiling took many fixes in 2D | edges and 3-surface vertices, steering in the tangent plane | **Hardest** |
| Pad physics | peel angle + 1D shear | same peel law, 2D shear vector, circular friction cone | Easy |
| Jump | one aim angle | two aim angles, 3D cone and trajectory preview | Moderate |
| Controls | WASD + mouse in a plane | camera-relative movement in the surface plane, orbit camera, 3D aim | Moderate (UX risk) |
| Camera | fixed side view | third-person camera whose "up" follows the surface normal | Moderate–hard |
| Rendering | Canvas 2D | WebGL via three.js (renderer only; `core/` stays dependency-free) | Easy |
| Tests | 35 headless checks | rewrite for 3D | Moderate |

## Validation strategy (the important part)
The 2D build is the test oracle. A 3D bug confined to one plane must reproduce the 2D numbers:
- ceiling holds at ×1, falls by ×3; wall holds to ×30, falls at ×100 (scale sweep)
- ×1 ant crosses the ceiling in ≈19 s with the scripted bot; ×1.5 ant fails to climb (margin ≈1.03)
- dusty-floor friction cone ≈ atan(0.3) = 17°
- flea apex ≈ 82% / 94% / 99% of the vacuum height at ×1 / ×3 / ×10
If any of these drift, the 3D core has a bug.

## Stages for 3D climbing (after the flight sandbox)
1. `core3d`: Vec3/quaternion, box room, 6-leg standing and tripod walking on the floor. Gate: the scale-sweep numbers above.
2. Surface transitions: floor→wall→ceiling and edge/corner rules in 3D. Gate: the 2D traversal bot works in a plane, plus a corner-cutting bot.
3. 3D jump: aim from camera ray, 3D friction cone, trajectory preview. Gate: cone and apex numbers above.
4. Renderer and camera: three.js scene, surface-aligned camera, overlays (force vectors, cone as a mesh, pad bars).
5. Port the challenges: goal regions become 3D; the analyser text adds pull angle and shear direction.

## Risks
- Edge/corner transitions: the stage most likely to overrun.
- Camera disorientation when "up" follows the surface.
- three.js is a runtime dependency (accepted for the renderer only).
- Placeholder pad and spring parameters still carry the physics; 3D does not make them more accurate. Bench measurements matter more than dimensionality.
