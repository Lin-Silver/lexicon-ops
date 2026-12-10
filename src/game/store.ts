import { useEffect, useReducer } from 'preact/hooks';
import type { Profile } from './profile';
import type { ItemInst, Tier } from '../data/types';
import type { Grid } from '../items/grid';

export type Screen = 'loading' | 'title' | 'lobby' | 'briefing' | 'deploying' | 'raid' | 'result';

export interface Toast { id: number; text: string; sub?: string; tier?: Tier; t: number }
export interface Radio { id: number; en: string; zh: string; t: number }

export interface SpellRequest {
  title: string; // e.g. "Unlock Safe"
  prompt: string; // Chinese meaning shown
  answer: string; // English answer
  hint: string;
  tier: Tier;
  phonetic?: string;
  sentence?: string; // cloze sentence (with blank)
  onResult: (ok: boolean) => void;
}

export interface LootView {
  id: string;
  title: string;
  grid: Grid;
  revealed: number; // items revealed so far (search progress)
  searching: boolean;
  progress: number; // 0..1 for current item reveal
}

/** What pressing the interact key would do right now: shown as a key cap with the action and its target. */
export interface InteractPrompt { key: string; verb: string; name: string; note?: string; tone?: 'lock' | 'done' }

export interface HudState {
  hp: number; maxHp: number; stamina: number;
  weapon: string; melee: boolean; meleeHeavy: string; loaded: number; mag: number; reserve: number; ammoName: string; reloading: boolean;
  helmetDur: number; helmetMax: number; helmetLv: number; armorDur: number; armorMax: number; armorLv: number;
  timeLeft: number;
  yaw: number;
  interact: InteractPrompt | null;
  extract: { name: string; progress: number } | null;
  hitAt: number; headAt: number; killAt: number; hurtAt: number;
  healing: number; // 0..1 progress
  ads: boolean; scoped: boolean; crouched: boolean;
  carriedValue: number;
  pos: [number, number];
  enemies: [number, number][]; // for debugging/minimap of heard shots
}

/** The Boot Camp course on the HUD. */
export interface TutorialHud { step: number; total: number; en: string; zh: string; text: string; progress: string; steps: { zh: string; done: boolean }[] }

export interface RaidResult {
  extracted: boolean;
  extractName?: string;
  cause?: string;
  kills: number;
  duration: number;
  items: ItemInst[]; // extracted (or vault-saved) items found this raid
  lost: ItemInst[]; // items lost on death
  value: number;
  newWords: string[]; // def ids to review
}

/**
 * Raid difficulty picked in the lobby. Normal and Classified field a small garrison (5-9 soldiers) with the AI
 * difficulty from the settings; Top Secret is the original raid: every zone fully manned, rival operatives inserting
 * during the raid, and the original (hard) AI whatever the settings say.
 */
export type RaidMode = 'normal' | 'classified' | 'topSecret';
export const RAID_MODE_NAME: Record<RaidMode, string> = { normal: '常规 Normal', classified: '机密 Classified', topSecret: '绝密 Top Secret' };

export const store = {
  screen: 'loading' as Screen,
  loading: { p: 0, label: '' },
  profile: null as Profile | null,
  raidMode: 'normal' as RaidMode,
  hud: null as HudState | null,
  invOpen: false,
  mapOpen: false,
  paused: false,
  loot: null as LootView | null,
  spell: null as SpellRequest | null,
  toasts: [] as Toast[],
  radio: [] as Radio[],
  result: null as RaidResult | null,
  briefingBonus: { ammo: false, armor: false, value: 0, search: 1 },
  contracts: [] as { en: string; zh: string; done: boolean; reward: number; id: string }[],
  tutorial: null as TutorialHud | null,
};

type Listener = () => void;
const listeners = new Set<Listener>();
export function notify() { for (const l of listeners) l(); }
export function useStore() {
  const [, force] = useReducer((x: number, _a: void) => x + 1, 0);
  useEffect(() => { const l = () => force(); listeners.add(l); return () => void listeners.delete(l); }, []);
  return store;
}

let toastId = 0;
export function toast(text: string, sub?: string, tier?: Tier) {
  store.toasts = [...store.toasts.slice(-4), { id: toastId++, text, sub, tier, t: performance.now() }];
  notify();
}
export function radio(en: string, zh: string) {
  store.radio = [...store.radio.slice(-2), { id: toastId++, en, zh, t: performance.now() }];
  // every transmission is archived so it can be re-read (and listened to) in the lobby
  const p = store.profile;
  if (p) {
    const log = (p.intel ??= {});
    const e = log[en];
    if (e) e.n++;
    else log[en] = { en, zh, n: 1, first: Date.now() };
  }
  notify();
}
