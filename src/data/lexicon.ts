import type { ItemDef, Tier } from './types';
import { GEAR } from './gear';

type WordRow = [string, string, string, string, Tier, number, number, number];
type FormRow = [string, number, string, Tier, number, number, number, number];
type SentRow = [string, string, Tier, number, number, number];
type PatRow = [string, string, string, string, string, string, Tier, number, number, number];
export interface LexiconData { words: WordRow[]; forms: FormRow[]; sentences: SentRow[]; patterns: PatRow[] }

export type VocabKind = 'word' | 'form' | 'sentence' | 'pattern';
export const FORM_CN: Record<string, string> = { p: '过去式', d: '过去分词', i: '现在分词', 3: '第三人称单数', r: '比较级', t: '最高级', s: '复数' };

let lex: LexiconData | null = null;
const wordIdx = new Map<string, number>();
const formIdx = new Map<string, number>();
const patIdx = new Map<string, number>();
const cache = new Map<string, ItemDef>();
/** pools[kind][tier] → item ids */
export const pools: Record<VocabKind, string[][]> = { word: [], form: [], sentence: [], pattern: [] };

export function initLexicon(data: LexiconData) {
  lex = data;
  cache.clear();
  for (const k of ['word', 'form', 'sentence', 'pattern'] as VocabKind[]) pools[k] = [[], [], [], [], [], []];
  data.words.forEach((r, i) => { wordIdx.set(r[0], i); pools.word[r[4]].push(`w:${r[0]}`); });
  data.forms.forEach((r, i) => { formIdx.set(r[0], i); pools.form[r[3]].push(`f:${r[0]}`); });
  data.sentences.forEach((r, i) => pools.sentence[r[2]].push(`s:${i}`));
  data.patterns.forEach((r, i) => { patIdx.set(r[0], i); pools.pattern[r[6]].push(`p:${r[0]}`); });
}

export async function loadLexicon() {
  const r = await fetch('/data/lexicon.json');
  initLexicon(await r.json());
}

let examples: Record<string, [string, string][]> | null = null;
export async function examplesFor(word: string): Promise<[string, string][]> {
  if (!examples) examples = await (await fetch('/data/examples.json')).json();
  return examples![word] ?? [];
}

export const lexiconStats = () => lex && {
  words: lex.words.length, forms: lex.forms.length, sentences: lex.sentences.length, patterns: lex.patterns.length,
};

function build(id: string): ItemDef | undefined {
  const g = GEAR.get(id);
  if (g) return g;
  if (!lex) return undefined;
  const [k, key] = [id.slice(0, 1), id.slice(2)];
  if (k === 'w') {
    const i = wordIdx.get(key); if (i === undefined) return;
    const [name, phonetic, cn, pos, tier, value, w, h] = lex.words[i];
    return { id, kind: 'word', name, phonetic, cn, pos, tier, value, w, h, stars: 2 };
  }
  if (k === 'f') {
    const i = formIdx.get(key); if (i === undefined) return;
    const [name, bi, code, tier, value, stars, w, h] = lex.forms[i];
    const base = lex.words[bi];
    return { id, kind: 'form', name, base: base[0], form: FORM_CN[code] ?? code, cn: `${base[0]} 的${FORM_CN[code] ?? ''}：${base[2]}`, phonetic: base[1], tier, value, w, h, stars };
  }
  if (k === 's') {
    const r = lex.sentences[Number(key)]; if (!r) return;
    const [name, cn, tier, value, w, h] = r;
    return { id, kind: 'sentence', name, cn, tier, value, w, h };
  }
  if (k === 'p') {
    const i = patIdx.get(key); if (i === undefined) return;
    const [, pattern, cn, explain, en, zh, tier, value, w, h] = lex.patterns[i];
    return { id, kind: 'pattern', name: pattern, cn, explain, example: [en, zh], tier, value, w, h };
  }
}

export function getDef(id: string): ItemDef {
  let d = cache.get(id);
  if (!d) {
    d = build(id);
    if (!d) throw new Error(`Unknown item ${id}`);
    cache.set(id, d);
  }
  return d;
}

export const hasDef = (id: string) => { try { getDef(id); return true; } catch { return false; } };

/** The text a player must type to "know" this item (spelling challenges). */
export function spellTarget(d: ItemDef): string {
  if (d.kind === 'word' || d.kind === 'form') return d.name;
  return d.word ?? d.name;
}
