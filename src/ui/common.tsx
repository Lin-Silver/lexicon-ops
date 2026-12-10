import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import type { ItemInst, ItemDef } from '../data/types';
import { TIER_COLORS, TIER_NAMES, TIER_CN } from '../data/types';
import { getDef, examplesFor, spellTarget } from '../data/lexicon';
import { footprint, type Grid } from '../items/grid';
import { instValue, fmtCoins } from '../items/items';
import { store, notify, toast } from '../game/store';
import { moveItem, isVocab, weaponAt, loadAmmo, type Loc } from '../game/inventory';
import { saveProfile, SLOT_CN, type EquipSlot } from '../game/profile';
import { speak } from '../learning/tts';
import { spellingHint, clozeTarget, checkSpelling } from '../learning/spelling';
import { review, isMastered } from '../learning/srs';
import { marketMod, sellPrice } from '../economy/market';
import { magSize } from '../player/weapons';
import { audio } from '../core/audio';

export const tierStyle = (t: number) => ({ '--tier': `linear-gradient(160deg, ${TIER_COLORS[t]}55, ${TIER_COLORS[t]}22)`, '--tierc': TIER_COLORS[t] } as Record<string, string>);
export const TierChip = ({ t }: { t: number }) => <span class="tierchip" style={{ background: TIER_COLORS[t] }}>{TIER_NAMES[t]} · {TIER_CN[t]}</span>;

/** A key or mouse-button combo drawn as key caps: 'Shift+左键', 'Tab/Esc'. */
export const Kbd = ({ k }: { k: string }) => (
  <>{k.split(/([+/])/).map((part, i) => (i % 2 ? <span key={i} class="ksep">{part}</span> : <span key={i} class="kbd">{part}</span>))}</>
);
/** A row of key-cap hints, each [keys, what they do]. */
export const KeyHints = ({ items, class: cls }: { items: [string, string][]; class?: string }) => (
  <div class={`keyhints ${cls ?? ''}`}>{items.map(([k, label]) => <span key={k + label} class="kh"><Kbd k={k} />{label}</span>)}</div>
);

const KIND_CN: Record<string, string> = { word: 'WORD', form: 'FORM', sentence: 'SENTENCE', pattern: 'PATTERN', weapon: 'WEAPON', ammo: 'AMMO', armor: 'ARMOR', helmet: 'HELMET', rig: 'RIG', backpack: 'PACK', med: 'MED', attachment: 'AFFIX', key: 'KEY' };

/** English headline for a vocab item (patterns named in Chinese fall back to their example sentence). */
export function vocabTitle(d: ItemDef) {
  if (d.kind !== 'pattern') return d.name;
  return /[一-鿿]/.test(d.name) ? d.example![0] : d.name;
}

export function itemLabel(d: ItemDef) {
  if (d.kind === 'pattern') return vocabTitle(d);
  if (d.kind === 'ammo') return `${d.gear!.ammo!.caliber} L${d.gear!.ammo!.level}`;
  return d.name;
}

// ---------------------------------------------------------------- drag & drop
interface DragState { item: ItemInst; from: Loc; rot: boolean; x: number; y: number; offX: number; offY: number }
let drag: DragState | null = null;
const dragListeners = new Set<() => void>();
const dropTargets = new Map<Element, Loc>();
const emitDrag = () => dragListeners.forEach((l) => l());
export let lastClick = { uid: '', t: 0 };

export interface UIActions {
  onUse?: (it: ItemInst, from: Loc) => void; // double click
  onQuick?: (it: ItemInst, from: Loc) => void; // shift click
}
let actions: UIActions = {};
export const setUIActions = (a: UIActions) => { actions = a; };

