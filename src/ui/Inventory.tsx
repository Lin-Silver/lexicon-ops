import { useState } from 'preact/hooks';
import type { ItemInst } from '../data/types';
import { packGrids, unloadLootOp } from '../economy/loadout';
import { run } from './Loadout';
import { getDef } from '../data/lexicon';
import { autoPlace, removeItem, findSpot, packGrid, type Grid } from '../items/grid';
import { makeInst, instValue, fmtCoins } from '../items/items';
import { store, notify, toast } from '../game/store';
import { tryMove, GridView, SlotView, ItemCardHost, closeCard, setUIActions, requestSpelling, KeyHints, Kbd } from './common';
import { saveProfile, EQUIP_SLOTS, slotAccepts, carriedGrids, VAULT_SIZES, type EquipSlot } from '../game/profile';
import { magSize } from '../items/weaponStats';
import { detach, isVocab, type Loc } from '../game/inventory';
import { marketMod, sellPrice } from '../economy/market';
import { audio } from '../core/audio';
import type { Game } from '../game/game';

const p = () => store.profile!;

export function PlayerGear({ inRaid }: { inRaid: boolean }) {
  const pr = p();
  const rig = pr.equip.rig, bag = pr.equip.backpack;
  const [vw, vh] = VAULT_SIZES[pr.vaultLevel];
  return (
    <div class="inv-col">
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 140px)', gap: 10 }}>
        {EQUIP_SLOTS.map((s) => <SlotView key={s} slot={s} />)}
      </div>
      <GridView grid={pr.pockets} loc={{ kind: 'grid', grid: pr.pockets, role: 'pockets' }} title="口袋 POCKETS" />
      {rig?.grid ? <GridView grid={rig.grid} loc={{ kind: 'grid', grid: rig.grid, role: 'rig' }} title={`胸挂 RIG · ${getDef(rig.def).name}`} /> : null}
      {bag?.grid ? <GridView grid={bag.grid} loc={{ kind: 'grid', grid: bag.grid, role: 'backpack' }} title={`背包 BACKPACK · ${getDef(bag.def).name}`} /> : null}
      <GridView grid={pr.vault} loc={{ kind: 'grid', grid: pr.vault, role: 'vault' }}
        title={<span>记忆保险箱 MEMORY VAULT {vw}×{vh} <span class="dim small">（死亡不掉落）</span></span>} />
      <div class="row small dim" style={{ gap: 8, alignItems: 'center' }}>
        <button class="btn tiny" onClick={tidyCarried} title="按大小与稀有度重新排列口袋、胸挂、背包和保险箱">整理 Sort</button>
        {inRaid ? <span>双击：搜到的物品收进背包并自动排序；打开容器或尸体时，自己的物品和身上的装备放进去；否则装备 / 卸下 / 使用。</span> : <span>提示：拖动物品，拖动时按 R 旋转；右键查看单词卡；Shift+点击快速转移。双击：装备护甲/武器等（身上的双击卸下），子弹装进对应口径的枪，其余在仓库与随身之间转移；把子弹拖到枪上也能装填。</span>}
      </div>
    </div>
  );
}

/** Where a quick-move should send an item. */
function carriedTargets(): Loc[] {
  const pr = p();
  const out: Loc[] = [{ kind: 'grid', grid: pr.pockets, role: 'pockets' }];
  if (pr.equip.rig?.grid) out.push({ kind: 'grid', grid: pr.equip.rig.grid, role: 'rig' });
  if (pr.equip.backpack?.grid) out.push({ kind: 'grid', grid: pr.equip.backpack.grid, role: 'backpack' });
  return out;
}

function equipOrStow(it: ItemInst, from: Loc) {
  const pr = p();
  const slot = EQUIP_SLOTS.find((s) => slotAccepts(s, it) && !pr.equip[s]) ?? EQUIP_SLOTS.find((s) => slotAccepts(s, it));
  if (slot) return tryMove(it, from, { kind: 'slot', slot });
  const t = firstFit(it);
  if (t) return tryMove(it, from, t);
  toast('No space', '空间不足');
}

/** First carried grid with room for the item (pockets → rig → backpack). */
function firstFit(it: ItemInst): Loc | null {
  for (const t of carriedTargets()) if (t.kind === 'grid' && findSpot(t.grid, it)) return t;
  return null;
}

/** Biggest first, then rarer, then more valuable: the order a tidied grid is laid out in. */
const tidyOrder = (a: ItemInst, b: ItemInst) => getDef(b.def).tier - getDef(a.def).tier || instValue(b) - instValue(a);

