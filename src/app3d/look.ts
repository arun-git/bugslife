// Photo-real look for the 3D kitchen: image-based lighting, PBR materials, shadows and tone mapping.
// Rendering only: nothing here reads or changes the physics. The meshes still come from the same boxes and
// cylinders the fly collides with, so what you see is still exactly what you hit.
//
// Assets (all CC0, public domain, from Poly Haven: see public/3d/CREDITS.md):
//   env/lebombo_512.exr   interior HDRI "Lebombo" (512 x 256), used for ambient light and reflections
//   tex/<name>_{diff,nor,arm}.webp  PBR texture sets (colour, OpenGL normal, AO/roughness/metal packed)
import * as THREE from 'three';
import { EXRLoader } from 'three/examples/jsm/loaders/EXRLoader.js';
import type { Shape } from '../core3d/room.ts';

const BASE = new URL('./', location.href);   // the page lives at .../3d/, assets at .../3d/tex and .../3d/env

// ---------------------------------------------------------------- renderer, environment, lights
export function setupLook(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
  renderer.toneMapping = THREE.AgXToneMapping;          // filmic roll-off: bright window, no clipped highlights
  renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  // Image-based light: a real interior photographed in all directions lights and reflects off every surface.
  const pmrem = new THREE.PMREMGenerator(renderer);
  new EXRLoader().load(new URL('env/lebombo_512.exr', BASE).href, hdr => {
    hdr.mapping = THREE.EquirectangularReflectionMapping;
    const env = pmrem.fromEquirectangular(hdr).texture;
    // The open side of the room (the hidden front wall) shows the same interior, softly out of focus.
    scene.environment = env; scene.background = env;
    hdr.dispose(); pmrem.dispose();
  });
  scene.environmentIntensity = 0.55;
  scene.background = new THREE.Color(0x20252c);   // until the HDRI arrives
  scene.backgroundBlurriness = 0.12; scene.backgroundIntensity = 0.3;

  // Low fill so nothing goes pitch black before the HDRI has loaded (and under the cabinets).
  scene.add(new THREE.HemisphereLight(0xfff6e8, 0x6b5a45, 0.35));

  // Daylight through the window on the right wall (+x). The room shell does not cast shadows,
  // so this light "comes through" the window; furniture and objects do cast.
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.6);
  sun.position.set(6.5, 3.4, 1.1);
  sun.target.position.set(1.4, 0.4, 1.9);
  sun.castShadow = true;
  const sc = sun.shadow.camera;
  sc.left = -3.2; sc.right = 3.2; sc.top = 2.6; sc.bottom = -2.6; sc.near = 1; sc.far = 12;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.015; sun.shadow.radius = 3;
  scene.add(sun, sun.target);

  // Warm pendant bulb over the table.
  const bulb = new THREE.PointLight(0xffd59a, 1.6, 4.5, 1.6); bulb.position.set(2.1, 1.66, 2.25); scene.add(bulb);
}

// ---------------------------------------------------------------- texture sets
interface TexSet { map?: THREE.Texture; normalMap: THREE.Texture; arm: THREE.Texture }
const loader = new THREE.TextureLoader();
let maxAniso = 8;
const sets = new Map<string, TexSet>();
function texSet(name: string, withColour: boolean): TexSet {
  const key = `${name}:${withColour}`;
  let s = sets.get(key);
  if (s) return s;
  const load = (file: string, srgb: boolean) => {
    const t = loader.load(new URL(`tex/${file}.webp`, BASE).href);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = maxAniso;
    t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    return t;
  };
  s = { map: withColour ? load(`${name}_diff`, true) : undefined, normalMap: load(`${name}_nor`, false), arm: load(`${name}_arm`, false) };
  sets.set(key, s);
  return s;
}

/** A surface "look": which texture set, how many metres one copy of the texture covers, and finish. */
interface Look {
  tex?: string; colour?: boolean;   // colour=false: use the shape's own colour with the texture's relief/roughness only
  span: number;                     // metres per texture repeat (real-world scale of the material)
  rough?: number; metal?: number;   // untextured: roughness; textured: multiplier on the scanned roughness map
  clearcoat?: number; normal?: number;
  grainAlongX?: boolean;            // on horizontal faces, run the texture's vertical grain along x (long worktop)
}
const WOOD_LIGHT: Look = { tex: 'oak_veneer_01', colour: true, span: 0.9, clearcoat: 0.35, grainAlongX: true };
const WOOD_DARK: Look = { tex: 'wood_table_001', colour: true, span: 0.8, clearcoat: 0.1, grainAlongX: true };
const PLASTER: Look = { tex: 'painted_plaster_wall', colour: false, span: 2.4, rough: 0.95, normal: 0.6 };   // map averages 0.92: matte emulsion
const PAINTED_UNIT: Look = { tex: 'painted_plaster_wall', colour: false, span: 1.2, rough: 0.55, normal: 0.25, clearcoat: 0.15 }; // satin cabinet paint