function onMove(e: PointerEvent) {
  if (!drag) return;
  drag.x = e.clientX; drag.y = e.clientY;
  emitDrag();
}
function onKey(e: KeyboardEvent) {
  if (drag && e.code === 'KeyR') { drag.rot = !drag.rot; emitDrag(); }
}
function onUp(e: PointerEvent) {
  if (!drag) return;
  const d = drag;
  drag = null;
  window.removeEventListener('pointermove', onMove);
  window.removeEventListener('pointerup', onUp);
  window.removeEventListener('keydown', onKey);
  emitDrag();
  const els = document.elementsFromPoint(e.clientX, e.clientY);
  for (const el of els) {
    const loc = dropTargets.get(el);
    if (!loc) continue;
    if (loc.kind === 'grid') {
      const r = el.getBoundingClientRect();
      const cell = r.width / loc.grid.w;
      const x = Math.round((e.clientX - d.offX - r.left) / cell);
      const y = Math.round((e.clientY - d.offY - r.top) / cell);
      tryMove(d.item, d.from, loc, x, y, d.rot);
    } else tryMove(d.item, d.from, loc);
    return;
  }
}

function startDrag(e: PointerEvent, item: ItemInst, from: Loc, el: HTMLElement) {
  const r = el.getBoundingClientRect();
  drag = { item, from, rot: item.rot, x: e.clientX, y: e.clientY, offX: Math.min(e.clientX - r.left, 30), offY: Math.min(e.clientY - r.top, 30) };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', onUp);
  window.addEventListener('keydown', onKey);
  emitDrag();
}

/** Central move with "found" tracking (picking up loot never asks you to spell anything). */
export function tryMove(it: ItemInst, from: Loc, to: Loc, x?: number, y?: number, rot?: boolean) {
  const p = store.profile!;
  const commit = () => {
    // out of raid, ammo dropped on a gun (or its slot) goes into the magazine
    const gun = store.screen !== 'raid' && getDef(it.def).kind === 'ammo' ? weaponAt(p, to, x, y) : null;
    if (gun) {
      const res = loadAmmo(p, it, from, gun);
      if (!res.ok) { toast(res.reason ?? 'Cannot load', '无法装填'); audio.ui('error'); }
      else { audio.ui('ok'); toast(`Loaded ${res.n} × ${itemLabel(getDef(it.def))}`, `${getDef(gun.def).name} 弹匣 ${gun.loaded}/${magSize(gun)}`); saveProfile(p); }
      notify();
      return;
    }
    // an open container reveals its items in array order: keep `revealed` pointing at the same items
    const lv = store.loot;
    const before = lv ? lv.grid.items.indexOf(it) : -1;
    const res = moveItem(p, it, from, to, x, y, rot);
    if (lv && res.ok) {
      const after = lv.grid.items.indexOf(it);
      if (before >= 0 && before < lv.revealed && after !== before) lv.revealed--;
      // whatever the player puts in is visible at once, never queued behind the unsearched items
      if (after >= 0 && after !== before) { lv.grid.items.splice(after, 1); lv.grid.items.splice(lv.revealed, 0, it); lv.revealed++; }
    }
    if (!res.ok) { toast(res.reason ?? 'Cannot move', '无法移动'); audio.ui('error'); }
    else {
      if (from.kind === 'grid' && from.role === 'loot' && !(to.kind === 'grid' && to.role === 'loot')) {
        it.found = true;
        audio.ui('pick');
        const d = getDef(it.def);
        toast(vocabTitle(d).slice(0, 60), `${d.phonetic ? `/${d.phonetic}/ ` : ''}${d.cn}`, d.tier);
      }
      if (to.kind === 'grid' && to.role === 'loot') delete it.found;
      if (store.screen !== 'raid') saveProfile(p);
    }
    notify();
  };
  commit();
}