/** Re-packs a carried grid tidily (the Sort button, and after auto-stowing). */
export function tidy(g: Grid) { packGrid(g, tidyOrder); }

/**
 * Picks up a loot item without any quiz: valuable finds (gold/red, or worth 40k+) go to the Memory Vault first;
 * ammo and meds to the rig and pockets (where reloading and quick-heal look); everything else to the backpack,
 * then the rig, pockets and vault. A grid is re-packed when that makes room, and the grid it lands in is tidied.
 */
export function stowLoot(it: ItemInst, from: Extract<Loc, { kind: 'grid' }>, quiet = false): boolean {
  const pr = p();
  const d = getDef(it.def);
  const grid = (g: Grid | undefined, role: 'pockets' | 'rig' | 'backpack' | 'vault'): Loc[] => (g ? [{ kind: 'grid', grid: g, role }] : []);
  const bag = grid(pr.equip.backpack?.grid, 'backpack'), rig = grid(pr.equip.rig?.grid, 'rig'), pockets = grid(pr.pockets, 'pockets'), vault = grid(pr.vault, 'vault');
  const valuable = d.tier >= 4 || instValue(it) >= 40000;
  const quick = d.kind === 'ammo' || d.kind === 'med';
  const order = valuable ? [...vault, ...bag, ...rig, ...pockets] : quick ? [...rig, ...pockets, ...bag, ...vault] : [...bag, ...rig, ...pockets, ...vault];
  if (d.kind === 'rig' || d.kind === 'backpack') { toast('Slot occupied', '胸挂/背包只能直接装备，对应槽位已有装备'); audio.ui('error'); return false; }
  // ammo first tops up stacks already carried
  if (d.stack) {
    for (const t of order) {
      if (t.kind !== 'grid') continue;
      for (const s of t.grid.items) {
        if (s.def !== it.def || (s.count ?? 0) >= d.stack) continue;
        tryMove(it, from, t, s.x, s.y, it.rot);
        if (!from.grid.items.includes(it)) return true;
      }
    }
  }
  for (const t of order) {
    if (t.kind !== 'grid') continue;
    const spot = findSpot(t.grid, it) ?? packGrid(t.grid, tidyOrder, it);
    if (!spot) continue;
    tryMove(it, from, t, spot.x, spot.y, spot.rot);
    tidy(t.grid);
    notify();
    return true;
  }
  if (!quiet) { toast('No space', '背包、胸挂和保险箱都满了'); audio.ui('error'); }
  return false;
}

/** "Take all": the most valuable things first, each stowed as by a double-click. */
function takeAll(g: Grid) {
  const from = { kind: 'grid', grid: g, role: 'loot' } as const;
  let left = 0;
  for (const it of [...g.items].sort((a, b) => instValue(b) - instValue(a))) if (!stowLoot(it, from, true)) left++;
  if (left) { toast('No space', `还有 ${left} 件放不下`); audio.ui('error'); }
}

/** The Sort button: tidies pockets, rig, backpack and vault. */
function tidyCarried() {
  const pr = p();
  for (const g of [pr.pockets, pr.equip.rig?.grid, pr.equip.backpack?.grid, pr.vault]) if (g) tidy(g);
  audio.ui('ok');
  if (store.screen !== 'raid') saveProfile(pr);
  notify();
}

export function sellItem(it: ItemInst, loc: Loc, quick: boolean) {
  const pr = p();
  const price = sellPrice(instValue(it), marketMod(it.def), quick);
  const doSell = () => {
    detach(pr, it, loc);
    // contents of containers go back to the stash
    if (it.grid) for (const c of [...it.grid.items]) if (!autoPlace(pr.stash, c)) toast('Stash full: item lost', '仓库已满');
    if (it.att) for (const a of Object.values(it.att)) if (a) autoPlace(pr.stash, makeInst(a));
    pr.coins += price;
    pr.stats.earned += price;
    audio.ui('coin');
    toast(`Sold ${getDef(it.def).name}`, `+${fmtCoins(price)}`);
    closeCard();
    saveProfile(pr);
    notify();
  };
  if (quick) requestSpelling('QUICK CHECK · 出售前小测 (+20%)', getDef(it.def), (ok) => {
    if (ok) doSell();
    else { toast('Quick check failed — sold at normal price', '小测失败，按原价出售'); const normal = sellPrice(instValue(it), marketMod(it.def), false); pr.coins += normal - price; doSell(); }
  });
  else doSell();
}

