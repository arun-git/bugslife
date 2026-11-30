// A real-scale kitchen (metres). To a 2.5 mm fruit fly the counter is 360 body lengths high and the room is
// 1,800 body lengths across: the same room you are sitting near, at the size the bug lives in.
// Axes: x along the back wall (left -> right), y up, z out from the back wall into the room.
import type { Shape } from './room.ts';
import { box, cyl } from './room.ts';
import type { V3 } from './v3.ts';
import { v3 } from './v3.ts';

export const ROOM = { x0: -1.0, x1: 3.5, y1: 2.5, z1: 3.5 };
const T = 0.2;   // wall slab thickness (outside the room)

export function kitchenShapes(): Shape[] {
  const s: Shape[] = [];
  // room shell (slabs outside the room so the inside faces are the walls)
  s.push(box('floor', [ROOM.x0 - T, -T, -T], [ROOM.x1 + T, 0, ROOM.z1 + T], 0xb9a27f, 'tile'));
  s.push(box('ceiling', [ROOM.x0 - T, ROOM.y1, -T], [ROOM.x1 + T, ROOM.y1 + T, ROOM.z1 + T], 0xf3f1ea, 'paint'));
  s.push(box('back wall', [ROOM.x0 - T, 0, -T], [ROOM.x1 + T, ROOM.y1, 0], 0xe8e2d4, 'paint'));
  s.push(box('front wall', [ROOM.x0 - T, 0, ROOM.z1], [ROOM.x1 + T, ROOM.y1, ROOM.z1 + T], 0xe8e2d4, 'paint', { hidden: true }));
  s.push(box('left wall', [ROOM.x0 - T, 0, 0], [ROOM.x0, ROOM.y1, ROOM.z1], 0xdcd6c6, 'paint'));
  s.push(box('right wall', [ROOM.x1, 0, 0], [ROOM.x1 + T, ROOM.y1, ROOM.z1], 0xdcd6c6, 'paint'));

  // counter run along the back wall
  s.push(box('counter cabinets', [0, 0.1, 0], [1.8, 0.86, 0.57], 0x5b7a8c, 'paint'));
  s.push(box('kick board', [0, 0, 0], [1.8, 0.1, 0.5], 0x2f3d46, 'paint'));
  s.push(box('worktop', [-0.02, 0.86, 0], [1.82, 0.9, 0.6], 0xd8d2c4, 'wood'));
  s.push(box('splashback', [0, 0.9, 0], [1.8, 1.45, 0.01], 0xcfe0e3, 'tile'));
  s.push(box('upper cabinet', [0, 1.45, 0], [0.9, 2.2, 0.35], 0x5b7a8c, 'paint'));
  s.push(box('cabinet handle', [0.42, 1.5, 0.35], [0.48, 1.51, 0.37], 0xb8b8b8, 'metal'));
  s.push(box('range hood', [1.1, 1.6, 0], [1.7, 1.75, 0.5], 0x9aa3a8, 'metal'));
  s.push(box('hood chimney', [1.3, 1.75, 0], [1.5, 2.5, 0.25], 0x9aa3a8, 'metal'));

  // fridge on the left
  s.push(box('fridge', [-0.85, 0, 0], [-0.1, 1.85, 0.7], 0xe9edf0, 'metal'));
  s.push(cyl('soda can', -0.6, 0.2, 1.85, 1.97, 0.033, 0xc8102e, 'metal'));
  s.push(box('fridge handle', [-0.2, 1.05, 0.7], [-0.17, 1.4, 0.74], 0xb8b8b8, 'metal'));

  // things on the worktop
  s.push(box('bread board', [0.05, 0.9, 0.22], [0.38, 0.92, 0.5], 0xa0703c, 'wood'));
  s.push(cyl('fruit bowl', 0.62, 0.3, 0.9, 0.98, 0.13, 0xc96a3b, 'ceramic'));
  s.push(cyl('orange', 0.58, 0.28, 0.98, 1.03, 0.04, 0xf08a24, 'plant'));
  s.push(cyl('mug', 1.0, 0.36, 0.9, 1.0, 0.045, 0xe4572e, 'ceramic'));
  s.push(cyl('sugar bowl', 1.32, 0.2, 0.9, 0.97, 0.06, 0xf5f5f0, 'ceramic'));
  s.push(cyl('kettle', 1.58, 0.38, 0.9, 1.12, 0.09, 0x3d4a52, 'metal'));

  // dining table in the room
  const tx0 = 1.4, tx1 = 2.8, tz0 = 1.8, tz1 = 2.7, ty = 0.76;
  s.push(box('table top', [tx0, ty - 0.04, tz0], [tx1, ty, tz1], 0x8a5a33, 'wood'));
  for (const [x, z] of [[tx0 + 0.05, tz0 + 0.05], [tx1 - 0.05, tz0 + 0.05], [tx0 + 0.05, tz1 - 0.05], [tx1 - 0.05, tz1 - 0.05]])
    s.push(box('table leg', [x - 0.03, 0, z - 0.03], [x + 0.03, ty - 0.04, z + 0.03], 0x6e4526, 'wood'));
  s.push(cyl('plate', 2.4, 2.3, ty, ty + 0.012, 0.12, 0xffffff, 'ceramic'));
  s.push(cyl('vase', 1.8, 2.05, ty, ty + 0.22, 0.05, 0x4f86a8, 'glass'));
  s.push(cyl('flower stem', 1.8, 2.05, ty + 0.22, ty + 0.38, 0.004, 0x3f7d3a, 'plant'));
  s.push(cyl('flower', 1.8, 2.05, ty + 0.38, ty + 0.4, 0.035, 0xf6c445, 'plant'));

  // pendant lamp over the table (cord + shade); the bulb glows
  s.push(cyl('lamp cord', 2.1, 2.25, 1.85, ROOM.y1, 0.004, 0x222222, 'fabric'));
  s.push(cyl('lamp shade', 2.1, 2.25, 1.72, 1.85, 0.17, 0x2c2c2c, 'metal'));
  s.push(cyl('bulb', 2.1, 2.25, 1.68, 1.72, 0.035, 0xfff3c4, 'glass', { emissive: 0xfff0b0 }));

  // window on the right wall
  s.push(box('window', [ROOM.x1 - 0.005, 1.0, 1.0], [ROOM.x1, 2.0, 2.2], 0xbfe3ff, 'glass', { emissive: 0x8fc8f0 }));
  s.push(box('window sill', [ROOM.x1 - 0.12, 0.97, 0.95], [ROOM.x1, 1.0, 2.25], 0xf4f4f4, 'wood'));
  return s;
}

