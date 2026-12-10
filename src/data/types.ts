export type Tier = 0 | 1 | 2 | 3 | 4 | 5;
export const TIER_NAMES = ['White', 'Green', 'Blue', 'Purple', 'Gold', 'Red'] as const;
export const TIER_CN = ['白', '绿', '蓝', '紫', '金', '红'] as const;
export const TIER_COLORS = ['#b9c0c8', '#46b35a', '#3d8bfd', '#a25bff', '#f0b429', '#ef4444'] as const;

export type ItemKind =
  | 'word' | 'form' | 'sentence' | 'pattern'
  | 'weapon' | 'ammo' | 'armor' | 'helmet' | 'rig' | 'backpack' | 'med' | 'attachment' | 'key';

export type AttachSlot = 'scope' | 'muzzle' | 'grip' | 'mag' | 'stock';

export interface WeaponStats {
  caliber: '9mm' | '5.56' | '7.62';
  damage: number;
  rpm: number;
  auto: boolean;
  mag: number;
  velocity: number;
  recoil: number; // vertical kick in degrees
  spread: number; // hip spread in degrees
  reload: number; // seconds
  ads: number; // ADS fov multiplier
  model: string;
  slots: AttachSlot[];
  secondary?: boolean;
}

export interface GearStats {
  weapon?: WeaponStats;
  ammo?: { caliber: WeaponStats['caliber']; level: number; dmgMul: number };
  armor?: { level: number; dur: number; speed: number };
  grid?: { w: number; h: number };
  med?: { heal: number; time: number };
  attachment?: {
    slot: AttachSlot; affix: string; meaning: string; examples: [string, string][];
    recoil?: number; zoom?: number; quiet?: boolean; magBonus?: number; spread?: number;
  };
  key?: { door: string };
}

export interface ItemDef {
  id: string;
  kind: ItemKind;
  name: string; // English headword / name shown
  cn: string; // Chinese meaning
  tier: Tier;
  value: number; // base value in EngCoin
  w: number;
  h: number;
  phonetic?: string;
  pos?: string;
  stars?: number; // 1-3 quality stars (word forms)
  base?: string; // base word for forms
  form?: string; // form label e.g. "past tense"
  stack?: number;
  explain?: string; // Chinese explanation (patterns)
  example?: [string, string];
  word?: string; // the learning word behind a gear item
  gear?: GearStats;
  shop?: number; // shop price if purchasable
}

export interface ItemInst {
  uid: string;
  def: string;
  x: number;
  y: number;
  rot: boolean;
  w: number;
  h: number;
  count?: number; // stacks (ammo)
  dur?: number; // armor durability
  ammo?: string; // loaded ammo def id (weapons)
  loaded?: number; // rounds in magazine
  att?: Partial<Record<AttachSlot, string>>; // attachment def ids
  found?: boolean; // picked up during the current raid
  code?: string; // keycard passcode word
  grid?: { w: number; h: number; items: ItemInst[] }; // contents of rigs / backpacks
}
