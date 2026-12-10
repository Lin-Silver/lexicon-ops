import type { ItemDef } from '../data/types';
import { getDef, pools } from '../data/lexicon';
import type { Profile } from '../game/profile';
import { isDue } from './srs';

export type QKind = 'listen' | 'en2zh' | 'zh2en' | 'spell';
export interface Question { kind: QKind; def: ItemDef; prompt: string; options: string[]; answer: string }

const shuffle = <T,>(a: T[]) => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const rand = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

/** Vocabulary the player should practise: due reviews first, then owned words, then fresh words. */
export function studyPool(p: Profile, n: number): ItemDef[] {
  const now = Date.now();
  const due = Object.entries(p.srs).filter(([id, c]) => isDue(c, now) && /^[wf]:/.test(id)).map(([id]) => id);
  const owned = p.stash.items.map((i) => i.def).filter((id) => /^[wf]:/.test(id));
  const ids = new Set<string>();
  for (const id of shuffle(due)) { if (ids.size >= Math.ceil(n * 0.5)) break; ids.add(id); }
  for (const id of shuffle(owned)) { if (ids.size >= Math.ceil(n * 0.8)) break; ids.add(id); }
  const level = Math.min(3, Math.floor((p.stats.extracts ?? 0) / 3));
  while (ids.size < n) ids.add(rand(pools.word[Math.min(5, Math.floor(Math.random() * (level + 2)))]));
  return [...ids].map((id) => { try { return getDef(id); } catch { return null; } }).filter((d): d is ItemDef => !!d).slice(0, n);
}

function distractors(d: ItemDef, field: 'name' | 'cn'): string[] {
  const pool = pools.word[d.tier].length ? pools.word[d.tier] : pools.word[0];
  const out = new Set<string>();
  let guard = 0;
  while (out.size < 3 && guard++ < 50) {
    const o = getDef(rand(pool));
    const v = o[field];
    if (o.id !== d.id && v !== d[field]) out.add(v);
  }
  return [...out];
}

export function makeQuestion(d: ItemDef, kind?: QKind): Question {
  const k = kind ?? rand<QKind>(['listen', 'en2zh', 'zh2en', 'spell', 'en2zh', 'zh2en']);
  if (k === 'spell') return { kind: k, def: d, prompt: d.cn, options: [], answer: d.name };
  if (k === 'en2zh') return { kind: k, def: d, prompt: d.name, options: shuffle([d.cn, ...distractors(d, 'cn')]), answer: d.cn };
  return { kind: k, def: d, prompt: k === 'listen' ? '' : d.cn, options: shuffle([d.name, ...distractors(d, 'name')]), answer: d.name };
}

export const makeQuiz = (p: Profile, n = 8) => studyPool(p, n).map((d) => makeQuestion(d));
