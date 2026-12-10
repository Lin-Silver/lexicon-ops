import type { ItemDef, Tier, WeaponStats, AttachSlot } from './types';

/** All non-vocabulary items. Every gear name is itself an English word to learn. */
const defs: ItemDef[] = [];
const add = (d: ItemDef) => (defs.push(d), d);

// ---------- Weapons ----------
const weapon = (
  key: string, name: string, word: string, cn: string, tier: Tier, value: number, shop: number | undefined,
  w: number, h: number, ex: [string, string], stats: WeaponStats,
) => add({ id: `g:${key}`, kind: 'weapon', name, word, cn, tier, value, shop, w, h, example: ex, gear: { weapon: stats } });

weapon('verdict', 'VERDICT P9', 'verdict', '裁决；判决', 1, 9000, 12000, 2, 1,
  ['The jury reached a verdict after two days.', '陪审团两天后作出了裁决。'],
  { caliber: '9mm', damage: 30, rpm: 420, auto: false, mag: 15, velocity: 360, recoil: 1.4, spread: 1.6, reload: 1.6, ads: 0.82, model: 'pistol', slots: ['muzzle', 'mag'], secondary: true });
weapon('swift', 'SWIFT SMG', 'swift', '迅速的；敏捷的', 2, 24000, 32000, 3, 2,
  ['She gave a swift reply to the letter.', '她迅速回复了那封信。'],
  { caliber: '9mm', damage: 25, rpm: 850, auto: true, mag: 30, velocity: 400, recoil: 0.55, spread: 2.2, reload: 2.1, ads: 0.8, model: 'smg', slots: ['scope', 'muzzle', 'grip', 'mag', 'stock'] });
weapon('eloquence', 'ELOQUENCE AR', 'eloquence', '雄辩；口才', 3, 48000, 62000, 4, 2,
  ['He spoke with great eloquence at the meeting.', '他在会上发言极具口才。'],
  { caliber: '5.56', damage: 35, rpm: 680, auto: true, mag: 30, velocity: 880, recoil: 0.85, spread: 2.6, reload: 2.4, ads: 0.75, model: 'ar', slots: ['scope', 'muzzle', 'grip', 'mag', 'stock'] });
weapon('vigilant', 'VIGILANT DMR', 'vigilant', '警惕的；警觉的', 4, 78000, 96000, 5, 2,
  ['The guards remained vigilant all night.', '警卫们整夜保持警惕。'],
  { caliber: '7.62', damage: 58, rpm: 320, auto: false, mag: 20, velocity: 820, recoil: 1.9, spread: 3.2, reload: 2.7, ads: 0.62, model: 'dmr', slots: ['scope', 'muzzle', 'grip', 'mag', 'stock'] });
weapon('precision', 'PRECISION BR', 'precision', '精确；精准', 4, 70000, 88000, 5, 1,
  ['The machine cuts metal with great precision.', '这台机器切割金属非常精准。'],
  { caliber: '7.62', damage: 98, rpm: 48, auto: false, mag: 5, velocity: 860, recoil: 3.2, spread: 4, reload: 3.4, ads: 0.5, model: 'bolt', slots: ['scope', 'muzzle'] });

// ---------- Ammo: level names follow the language ladder Letter → Sentence ----------
export const AMMO_LEVEL_NAMES = ['Letter', 'Syllable', 'Word', 'Phrase', 'Clause', 'Sentence'];
const AMMO_LEVEL_CN = ['字母', '音节', '单词', '短语', '从句', '句子'];
const calibers: WeaponStats['caliber'][] = ['9mm', '5.56', '7.62'];
for (const cal of calibers) {
  for (let lv = 1; lv <= 6; lv++) {
    const base = cal === '9mm' ? 40 : cal === '5.56' ? 70 : 110;
    const per = Math.round(base * Math.pow(1.85, lv - 1));
    add({
      id: `g:ammo_${cal}_${lv}`, kind: 'ammo', name: `${cal} ${AMMO_LEVEL_NAMES[lv - 1]} L${lv}`,
      word: AMMO_LEVEL_NAMES[lv - 1].toLowerCase(), cn: `${AMMO_LEVEL_CN[lv - 1]}级弹药（穿透 ${lv}）`,
      tier: Math.min(5, lv - 1) as Tier, value: per, shop: lv <= 4 ? Math.round(per * 1.3) : undefined,
      w: 1, h: 1, stack: 60, gear: { ammo: { caliber: cal, level: lv, dmgMul: 1.06 - lv * 0.02 } },
    });
  }
}