function lookFor(s: Shape): Look {
  switch (s.name) {
    case 'floor': return { tex: 'interior_tiles', colour: true, span: 1.6, normal: 1 };
    case 'splashback': return { tex: 'long_white_tiles', colour: true, span: 0.9, normal: 1, clearcoat: 0.4 };
    case 'worktop': case 'window sill': return WOOD_LIGHT;
    case 'table top': case 'table leg': case 'bread board': return WOOD_DARK;
    case 'back wall': case 'front wall': case 'left wall': case 'right wall': case 'ceiling': return PLASTER;
    case 'counter cabinets': case 'upper cabinet': case 'kick board': return PAINTED_UNIT;
    case 'fridge': return { span: 1, rough: 0.22, metal: 0, clearcoat: 0.8 };            // enamelled steel
  }
  switch (s.surface) {
    case 'metal': return { span: 1, rough: 0.28, metal: 0.9 };
    case 'ceramic': return { span: 1, rough: 0.12, clearcoat: 0.8 };
    case 'glass': return { span: 1, rough: 0.05 };
    case 'plant': return { span: 1, rough: 0.55 };
    case 'fabric': return { span: 1, rough: 0.95 };
    case 'tile': return { span: 1, rough: 0.3 };
    case 'wood': return WOOD_LIGHT;
    default: return { span: 1, rough: 0.8 };
  }
}

const SHELL = new Set(['floor', 'ceiling', 'back wall', 'front wall', 'left wall', 'right wall', 'window', 'window sill']);

export function materialFor(s: Shape): { mat: THREE.MeshPhysicalMaterial; look: Look; castShadow: boolean } {
  const look = lookFor(s);
  const mat = new THREE.MeshPhysicalMaterial({ roughness: look.rough ?? 1, metalness: look.metal ?? 0, clearcoat: look.clearcoat ?? 0, clearcoatRoughness: 0.25 });
  if (look.tex) {
    const t = texSet(look.tex, !!look.colour);
    if (t.map) mat.map = t.map; else mat.color.set(s.color);
    mat.normalMap = t.normalMap; const n = look.normal ?? 0.8; mat.normalScale.set(n, n);
    // ARM = ambient occlusion (R), roughness (G), metalness (B). All these sets are non-metal, so B is unused.
    // roughness multiplies the map: 1 keeps the scanned roughness, less makes the finish glossier.
    mat.roughnessMap = t.arm; mat.aoMap = t.arm; mat.aoMapIntensity = 0.7;
    mat.roughness = look.rough ?? 1; mat.metalness = 0;
    // Oiled wood reflects less than glass at grazing angles; full F0 made the table read white from bug height.
    if (look.grainAlongX) mat.specularIntensity = 0.45;
  } else mat.color.set(s.color);
  if (s.emissive) { mat.emissive = new THREE.Color(s.emissive); mat.emissiveIntensity = s.name === 'window' ? 3 : 2.2; }
  if (s.surface === 'glass' && s.name === 'vase') { mat.transparent = true; mat.opacity = 0.45; mat.depthWrite = false; }
  return { mat, look, castShadow: !SHELL.has(s.name) && !s.emissive };
}

export function setMaxAnisotropy(n: number) { maxAniso = Math.min(8, n); }

// ---------------------------------------------------------------- world-space UVs
/**
 * Replace a box/cylinder geometry's UVs with world-space coordinates (metres / span), so a texture keeps its real
 * size on every face whatever the box's proportions: the worktop's grain and a table leg's grain are the same scale.
 * `offset` is the mesh position (geometry is built around the origin).
 */
export function worldUVs(geo: THREE.BufferGeometry, offset: THREE.Vector3, look: Look, s: Shape) {
  const pos = geo.attributes.position, nor = geo.attributes.normal, uv = geo.attributes.uv;
  const k = 1 / look.span;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i) + offset.x, y = pos.getY(i) + offset.y, z = pos.getZ(i) + offset.z;
    const nx = Math.abs(nor.getX(i)), ny = Math.abs(nor.getY(i)), nz = Math.abs(nor.getZ(i));
    let u: number, v: number;
    if (ny > 0.5) {                                   // horizontal face
      if (look.grainAlongX) { u = z; v = x; } else { u = x; v = z; }
    } else if (s.kind === 'cyl') {                    // cylinder side: unroll around the axis
      u = Math.atan2(z - s.z, x - s.x) * s.r; v = y;
    } else if (nx > nz) { u = z; v = y; }             // faces looking along x
    else { u = x; v = y; }                            // faces looking along z
    uv.setXY(i, u * k, v * k);
  }
  uv.needsUpdate = true;
}