function unloadWeapon(it: ItemInst) {
  const pr = p();
  if (it.ammo && (it.loaded ?? 0) > 0) { autoPlace(pr.stash, makeInst(it.ammo, { count: it.loaded })); it.loaded = 0; saveProfile(pr); notify(); closeCard(); }
}

function Attachments({ it }: { it: ItemInst }) {
  const pr = p();
  const s = getDef(it.def).gear!.weapon!;
  const avail = pr.stash.items.filter((i) => getDef(i.def).kind === 'attachment');
  return (
    <div style={{ width: '100%', marginTop: 8 }}>
      <div class="slot-label">配件 = 词缀 ATTACHMENTS = AFFIXES</div>
      {s.slots.map((slot) => {
        const cur = it.att?.[slot];
        const opts = avail.filter((a) => getDef(a.def).gear!.attachment!.slot === slot);
        return (
          <div class="row small" key={slot} style={{ marginBottom: 6 }}>
            <span style={{ width: 60 }} class="dim">{slot}</span>
            {cur ? <><b class="accent">{getDef(cur).name}</b><button class="btn tiny" onClick={() => { autoPlace(pr.stash, makeInst(cur)); delete it.att![slot]; saveProfile(pr); notify(); closeCard(); }}>卸下</button></>
              : opts.length ? opts.slice(0, 3).map((a) => <button class="btn tiny" key={a.uid} onClick={() => { it.att = { ...(it.att ?? {}), [slot]: a.def }; removeItem(pr.stash, a.uid); saveProfile(pr); notify(); closeCard(); audio.ui('ok'); }}>安装 {getDef(a.def).name}</button>)
                : <span class="dim">仓库中没有可用配件</span>}
          </div>
        );
      })}
    </div>
  );
}

export function cardActions(game: Game | null) {
  return (it: ItemInst, loc: Loc) => {
    const d = getDef(it.def);
    const inRaid = store.screen === 'raid';
    const out = [];
    if (inRaid && d.kind === 'med' && loc.kind === 'grid' && loc.role !== 'loot') out.push(<button class="btn primary" onClick={() => { closeCard(); game?.useMed(loc.grid, it); game?.closeInventory(); }}>使用 Use</button>);
    if (!inRaid) {
      if (EQUIP_SLOTS.some((s) => slotAccepts(s, it)) && loc.kind === 'grid') out.push(<button class="btn" onClick={() => { closeCard(); equipOrStow(it, loc); }}>装备 Equip</button>);
      if (d.kind === 'weapon') out.push(<button class="btn" onClick={() => unloadWeapon(it)}>退弹 Unload</button>);
      out.push(<button class="btn" onClick={() => sellItem(it, loc, false)}>出售 Sell {fmtCoins(sellPrice(instValue(it), marketMod(it.def)))}</button>);
      if (isVocab(it) || d.word) out.push(<button class="btn primary" onClick={() => sellItem(it, loc, true)}>小测出售 +20%</button>);
      if (d.kind === 'weapon') out.push(<Attachments it={it} />);
    }
    return out;
  };
}

/** The slot a double-click equips into: an empty one that takes the item, else the one it would swap with. */
function equipSlotFor(it: ItemInst): EquipSlot | undefined {
  return EQUIP_SLOTS.find((s) => slotAccepts(s, it) && !p().equip[s]) ?? EQUIP_SLOTS.find((s) => slotAccepts(s, it));
}

/** The equipped gun a double-clicked ammo stack should load: right calibre, and not already full of that ammo. */
function gunFor(ammo: ItemInst): EquipSlot | undefined {
  const cal = getDef(ammo.def).gear?.ammo?.caliber;
  return (['primary', 'secondary'] as const).find((s) => {
    const w = p().equip[s];
    return w && getDef(w.def).gear!.weapon!.caliber === cal && (w.ammo !== ammo.def || (w.loaded ?? 0) < magSize(w));
  });
}

/** Puts an item into the open container or body: the first free spot, else tidies it to make room (once searched through). */
function putInLoot(it: ItemInst, from: Loc) {
  const lv = store.loot!;
  const searched = !lv.searching && lv.revealed >= lv.grid.items.length;
  const spot = findSpot(lv.grid, it) ?? (searched ? packGrid(lv.grid, tidyOrder, it) : null);
  if (!spot) { toast('No space', `${lv.title.split(' · ').pop()}里放不下了`); audio.ui('error'); return; }
  tryMove(it, from, { kind: 'grid', grid: lv.grid, role: 'loot' }, spot.x, spot.y, spot.rot);
}