// ---------- Armor & helmets ----------
const ARMOR: [string, string, string][] = [
  ['shield', 'Shield Vest', '盾；保护'], ['bulwark', 'Bulwark Vest', '壁垒；堡垒'], ['rampart', 'Rampart Plate', '城墙；壁垒'],
  ['fortress', 'Fortress Plate', '要塞；堡垒'], ['citadel', 'Citadel Plate', '城堡；大本营'], ['bastion', 'Bastion Plate', '棱堡；坚强堡垒'],
];
const HELM: [string, string, string][] = [
  ['visor', 'Visor Helmet', '面罩；帽舌'], ['sentry', 'Sentry Helmet', '哨兵；岗哨'], ['warden', 'Warden Helmet', '看守人；监护人'],
  ['guardian', 'Guardian Helmet', '守护者；监护人'], ['custodian', 'Custodian Helmet', '保管人；监护人'], ['sovereign', 'Sovereign Helmet', '君主；最高统治者'],
];
ARMOR.forEach(([word, name, cn], i) => {
  const lv = i + 1;
  add({ id: `g:armor_${lv}`, kind: 'armor', name: `${name} (Lv${lv})`, word, cn, tier: Math.min(5, i) as Tier,
    value: Math.round(6000 * Math.pow(2.1, i)), shop: lv <= 4 ? Math.round(7800 * Math.pow(2.1, i)) : undefined,
    w: 3, h: 3, gear: { armor: { level: lv, dur: 40 + i * 16, speed: 1 - i * 0.02 } } });
});
HELM.forEach(([word, name, cn], i) => {
  const lv = i + 1;
  add({ id: `g:helmet_${lv}`, kind: 'helmet', name: `${name} (Lv${lv})`, word, cn, tier: Math.min(5, i) as Tier,
    value: Math.round(4000 * Math.pow(2.1, i)), shop: lv <= 4 ? Math.round(5200 * Math.pow(2.1, i)) : undefined,
    w: 2, h: 2, gear: { armor: { level: lv, dur: 25 + i * 10, speed: 1 } } });
});

// ---------- Rigs & backpacks ----------
const container = (key: string, kind: 'rig' | 'backpack', name: string, word: string, cn: string, tier: Tier, value: number, w: number, h: number, gw: number, gh: number) =>
  add({ id: `g:${key}`, kind, name, word, cn, tier, value, shop: Math.round(value * 1.3), w, h, gear: { grid: { w: gw, h: gh } } });
container('rig_pouch', 'rig', 'Pouch Rig', 'pouch', '小袋；荷包', 0, 3000, 2, 2, 4, 2);
container('rig_harness', 'rig', 'Harness Rig', 'harness', '马具；挽具；利用', 2, 12000, 3, 2, 5, 2);
container('rig_arsenal', 'rig', 'Arsenal Rig', 'arsenal', '军火库；兵工厂', 3, 32000, 3, 3, 5, 3);
container('bag_satchel', 'backpack', 'Satchel', 'satchel', '书包；小背包', 0, 4000, 2, 2, 4, 4);
container('bag_rucksack', 'backpack', 'Rucksack', 'rucksack', '帆布背包', 2, 15000, 3, 3, 5, 5);
container('bag_haversack', 'backpack', 'Haversack', 'haversack', '干粮袋；背包', 3, 36000, 3, 3, 6, 5);
container('bag_expedition', 'backpack', 'Expedition Pack', 'expedition', '远征；探险队', 4, 72000, 4, 3, 6, 6);

// ---------- Medical ----------
const med = (key: string, name: string, cn: string, tier: Tier, value: number, w: number, h: number, heal: number, time: number, ex: [string, string]) =>
  add({ id: `g:${key}`, kind: 'med', name, word: name.toLowerCase(), cn, tier, value, shop: Math.round(value * 1.3), w, h, example: ex, gear: { med: { heal, time } } });