/** Opens the spelling modal for an item (no hints for the vault beyond letter count). */
export function requestSpelling(title: string, d: ItemDef, cb: (ok: boolean) => void, hintTier = d.tier) {
  const p = store.profile!;
  const done = (ok: boolean) => { p.srs[d.id] = review(p.srs[d.id], ok ? 4 : 1, Date.now()); cb(ok); };
  if (d.kind === 'sentence' || d.kind === 'pattern') {
    const s = d.kind === 'pattern' ? d.example![0] : d.name;
    const { word, masked } = clozeTarget(s);
    store.spell = { title, prompt: d.kind === 'pattern' ? d.example![1] : d.cn, answer: word, hint: spellingHint(word, Math.max(3, hintTier) as never), tier: d.tier, sentence: masked, onResult: done };
  } else {
    const ans = spellTarget(d);
    store.spell = { title, prompt: d.cn, answer: ans, hint: spellingHint(ans, Math.max(3, hintTier) as never), tier: d.tier, phonetic: d.phonetic, onResult: done };
    speak(ans, 0.85);
  }
  notify();
}

export function DragGhost() {
  const [, set] = useState(0);
  useEffect(() => { const l = () => set((x) => x + 1); dragListeners.add(l); return () => void dragListeners.delete(l); }, []);
  if (!drag) return null;
  const [w, h] = footprint(drag.item, drag.rot);
  return (
    <div class="ghost" style={{ left: drag.x - drag.offX, top: drag.y - drag.offY }}>
      <ItemTile it={{ ...drag.item, rot: drag.rot }} w={w} h={h} />
    </div>
  );
}

// ---------------------------------------------------------------- tiles & grids
export function ItemTile({ it, w, h, hidden, searching, progress }: { it: ItemInst; w: number; h: number; hidden?: boolean; searching?: boolean; progress?: number }) {
  const d = getDef(it.def);
  const cell = 46;
  const show = store.profile?.settings.showChinese ?? true;
  const style: Record<string, string | number> = { width: w * cell, height: h * cell, ...tierStyle(d.tier) };
  if (hidden) {
    return <div class={`item hidden ${searching ? 'searching' : ''}`} style={{ ...style, '--p': `${(progress ?? 0) * 100}%` }}><div class="en">{searching ? 'Searching…' : '?'}</div></div>;
  }
  const label = itemLabel(d);
  const len = label.length;
  const area = w * h;
  const fs = d.kind === 'sentence' || d.kind === 'pattern'
    ? Math.max(10, Math.min(14, (area * 26) / Math.max(10, len)))
    : Math.max(8, Math.min(h * 20, w * 16, (w * 46 - 12) / (Math.max(3, len) * 0.64)));
  const armorMax = d.gear?.armor?.dur;
  return (
    <div class="item" style={style}>
      <span class="kind">{KIND_CN[d.kind]}</span>
      {d.stars ? <span class="stars">{'★'.repeat(d.stars)}</span> : null}
      <div class="en" style={{ fontSize: fs }}>{label}</div>
      {show && h * w >= 2 && d.kind !== 'sentence' ? <div class="cn">{d.cn}</div> : null}
      {show && d.kind === 'sentence' && h >= 2 ? <div class="cn">{d.cn}</div> : null}
      {d.stack ? <span class="count">{it.count}</span> : null}
      {d.kind === 'weapon' ? <span class="count">{it.loaded ?? 0}/{magSize(it)}</span> : null}
      {armorMax ? <div class="durbar"><div style={{ width: `${((it.dur ?? 0) / armorMax) * 100}%` }} /></div> : null}
    </div>
  );
}