const stashLoc = (): Loc => ({ kind: 'grid', grid: p().stash, role: 'stash' });

export function installInventoryActions(game: Game | null) {
  setUIActions({
    onQuick: (it, from) => {
      const inRaid = store.screen === 'raid';
      if (inRaid) {
        if (from.kind === 'grid' && from.role === 'loot') { stowLoot(it, from); return; }
        if (store.loot) putInLoot(it, from);
        return;
      }
      if (from.kind === 'grid' && from.role === 'stash') return equipOrStow(it, from);
      tryMove(it, from, stashLoc());
    },
    onUse: (it, from) => {
      const d = getDef(it.def);
      if (store.screen === 'raid') {
        if (from.kind === 'grid' && from.role === 'loot') {
          // gear for an empty slot goes on; anything else goes straight into the pack
          const slot = EQUIP_SLOTS.find((s) => slotAccepts(s, it) && !p().equip[s]) as EquipSlot | undefined;
          if (slot) { tryMove(it, from, { kind: 'slot', slot }); it.found = true; } else stowLoot(it, from);
          return;
        }
        // with a container or body open, your own things (carried or worn) go into it
        if (store.loot) return putInLoot(it, from);
        if (from.kind === 'grid') {
          if (d.kind === 'med') { game?.useMed(from.grid, it); game?.closeInventory(); return; }
          const slot = equipSlotFor(it);
          if (slot) tryMove(it, from, { kind: 'slot', slot });
          return;
        }
        // worn gear comes off into the pack
        if (d.kind === 'rig' || d.kind === 'backpack') { toast('Cannot stow', '胸挂/背包不能收进背包，可拖到容器里'); audio.ui('error'); return; }
        const t = firstFit(it);
        if (t) tryMove(it, from, t); else { toast('No space', '口袋、胸挂和背包都满了'); audio.ui('error'); }
        return;
      }
      // out of raid: ammo loads a gun, worn gear goes back to the stash, gear gets equipped, the rest swaps stash ↔ carried
      if (d.kind === 'ammo' && from.kind === 'grid') { const gun = gunFor(it); if (gun) return tryMove(it, from, { kind: 'slot', slot: gun }); }
      if (from.kind === 'slot') return tryMove(it, from, stashLoc());
      if (from.role === 'stash' || equipSlotFor(it)) return equipOrStow(it, from);
      tryMove(it, from, stashLoc());
    },
  });
}

type StashCat = 'all' | 'vocab' | 'gear' | 'supply' | 'affix' | 'key';
const STASH_CATS: [StashCat, string, string[]][] = [
  ['all', '全部 All', []], ['vocab', '词汇 Lexicon', ['word', 'form', 'sentence', 'pattern']], ['gear', '装备 Gear', ['weapon', 'armor', 'helmet', 'rig', 'backpack']],
  ['supply', '弹药医疗 Supplies', ['ammo', 'med']], ['affix', '配件 Affixes', ['attachment']], ['key', '钥匙 Keys', ['key']],
];

export function StashScreen() {
  const pr = p();
  const [cat, setCat] = useState<StashCat>('all');
  const [q, setQ] = useState('');
  const total = pr.stash.items.reduce((s, i) => s + instValue(i), 0);
  const kinds = STASH_CATS.find(([c]) => c === cat)![2];
  const needle = q.trim().toLowerCase();
  const matches = (it: ItemInst) => {
    const d = getDef(it.def);
    return (!kinds.length || kinds.includes(d.kind)) && (!needle || [d.name, d.word, d.cn, d.base].some((s) => s?.toLowerCase().includes(needle)));
  };
  const filtering = cat !== 'all' || !!needle;
  const hits = pr.stash.items.filter(matches);
  const loot = packGrids(pr).flatMap((g) => g.items).filter((i) => ['word', 'form', 'sentence', 'pattern', 'key'].includes(getDef(i.def).kind)).length;
  return (
    <div class="inv-wrap">
      <div class="panel" style={{ padding: 14, height: '100%', overflowY: 'auto' }}><PlayerGear inRaid={false} /></div>
      <div class="panel col" style={{ padding: 14, height: '100%', minWidth: 0 }}>
        <div class="row"><b>仓库 STASH</b><span class="dim small">{pr.stash.items.length} items · {fmtCoins(total)}</span>
          <span class="grow" />
          {loot ? <button class="btn tiny primary" onClick={() => run(unloadLootOp, ['Loot stored', `${loot} 件战利品已存入仓库`])}>战利品入库 ({loot})</button> : null}
          <button class="btn tiny" onClick={() => { sortStash(); }}>整理 Sort</button></div>
        <div class="row" style={{ flexWrap: 'wrap', gap: 6 }}>
          {STASH_CATS.map(([c, label, ks]) => {
            const n = ks.length ? pr.stash.items.filter((i) => ks.includes(getDef(i.def).kind)).length : pr.stash.items.length;
            return <button key={c} class={`btn tiny ${cat === c ? 'primary' : ''}`} onClick={() => setCat(c)}>{label} {n}</button>;
          })}
          <input class="ar-search" placeholder="搜索 Search" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.stopPropagation()} />
          {filtering ? <span class="small dim">匹配 {hits.length} 件 · {fmtCoins(hits.reduce((s, i) => s + instValue(i), 0))}</span> : null}
        </div>
        <div class="scroll" style={{ flex: 1 }}><GridView grid={pr.stash} loc={{ kind: 'grid', grid: pr.stash, role: 'stash' }} dim={filtering ? (it) => !matches(it) : undefined} /></div>
      </div>
      <ItemCardHost extraActions={cardActions(null)} />
    </div>
  );
}