med('bandage', 'Bandage', '绷带', 0, 600, 1, 1, 20, 2.2, ['The nurse wrapped a bandage around his arm.', '护士在他手臂上缠了绷带。']);
med('painkiller', 'Painkiller', '止痛药', 1, 1800, 1, 1, 35, 2.8, ['She took a painkiller for her headache.', '她吃了一片止痛药来治头痛。']);
med('firstaid', 'First Aid Kit', '急救包', 2, 5200, 2, 1, 60, 4, ['Every car should carry a first aid kit.', '每辆车都应配备急救包。']);
med('surgical', 'Surgical Kit', '外科手术包', 3, 14000, 2, 2, 100, 6.5, ['The surgical team worked through the night.', '手术团队通宵工作。']);

// ---------- Attachments = affixes / roots ----------
const att = (key: string, name: string, tier: Tier, value: number, slot: AttachSlot, affix: string, meaning: string,
  examples: [string, string][], mods: Partial<NonNullable<NonNullable<ItemDef['gear']>['attachment']>>) =>
  add({ id: `g:att_${key}`, kind: 'attachment', name, word: affix, cn: `词缀 ${affix} = ${meaning}`, tier, value, shop: Math.round(value * 1.3), w: 1, h: 1,
    gear: { attachment: { slot, affix, meaning, examples, ...mods } } });
att('tele', 'tele- Scope 4x', 3, 22000, 'scope', 'tele-', '远的', [['telescope', '望远镜'], ['telephone', '电话'], ['television', '电视'], ['telegram', '电报']], { zoom: 0.35 });
att('vis', 'vis- Red Dot', 1, 6000, 'scope', 'vis/vid', '看', [['visible', '可见的'], ['vision', '视力'], ['video', '视频'], ['evident', '明显的']], { zoom: 0.8 });
att('pan', 'pan- Holo Sight', 2, 11000, 'scope', 'pan-', '全；总', [['panorama', '全景'], ['pandemic', '大流行病'], ['panacea', '万灵药'], ['pan-Asian', '泛亚的']], { zoom: 0.7 });
att('less', '-less Suppressor', 3, 26000, 'muzzle', '-less', '无；没有', [['soundless', '无声的'], ['careless', '粗心的'], ['endless', '无尽的'], ['harmless', '无害的']], { quiet: true, recoil: 0.92 });
att('anti', 'anti- Brake', 2, 9000, 'muzzle', 'anti-', '反；抗', [['antibody', '抗体'], ['antiwar', '反战的'], ['antivirus', '抗病毒的'], ['antisocial', '反社会的']], { recoil: 0.78 });
att('sta', 'sta- Grip', 1, 5000, 'grip', 'sta/stat', '站立；稳定', [['stable', '稳定的'], ['static', '静止的'], ['station', '车站'], ['statue', '雕像']], { recoil: 0.86, spread: 0.85 });
att('multi', 'multi- Extended Mag', 2, 10000, 'mag', 'multi-', '多', [['multiple', '多个的'], ['multimedia', '多媒体'], ['multiply', '乘；增加'], ['multinational', '跨国的']], { magBonus: 0.5 });
att('re', 're- Stock', 1, 7000, 'stock', 're-', '回；再', [['return', '返回'], ['rebound', '反弹'], ['recover', '恢复'], ['recoil', '后坐；退缩']], { recoil: 0.85 });

// ---------- Key cards (passcode word assigned per raid) ----------
add({ id: 'g:key_archive', kind: 'key', name: 'ARCHIVE Keycard', word: 'archive', cn: '档案馆门禁卡（需拼写卡上口令）', tier: 4, value: 45000, w: 1, h: 1,
  example: ['The old letters are kept in the city archive.', '旧信件保存在市档案馆。'], gear: { key: { door: 'archive' } } });

export const GEAR: ReadonlyMap<string, ItemDef> = new Map(defs.map((d) => [d.id, d]));
export const ammoFor = (cal: WeaponStats['caliber'], lv: number) => `g:ammo_${cal}_${lv}`;