export function GridView({ grid, loc, revealed, searchProgress, title, extra, dim }: { grid: Grid; loc: Loc; revealed?: number; searchProgress?: number; title?: ComponentChildren; extra?: ComponentChildren; dim?: (it: ItemInst) => boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!ref.current) return;
    dropTargets.set(ref.current, loc);
    const el = ref.current;
    return () => void dropTargets.delete(el);
  });
  const cell = 46;
  return (
    <div>
      {title ? <div class="slot-label row">{title}<span class="grow" />{extra}</div> : null}
      <div ref={ref} class="grid interactive" style={{ width: grid.w * cell + 2, height: grid.h * cell + 2 }}>
        {grid.items.map((it, i) => {
          const [w, h] = footprint(it, it.rot);
          const hidden = revealed !== undefined && i >= revealed;
          if (drag?.item.uid === it.uid) return null;
          return (
            <div key={it.uid} style={{ position: 'absolute', left: it.x * cell + 1, top: it.y * cell + 1, opacity: dim?.(it) ? 0.16 : 1, transition: 'opacity 0.15s' }}
              onPointerDown={(e) => { if (hidden || e.button !== 0) return; pressItem(e as PointerEvent, it, loc, e.currentTarget as HTMLElement); }}
              onContextMenu={(e) => { e.preventDefault(); if (!hidden) openCard(it, loc); }}>
              <ItemTile it={it} w={w} h={h} hidden={hidden} searching={hidden && i === revealed} progress={searchProgress} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

function pressItem(e: PointerEvent, it: ItemInst, loc: Loc, el: HTMLElement) {
  if (e.shiftKey && actions.onQuick) { actions.onQuick(it, loc); return; }
  const now = performance.now();
  if (lastClick.uid === it.uid && now - lastClick.t < 320) { lastClick = { uid: '', t: 0 }; actions.onUse?.(it, loc); return; }
  lastClick = { uid: it.uid, t: now };
  const sx = e.clientX, sy = e.clientY;
  const move = (ev: PointerEvent) => {
    if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 5) { cleanup(); startDrag(ev, it, loc, el); }
  };
  const up = () => { cleanup(); };
  const cleanup = () => { window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
}

export function SlotView({ slot }: { slot: EquipSlot }) {
  const ref = useRef<HTMLDivElement>(null);
  const loc: Loc = { kind: 'slot', slot };
  useEffect(() => {
    if (!ref.current) return;
    dropTargets.set(ref.current, loc);
    const el = ref.current;
    return () => void dropTargets.delete(el);
  });
  const it = store.profile!.equip[slot];
  return (
    <div>
      <div class="slot-label">{SLOT_CN[slot]} · {slot.toUpperCase()}</div>
      <div ref={ref} class="slot interactive">
        {it && drag?.item.uid !== it.uid ? (
          <div style={{ position: 'absolute', inset: 0 }} onPointerDown={(e) => { if (e.button === 0) pressItem(e as PointerEvent, it, loc, e.currentTarget as HTMLElement); }} onContextMenu={(e) => { e.preventDefault(); openCard(it, loc); }}>
            <ItemTile it={it} w={3} h={2} />
          </div>
        ) : <span>空 / Empty</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- item card
let cardState: { it: ItemInst; loc: Loc } | null = null;
const cardListeners = new Set<() => void>();
export function openCard(it: ItemInst, loc: Loc) {
  cardState = { it, loc };
  cardListeners.forEach((l) => l());
  const d = getDef(it.def);
  if (d.kind === 'word' || d.kind === 'form') speak(d.name);
}
export function closeCard() { cardState = null; cardListeners.forEach((l) => l()); }
export const cardOpen = () => cardState !== null;

export function ItemCardHost({ extraActions }: { extraActions?: (it: ItemInst, loc: Loc) => ComponentChildren }) {
  const [, set] = useState(0);
  useEffect(() => { const l = () => set((x) => x + 1); cardListeners.add(l); return () => void cardListeners.delete(l); }, []);
  if (!cardState) return null;
  return (
    <div class="modal-back" onClick={closeCard}>
      <div onClick={(e) => e.stopPropagation()}><ItemCard it={cardState.it} actions={extraActions?.(cardState.it, cardState.loc)} /></div>
    </div>
  );
}

export function ItemCard({ it, actions }: { it: ItemInst; actions?: ComponentChildren }) {
  const d = getDef(it.def);
  const [ex, setEx] = useState<[string, string][]>([]);
  useEffect(() => {
    const w = d.kind === 'form' ? d.base! : d.word ?? d.name;
    if (d.kind === 'word' || d.kind === 'form' || d.word) examplesFor(w).then(setEx);
  }, [it.def]);
  const p = store.profile!;
  const card = p.srs[d.id];
  const status = !card ? '未学习 New' : isMastered(card) ? '已掌握 Mastered' : `学习中 Learning (${card.reps}✓ ${card.lapses}✗)`;
  const mod = marketMod(d.id);
  const say = d.kind === 'pattern' ? d.example![0] : d.word ?? d.name;
  return (
    <div class="card interactive" style={tierStyle(d.tier)}>
      <div class="row"><TierChip t={d.tier} /><span class="dim small">{KIND_CN[d.kind]}{d.stars ? ` · ${'★'.repeat(d.stars)}` : ''}</span><span class="grow" /><span class="gold">{fmtCoins(instValue(it))}</span></div>
      {d.kind === 'pattern' ? (
        <>
          <div class="word" style={{ fontSize: 24, marginTop: 14 }}>{d.name}</div>
          <div class="meaning">{d.cn}</div>
          <div class="dim">{d.explain}</div>
          <div class="ex"><div>{d.example![0]} <button class="speak" onClick={() => speak(d.example![0], 0.9, true)}>🔊</button></div><div class="zh">{d.example![1]}</div></div>
        </>
      ) : d.kind === 'sentence' ? (
        <>
          <div class="word" style={{ fontSize: 24, marginTop: 14 }}>{d.name}<button class="speak" onClick={() => speak(d.name, 0.9, true)}>🔊</button></div>
          <div class="meaning">{d.cn}</div>
        </>
      ) : (
        <>
          <div style={{ marginTop: 12 }}><span class="word">{d.word && d.kind !== 'key' ? d.word : d.name}</span>{d.phonetic ? <span class="phon">/{d.phonetic}/</span> : null}<button class="speak" onClick={() => speak(say, 0.9, true)}>🔊</button></div>
          {d.word && d.kind !== 'key' ? <div class="dim">{d.name}</div> : null}
          <div class="meaning">{d.pos ? <span class="dim">{d.pos}. </span> : null}{d.cn}</div>
          {d.kind === 'form' ? <div class="dim">词形变化 Form: <b class="accent">{d.form}</b> of <b>{d.base}</b></div> : null}
        </>
      )}
      {d.gear?.attachment ? (
        <div class="ex"><div>词缀 <b class="accent">{d.gear.attachment.affix}</b> = {d.gear.attachment.meaning}</div>
          <div class="zh">{d.gear.attachment.examples.map(([w, c]) => `${w}（${c}）`).join('  ·  ')}</div></div>
      ) : null}
      {d.gear?.weapon ? <WeaponInfo it={it} /> : null}
      {d.gear?.armor ? <div class="dim">防护等级 Level {d.gear.armor.level} · 耐久 {Math.round(it.dur ?? 0)}/{d.gear.armor.dur}</div> : null}
      {d.gear?.ammo ? <div class="dim">口径 {d.gear.ammo.caliber} · 穿透等级 {d.gear.ammo.level} · ×{it.count}</div> : null}
      {d.gear?.med ? <div class="dim">恢复 {d.gear.med.heal} HP · 用时 {d.gear.med.time}s（局内双击使用 / H 快捷治疗）</div> : null}
      {d.gear?.grid ? <div class="dim">容量 {d.gear.grid.w}×{d.gear.grid.h}</div> : null}
      {it.code ? <div class="ex"><div>Access code word: <b class="accent">{getDef(it.code).cn}</b></div><div class="zh">开门时需拼写出该中文对应的英文单词</div></div> : null}
      {d.example && d.kind !== 'pattern' ? <div class="ex"><div>{d.example[0]}</div><div class="zh">{d.example[1]}</div></div> : null}
      {ex.map(([en, zh]) => <div class="ex" key={en}><div>{en} <button class="speak" style={{ width: 26, height: 26, fontSize: 12 }} onClick={() => speak(en, 0.9, true)}>🔊</button></div><div class="zh">{zh}</div></div>)}
      {isVocab(it) ? <div class="small dim" style={{ marginTop: 10 }}>掌握程度：{status}{card?.lost ? ` · 丢失过 ${card.lost} 次（错词本）` : ''}</div> : null}
      <div class="small dim">今日市场价 Market: {fmtCoins(sellPrice(instValue(it), mod))} ({mod >= 1 ? '+' : ''}{Math.round((mod - 1) * 100)}%)</div>
      <div class="row" style={{ marginTop: 14, flexWrap: 'wrap' }}>{actions}<span class="grow" /><button class="btn" onClick={closeCard}>关闭 Close</button></div>
    </div>
  );
}

function WeaponInfo({ it }: { it: ItemInst }) {
  const s = getDef(it.def).gear!.weapon!;
  return (
    <div class="dim small" style={{ margin: '8px 0' }}>
      口径 {s.caliber} · 伤害 {s.damage} · 射速 {s.rpm} RPM · {s.auto ? '全自动' : '半自动'} · 弹匣 {magSize(it)}
      <br />已装填 {it.loaded ?? 0} 发 {it.ammo ? `(${getDef(it.ammo).name})` : ''}
      <br />配件：{s.slots.map((sl) => `${sl}: ${it.att?.[sl] ? getDef(it.att[sl]!).gear!.attachment!.affix : '—'}`).join(' · ')}
    </div>
  );
}

// ---------------------------------------------------------------- spelling modal
export function SpellModal() {
  const s = store.spell;
  const [val, setVal] = useState('');
  const [wrong, setWrong] = useState(false);
  const [reveal, setReveal] = useState(false);
  const inp = useRef<HTMLInputElement>(null);
  useEffect(() => { setVal(''); setWrong(false); setReveal(false); setTimeout(() => inp.current?.focus(), 30); }, [s]);
  if (!s) return null;
  const finish = (ok: boolean) => { const cb = s.onResult; store.spell = null; notify(); cb(ok); };
  const submit = () => {
    if (reveal) return;
    if (checkSpelling(val, s.answer)) { audio.ui('ok'); finish(true); }
    else { setWrong(true); setReveal(true); audio.ui('error'); speak(s.answer, 0.8, true); setTimeout(() => finish(false), 1700); }
  };
  return (
    <div class="modal-back">
      <div class={`spell interactive ${wrong ? 'wrong' : ''}`} style={tierStyle(s.tier)}>
        <div class="ttl">{s.title}</div>
        {s.sentence ? <div style={{ fontSize: 20, margin: '16px 0 4px' }}>{s.sentence}</div> : null}
        <div class="prompt">{s.prompt}</div>
        {s.phonetic ? <div class="dim">/{s.phonetic}/ <button class="speak" onClick={() => speak(s.answer, 0.8, true)}>🔊</button></div> : <button class="speak" onClick={() => speak(s.sentence ? s.answer : s.answer, 0.8, true)}>🔊</button>}
        <div class="hint">{reveal ? s.answer : s.hint}</div>
        <input ref={inp} value={val} onInput={(e) => setVal((e.target as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Enter') submit(); if (e.key === 'Escape') finish(false); e.stopPropagation(); }} placeholder="type the English…" spellcheck={false} autocomplete="off" />
        <div class="row" style={{ justifyContent: 'center', marginTop: 16 }}>
          <button class="btn" onClick={() => finish(false)}>放弃 Give up</button>
          <button class="btn primary" onClick={submit}>确认 Enter</button>
        </div>
      </div>
    </div>
  );
}

export function useTicker(ms: number) {
  const [, set] = useState(0);
  useEffect(() => { const id = setInterval(() => set((x) => x + 1), ms); return () => clearInterval(id); }, [ms]);
}
