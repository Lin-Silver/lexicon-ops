// Second batch of CC0 Poly Haven props (interiors, streets, port). Skips sets larger than LIMIT bytes.
import fs from 'node:fs/promises';
import path from 'node:path';

const OUT = path.resolve('public/assets/models');
const LIMIT = 30e6;
const MODELS = process.argv.slice(2).length ? process.argv.slice(2) : [
  'wooden_bookshelf_worn', 'book_encyclopedia_set_01', 'decorative_book_set_01', 'SchoolDesk_01', 'WoodenTable_01', 'WoodenTable_02',
  'GreenChair_01', 'Sofa_01', 'metal_stool_01', 'painted_wooden_cabinet', 'water_manhole_cover', 'covered_car', 'hand_truck',
  'fire_alarm', 'korean_fire_extinguisher_01', 'mounted_fluorescent_lights', 'hanging_industrial_lamp', 'industrial_wall_lamp',
  'caged_hanging_light', 'ocean_buoy', 'lateral_sea_marker', 'old_bed_frame', 'wooden_picnic_table', 'outdoor_table_chair_set_01',
  'modular_street_seating', 'trashbag', 'cement_bag', 'ladder_sectioned_01', 'tool_cart', 'concrete_road_barrier_02', 'security_light',
  'street_lamp_02', 'utility_box_02', 'planter_box_01', 'potted_plant_01', 'Television_01', 'projector_screen', 'wall_clock',
  'wheelchair_01', 'vintage_crutches_01', 'ship_pinnace', 'life_jacket', 'overhead_crane', 'modular_pipes', 'modular_airduct_rectangular_01',
  'modular_electricity_poles', 'modular_fire_escape', 'modular_metal_gutter', 'wooden_crate_02', 'plastic_crate_02', 'wooden_barrels_01',
  'old_military_compressor', 'portable_searchlight', 'small_lpg_tank', 'rollershutter_door', 'industrial_coffee_table', 'steel_frame_shelves_02',
  'worn_metal_rack', 'metal_tool_chest', 'drill_press_01', 'bench_vice_01', 'portable_welding_cart', 'compost_bags', 'garden_hose_wall_mounted_01',
  'exterior_aircon_unit', 'power_box_01', 'security_camera_02', 'office_notepads', 'stationery_supplies', 'clipboard', 'desk_lamp_arm_01',
  'modern_wooden_cabinet', 'chinese_cabinet', 'plastic_monobloc_chair_01', 'folding_wooden_stool', 'jug_01', 'can_rusted', 'oil_tin',
  'cleaner_tin_01', 'multi_cleaner_5_litre', 'plastic_jerrycan', 'propane_tank', 'old_tyre', 'rusted_wheel_rim_01',
];

async function get(url, dest, tries = 4) {
  try { await fs.access(dest); return; } catch {}
  let r;
  try { r = await fetch(url); } catch (e) { if (tries > 0) return get(url, dest, tries - 1); throw e; }
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, Buffer.from(await r.arrayBuffer()));
}

for (const id of MODELS) {
  try {
    const f = await (await fetch(`https://api.polyhaven.com/files/${id}`)).json();
    const g = f.gltf?.['1k']?.gltf;
    if (!g) { console.log('no gltf', id); continue; }
    const total = Object.values(g.include).reduce((a, v) => a + v.size, 0);
    if (total > LIMIT) { console.log('skip', id, (total / 1e6).toFixed(1), 'MB'); continue; }
    const dir = `${OUT}/${id}`;
    await get(g.url, `${dir}/${id}.gltf`);
    await Promise.all(Object.entries(g.include).map(([rel, v]) => get(v.url, `${dir}/${rel}`)));
    console.log('ok', id, (total / 1e6).toFixed(1), 'MB');
  } catch (e) { console.log('fail', id, e.message); }
}
