// Downloads CC0 assets from Poly Haven (https://polyhaven.com) into public/assets.
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT = path.resolve('public/assets');
const HDRI = 'kloofendal_48d_partly_cloudy_puresky';
const TEXTURES = [
  'leafy_grass', 'asphalt_02', 'concrete_floor_worn_001', 'container_side', 'corrugated_iron_02',
  'concrete_wall_008', 'worn_tile_floor', 'wood_floor_deck', 'rock_face', 'metal_plate',
  'coast_sand_01', 'red_brick_03', 'painted_metal_shutter', 'painted_plaster_wall', 'rusty_metal_02',
  'herringbone_brick', 'concrete_pavement', 'gravel_floor', 'forest_ground_04', 'clay_roof_tiles', 'roof_tiles',
  'white_plaster_02', 'yellow_plaster', 'large_grey_tiles', 'laminate_floor_02', 'metal_grate_rusty', 'rusty_metal_sheet',
  'green_metal_rust', 'painted_concrete', 'red_sand', 'grass_path_2', 'patterned_concrete_pavers', 'factory_brick',
  'wood_table', 'brushed_concrete', 'road_damaged', 'dirty_concrete', 'wooden_planks', 'rough_concrete', 'plastered_wall',
  'beige_wall_001', 'stone_tiles', 'rubber_tiles', 'oak_wood_planks', 'dark_wood',
];
// close-up surfaces also get 2K colour + normal maps (used on High/Ultra)
const HERO_2K = [
  'leafy_grass', 'asphalt_02', 'concrete_wall_008', 'painted_plaster_wall', 'worn_tile_floor', 'corrugated_iron_02',
  'red_brick_03', 'container_side', 'concrete_pavement', 'herringbone_brick', 'laminate_floor_02', 'factory_brick',
  'yellow_plaster', 'white_plaster_02', 'clay_roof_tiles', 'brushed_concrete', 'road_damaged',
];
const MODELS = [
  'wooden_crate_01', 'wooden_military_crate', 'old_military_crate', 'ammo_box', 'Barrel_01', 'barrel_03',
  'metal_jerrycan', 'cardboard_box_01', 'drawer_cabinet', 'metal_tool_chest', 'metal_toolbox',
  'steel_frame_shelves_01', 'metal_office_desk', 'SchoolChair_01', 'concrete_road_barrier',
  'street_lamp_01', 'exterior_aircon_unit', 'utility_box_01', 'fire_hydrant', 'lifebuoy',
  'old_tyre', 'propane_tank', 'portable_generator', 'fir_tree_01', 'shrub_01', 'shrub_02',
  'grass_medium_01', 'boulder_01', 'coast_rocks_01', 'medical_box', 'service_pistol',
  'bolt_action_rifle_7_62', 'old_gas_mask', 'classic_laptop', 'security_camera_01', 'power_box_01',
  'plastic_crate_01', 'metal_trash_can', 'industrial_storage_cart', 'flood_lights', 'binder_notebook',
];

async function get(url, dest, tries = 4) {
  try { await fs.access(dest); return; } catch {}
  let r;
  try { r = await fetch(url); } catch (e) { if (tries > 0) return get(url, dest, tries - 1); throw e; }
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, Buffer.from(await r.arrayBuffer()));
}
const files = async (id) => (await fetch(`https://api.polyhaven.com/files/${id}`)).json();

const h = await files(HDRI);
await get(h.hdri['2k'].hdr.url, `${OUT}/hdri/sky.hdr`);
console.log('hdri ok');

for (const id of TEXTURES) {
  const f = await files(id);
  await get(f.Diffuse['1k'].jpg.url, `${OUT}/textures/${id}/diff.jpg`);
  await get(f.nor_gl['1k'].jpg.url, `${OUT}/textures/${id}/nor.jpg`);
  await get(f.arm['1k'].jpg.url, `${OUT}/textures/${id}/arm.jpg`);
  console.log('tex', id);
}
for (const id of HERO_2K) {
  const f = await files(id);
  await get(f.Diffuse['2k'].jpg.url, `${OUT}/textures/${id}/2k/diff.jpg`);
  await get(f.nor_gl['2k'].jpg.url, `${OUT}/textures/${id}/2k/nor.jpg`);
  console.log('tex 2k', id);
}

for (const id of MODELS) {
  const f = await files(id);
  const g = f.gltf['1k'].gltf;
  const total = Object.values(g.include).reduce((a, v) => a + v.size, 0);
  if (total > 40e6) { console.log('skip (too large)', id, total); continue; }
  const dir = `${OUT}/models/${id}`;
  await get(g.url, `${dir}/${id}.gltf`);
  await Promise.all(Object.entries(g.include).map(([rel, v]) => get(v.url, `${dir}/${rel}`)));
  console.log('model', id);
}