export interface Checkpoint { id: string; name: string; pos: V3; r: number; land?: boolean; lesson: string }
export interface SugarSpot { name: string; pos: V3; r: number }

export const START: V3 = v3(0.2, 0.92 + 0.0013, 0.36);

/** The course. Ordered; `land` means you must touch down inside the sphere (the final window sill). */
export const CHECKPOINTS: Checkpoint[] = [
  { id: 'bowl', name: 'Fruit bowl', pos: v3(0.62, 1.1, 0.3), r: 0.05,
    lesson: 'Each wing beat lasts under 4 ms. At 275 beats per second your wings must move air fast enough to carry your weight: L = ½ρC<sub>L</sub>SU².' },
  { id: 'mug', name: 'Mug rim', pos: v3(1.0, 1.06, 0.36), r: 0.045,
    lesson: 'Your Reynolds number is around 20 to 50. Air feels thick and syrupy at this size, so you stop almost as soon as you stop flapping.' },
  { id: 'cabinet', name: 'Top of the cabinet', pos: v3(0.45, 2.3, 0.2), r: 0.06,
    lesson: 'Climbing 1.4 m stores only 17 µJ of potential energy, about 2% of your tank. Almost all your power goes into swinging the wings through the air (profile power ∝ U³).' },
  { id: 'fridge', name: 'Fridge handle', pos: v3(-0.12, 1.25, 0.82), r: 0.05,
    lesson: 'Flying, hovering and climbing all burn fuel at about the same rate. Your reserve is roughly 40 seconds in the air, so plan your stops.' },
  { id: 'lamp', name: 'Under the lamp', pos: v3(2.1, 1.55, 2.25), r: 0.06,
    lesson: 'If you fell from here you would hit only about 3 m/s. Drag soon balances the weight of a body this small. A fall that would hurt a person does nothing to a fly.' },
  { id: 'flower', name: 'The flower', pos: v3(1.8, 1.2, 2.05), r: 0.05,
    lesson: 'Real flies steer with tiny changes in each wing\'s stroke. Here the stroke plane tilts up to 40° to push you sideways, and you lose a little lift to do it.' },
  { id: 'window', name: 'Land on the window sill', pos: v3(3.44, 1.0, 1.6), r: 0.12, land: true,
    lesson: 'Every metre you fly is 400 of your body lengths. For a person, 400 body lengths is about 700 m.' },
];

export const SUGAR: SugarSpot[] = [
  { name: 'sugar bowl', pos: v3(1.32, 0.97, 0.2), r: 0.06 },
  { name: 'jam on the plate', pos: v3(2.4, 0.772, 2.3), r: 0.12 },
  { name: 'orange', pos: v3(0.58, 1.03, 0.28), r: 0.04 },
  { name: 'spilled soda on the fridge', pos: v3(-0.45, 1.85, 0.35), r: 0.1 },
];