function sortStash() {
  const pr = p();
  const items = [...pr.stash.items].sort((a, b) => getDef(b.def).tier - getDef(a.def).tier || b.w * b.h - a.w * a.h || getDef(b.def).value - getDef(a.def).value);
  pr.stash.items = [];
  for (const it of items) { it.rot = false; if (!autoPlace(pr.stash, it)) toast('Stash overflow', '仓库溢出'); }
  saveProfile(pr);
  notify();
}

/** In-raid inventory: own gear + opened container. */
export function RaidInventory({ game }: { game: Game }) {
  const lv = store.loot;
  const value = carriedGrids(p()).flatMap((g) => g.items).filter((i) => i.found).reduce((s, i) => s + instValue(i), 0);
  return (
    <div class="overlay" onContextMenu={(e) => e.preventDefault()}>
      <div class="row" style={{ marginBottom: 12 }}>
        <b style={{ fontSize: 18, letterSpacing: '0.1em' }}>INVENTORY · 背包</b>
        <span class="dim small">本局收获 Haul: <span class="gold">{fmtCoins(value)}</span></span>
        <span class="grow" />
        <KeyHints items={[['Tab/Esc', '关闭'], ['拖动', '移动'], ['R', '拖动时旋转'], ['Shift+左键', lv ? '拿取 / 放回' : '快速转移'], ['双击', lv ? '拿取 / 放进容器' : '装备 / 卸下 / 使用'], ['右键', '单词卡']]} />
        <button class="btn" onClick={() => game.closeInventory()}>关闭 Close</button>
      </div>
      <div class="inv-wrap" style={{ flex: 1, minHeight: 0 }}>
        <div class="panel" style={{ padding: 14, maxHeight: '100%', overflow: 'auto' }}><PlayerGear inRaid /></div>
        {lv ? (
          <div class="panel" style={{ padding: 14 }}>
            <div class="row" style={{ marginBottom: 8 }}><b>{lv.title}</b>{lv.searching ? <span class="accent small">搜索中 Searching…</span> : <span class="dim small">已搜索完毕</span>}
              <span class="grow" />
              <button class="btn tiny" disabled={lv.searching} onClick={() => takeAll(lv.grid)}>全部拿取 Take all</button></div>
            <GridView grid={lv.grid} loc={{ kind: 'grid', grid: lv.grid, role: 'loot' }} revealed={lv.revealed} searchProgress={lv.progress} />
            <KeyHints class="loot-keys" items={[['双击', '收入背包·自动排序'], ['Shift+左键', '快速收起'], ['拖动', '放到指定格子']]} />
            <div class="small dim" style={{ marginTop: 6 }}>双击背包里的物品或身上的装备，可直接放进这里。</div>
          </div>
        ) : <div class="panel" style={{ padding: 20, width: 340 }}><div class="dim">靠近容器按 <Kbd k="E" /> 搜索，可搜索的容器会有描边高亮。<br />Press E near a highlighted container to search it.</div>
          <div style={{ marginTop: 16 }}>{store.contracts.map((c) => <div key={c.id} class="small" style={{ marginBottom: 8 }}><b class={c.done ? 'accent' : ''}>{c.done ? '✔ ' : '○ '}{c.en}</b><div class="dim">{c.zh} · {fmtCoins(c.reward)}</div></div>)}</div></div>}
      </div>
      <ItemCardHost extraActions={cardActions(game)} />
    </div>
  );
}
