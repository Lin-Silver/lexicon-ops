import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { TIER_COLORS, type AttachSlot, type ItemDef, type ItemInst } from '../data/types';
import { getDef } from '../data/lexicon';
import { store, notify, toast } from '../game/store';
import { saveProfile, loadoutValue, EQUIP_SLOTS, SLOT_CN, CLASSIFIED_MIN, type EquipSlot } from '../game/profile';
import { fmtCoins, makeInst } from '../items/items';
import { magSize } from '../items/weaponStats';
import {
  commit, preview, shopFor, ownedFor, attachmentsFor, ammoTypesFor, buyEquipOp, equipOwnedOp, unequipOp, attachOp, detachOp,
  loadOp, supplyOp, resupplyOp, presetOp, presetActive, unloadLootOp, knifeRunOp, isKnifeRun, countCarried, countStash, packGrids,
  PRESETS, RESERVE_MAGS, WEAPON_SLOTS, type Op, type WeaponSlot,
} from '../economy/loadout';
import { TierChip, ItemCardHost, openCard, tierStyle } from './common';
import { speak } from '../learning/tts';
import { KNIVES, knifeSkin, type KnifeSkinId } from '../player/knives';
import { knifeIcon } from '../render/guns';
import { audio } from '../core/audio';

type Sel = { kind: 'slot'; slot: EquipSlot } | { kind: 'att'; slot: WeaponSlot; att: AttachSlot } | { kind: 'ammo'; slot: WeaponSlot };
const ATT_CN: Record<AttachSlot, string> = { scope: '瞄具', muzzle: '枪口', grip: '握把', mag: '弹匣', stock: '枪托' };
const MEDS = ['g:bandage', 'g:painkiller', 'g:firstaid', 'g:surgical'];

/** Runs a loadout operation atomically and reports the result. */
export function run(op: Op, done: [string, string]) {
  const p = store.profile!;
  const r = commit(p, op);
  if (r.ok) {
    audio.ui(r.cost > 0 ? 'coin' : 'ok');
    toast(done[0], `${r.cost > 0 ? `−${fmtCoins(r.cost)} · ` : ''}${done[1]}`);
    if (r.log.notes.length) toast(r.log.notes[0], '部分未完成 · partly done');
    saveProfile(p);
  } else {
    audio.ui('error');
    toast(r.log.notes[0] ?? 'Could not complete', '操作未完成');
  }
  notify();
}

const costLabel = (cost: number) => (cost > 0 ? fmtCoins(cost) : '免费 Free');

/** One-line key stats for a piece of gear. */
function gearStats(it: ItemInst | null, d: ItemDef) {
  if (d.gear?.weapon) {
    const s = d.gear.weapon;
    return `${s.caliber} · 伤害 ${s.damage} · ${s.rpm} RPM · 弹匣 ${it ? `${it.loaded ?? 0}/${magSize(it)}` : s.mag}`;
  }
  if (d.gear?.armor) return `防护 Lv${d.gear.armor.level} · 耐久 ${it ? Math.round(it.dur ?? 0) : d.gear.armor.dur}/${d.gear.armor.dur}`;
  if (d.gear?.grid) return `容量 ${d.gear.grid.w}×${d.gear.grid.h}${it?.grid ? ` · 已放 ${it.grid.items.length} 件` : ''}`;
  if (d.gear?.ammo) return `${d.gear.ammo.caliber} · 穿透 ${d.gear.ammo.level}`;
  if (d.gear?.med) return `+${d.gear.med.heal} HP · ${d.gear.med.time}s`;
  if (d.gear?.attachment) return d.gear.attachment.examples.slice(0, 3).map(([w, c]) => `${w} ${c}`).join(' · ');
  return '';
}

/** English gear word with pronunciation and its meaning. */
function WordLine({ d }: { d: ItemDef }) {
  if (!d.word) return null;
  return (
    <span class="small"><b class="accent">{d.word}</b>
      <button class="speak lo-speak" onClick={(e) => { e.stopPropagation(); speak(d.word!, 0.9, true); }}>🔊</button>
      <span class="dim">{d.cn}</span></span>
  );
}

/** Melee slot: the knife is always carried; pick its skin (looks and handling). */
function KnifeCard() {
  const p = store.profile!;
  const cur = knifeSkin(p.knifeSkin);
  const pickSkin = (id: KnifeSkinId) => { if (id === cur.id) return; p.knifeSkin = id; saveProfile(p); audio.ui('pick'); notify(); };
  const l = cur.light[0];
  return (
    <div class="lo-slot lo-knife">
      <div class="row small"><span class="dim" style={{ letterSpacing: '0.1em' }}>近战 · MELEE</span><span class="grow" /><span class="accent small">永久携带 · 不会丢失</span></div>
      <div class="knife-skins">
        {Object.values(KNIVES).map((k) => (
          <button key={k.id} class={`knife-skin ${k.id === cur.id ? 'on' : ''}`} onClick={() => pickSkin(k.id)} title={k.blurb}>
            <svg viewBox="0 0 200 70">{knifeIcon(k.id).map((d, i) => <path key={i} d={d.d} fill={d.fill} fill-rule={d.rule} />)}</svg>
            <b>{k.name}</b><span class="small dim">{k.cn}</span>
          </button>
        ))}
      </div>
      <span class="small"><b class="accent">{cur.word}</b> <span class="dim">{cur.phonetic}</span><button class="speak lo-speak" onClick={() => speak(cur.word, 0.9, true)}>🔊</button><span class="dim">{cur.wordCn}</span></span>
      <div class="small">{cur.blurb}</div>
      <div class="small dim mono">轻击 {l.dur.toFixed(2)}s · {cur.light.length} 段连击 · 距离 {l.reach} m · 右键 {cur.heavyName} · 移速 +{Math.round((cur.speed - 1) * 100)}%</div>
      <div class="small dim">按 3 切换 · V 快速挥刀 · F 检视 · 偷袭未察觉的敌人可无声击杀</div>
    </div>
  );
}

export function LoadoutScreen({ onBriefing }: { onBriefing: () => void }) {
  const p = store.profile!;
  const [sel, setSel] = useState<Sel>({ kind: 'slot', slot: 'primary' });
  const lv = loadoutValue(p);
  const loot = packGrids(p).flatMap((g) => g.items).filter((i) => ['word', 'form', 'sentence', 'pattern', 'key'].includes(getDef(i.def).kind)).length;
  const resupply = preview(p, resupplyOp);
  return (
    <>
      <div class="panel col lo-col" style={{ width: 430 }}>
        <h3>装备 Equipment<span class="dim">点选槽位更换</span></h3>
        <div class="scroll col" style={{ padding: '4px 10px 10px', gap: 8 }}>
          <KnifeCard />
          {EQUIP_SLOTS.map((slot) => <SlotRow key={slot} slot={slot} sel={sel} setSel={setSel} />)}
        </div>
      </div>
      <div class="panel col grow lo-col" style={{ minWidth: 0 }}>
        <Picker sel={sel} />
      </div>
      <div class="col lo-col" style={{ width: 380 }}>
        <div class="panel" style={{ padding: 14 }}>
          <div class="row"><span class="dim">英币 EngCoin</span><span class="grow" /><b class="gold mono" style={{ fontSize: 18 }}>{fmtCoins(p.coins)}</b></div>
          <div class="row" style={{ marginTop: 6 }}><span class="dim">战备值 Loadout value</span><span class="grow" /><b class={`mono ${lv >= CLASSIFIED_MIN ? 'accent' : ''}`}>{fmtCoins(lv)}</b></div>
          <div class="lo-bar"><div style={{ width: `${Math.min(100, (lv / CLASSIFIED_MIN) * 100)}%` }} /></div>
          <div class="small dim">{lv >= CLASSIFIED_MIN ? '已达到机密模式门槛 · Classified unlocked' : `距机密模式门槛还差 ${fmtCoins(CLASSIFIED_MIN - lv)}`}</div>
          <button class="btn primary" style={{ width: '100%', marginTop: 12 }} onClick={onBriefing}>任务简报 BRIEFING →</button>
          {!p.equip.primary && !p.equip.secondary ? <div class="small accent" style={{ marginTop: 6 }}>跑刀：只带近战刀出发 · Knife run</div> : null}
        </div>
        <div class="panel">
          <h3>补给 Supplies<span class="dim">随身携带</span></h3>
          <div style={{ padding: '8px 14px 12px' }} class="col">
            {WEAPON_SLOTS.map((slot) => {
              const w = p.equip[slot];
              if (!w?.ammo) return null;
              const have = countCarried(p, w.ammo), want = magSize(w) * RESERVE_MAGS[slot];
              const ad = getDef(w.ammo);
              return (
                <div class="row small" key={slot}>
                  <span style={{ width: 150 }}>{ad.name}</span>
                  <span class={`mono ${have >= want ? 'accent' : 'gold'}`}>{have}/{want}</span>
                  <span class="grow" />
                  <button class="btn tiny" disabled={ad.shop === undefined && countStash(p, w.ammo) === 0} onClick={() => run(supplyOp(w.ammo!, magSize(w)), [`+${magSize(w)} ${ad.name}`, '一个弹匣'])}>+1 弹匣</button>
                </div>
              );
            })}
            {MEDS.map((def) => {
              const d = getDef(def);
              return (
                <div class="row small" key={def}>
                  <span style={{ width: 150 }}>{d.name} <span class="dim">{d.cn}</span></span>
                  <span class="mono">×{countCarried(p, def)}</span>
                  <span class="grow" />
                  <button class="btn tiny" disabled={p.coins < d.shop! && countStash(p, def) === 0} onClick={() => run(supplyOp(def, 1), [`+1 ${d.name}`, d.cn])}>+1 · {countStash(p, def) ? '仓库' : fmtCoins(d.shop!)}</button>
                </div>
              );
            })}
            <button class="btn primary" style={{ marginTop: 4 }} onClick={() => run(resupplyOp, ['Resupplied', '弹匣装满 · 备弹与药品已补齐'])}>
              一键补给 Resupply · {costLabel(resupply.cost)}</button>
            <div class="small dim">先用仓库里的物资，不够再向军需处购买。每把武器装满弹匣，主武器带 {RESERVE_MAGS.primary} 个、副武器带 {RESERVE_MAGS.secondary} 个备用弹匣，另备绷带与止痛药。</div>
            {loot ? <button class="btn" onClick={() => run(unloadLootOp, ['Loot stored', `${loot} 件战利品已存入仓库`])}>战利品入库 Store loot ({loot})</button> : null}
          </div>
        </div>
        <div class="panel">
          <h3>配装方案 Presets</h3>
          <div class="col" style={{ padding: '8px 12px 12px' }}>
            <div class="lo-preset">
              <div class="row"><b>跑刀 Knife run</b>{isKnifeRun(p) ? <span class="accent small">当前 Equipped</span> : null}<span class="grow" /><span class="gold mono small">Ɛ 0</span></div>
              <div class="small dim">所有装备放回仓库，只带战术刀进图：零成本，阵亡也不损失任何东西。局内可以捡枪；偷袭未察觉的敌人可无声击杀。</div>
              <button class="btn tiny primary" style={{ marginTop: 6 }} disabled={isKnifeRun(p)} onClick={() => run(knifeRunOp, ['Knife run', '装备已放回仓库 · 只带战术刀'])}>一键跑刀 Knife only</button>
            </div>
            {PRESETS.map((pr) => {
              const pv = preview(p, presetOp(pr));
              const active = presetActive(p, pr);
              return (
                <div class="lo-preset" key={pr.id}>
                  <div class="row"><b>{pr.cn} {pr.name}</b>{active ? <span class="accent small">当前 Equipped</span> : null}<span class="grow" /><span class="gold mono small">{costLabel(pv.cost)}</span></div>
                  <div class="small dim">{pr.desc}</div>
                  <button class="btn tiny primary" style={{ marginTop: 6 }} disabled={!pv.afford || !pv.ok}
                    onClick={() => run(presetOp(pr), [`${pr.name} loadout`, `${pr.cn}配装完成`])}>
                    {pv.afford ? '一键配装 Apply' : `英币不足（还差 ${fmtCoins(pv.cost - p.coins)}）`}</button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      <ItemCardHost />
    </>
  );
}

function SlotRow({ slot, sel, setSel }: { slot: EquipSlot; sel: Sel; setSel: (s: Sel) => void }) {
  const p = store.profile!;
  const it = p.equip[slot];
  const d = it ? getDef(it.def) : null;
  const on = sel.slot === slot;
  const weapon = (slot === 'primary' || slot === 'secondary') && d?.gear?.weapon ? slot : null;
  return (
    <div class={`lo-slot ${on && sel.kind === 'slot' ? 'on' : ''}`} style={d ? tierStyle(d.tier) : undefined} onClick={() => setSel({ kind: 'slot', slot })}>
      <div class="row small"><span class="dim" style={{ letterSpacing: '0.1em' }}>{SLOT_CN[slot]} · {slot.toUpperCase()}</span><span class="grow" />
        {it ? <button class="btn tiny" onClick={(e) => { e.stopPropagation(); run(unequipOp(slot), [`Unequipped ${d!.name}`, '已放回仓库']); }}>卸下</button> : null}</div>
      {it && d ? (
        <>
          <div class="row"><b style={{ fontSize: 16 }}>{d.name}</b><TierChip t={d.tier} /></div>
          <WordLine d={d} />
          <div class="small dim">{gearStats(it, d)}</div>
          {weapon ? (
            <div class="row lo-chips" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
              <button class={`btn tiny ${sel.kind === 'ammo' && on ? 'primary' : ''}`} onClick={(e) => { e.stopPropagation(); setSel({ kind: 'ammo', slot: weapon }); }}>
                弹药 {it.ammo ? getDef(it.ammo).name.split(' ').slice(1).join(' ') : '—'}</button>
              {d.gear!.weapon!.slots.map((a) => (
                <button key={a} class={`btn tiny ${sel.kind === 'att' && on && sel.att === a ? 'primary' : ''}`} onClick={(e) => { e.stopPropagation(); setSel({ kind: 'att', slot: weapon, att: a }); }}>
                  {ATT_CN[a]} {it.att?.[a] ? getDef(it.att[a]!).gear!.attachment!.affix : '＋'}</button>
              ))}
            </div>
          ) : null}
        </>
      ) : <div class="dim">空 Empty — 点击选择装备</div>}
    </div>
  );
}

/** Middle column: what can go into the selected slot / affix slot / magazine. */
function Picker({ sel }: { sel: Sel }) {
  const p = store.profile!;
  if (sel.kind === 'ammo') {
    const w = p.equip[sel.slot];
    if (!w) return <Empty />;
    const cal = getDef(w.def).gear!.weapon!.caliber;
    return (
      <>
        <h3>{SLOT_CN[sel.slot]}弹药 · {cal}<span class="dim">弹药等级 = 语言阶梯 Letter → Sentence</span></h3>
        <div class="scroll" style={{ padding: '0 8px' }}><table class="list"><tbody>
          {ammoTypesFor(cal).map((d) => {
            const own = countCarried(p, d.id) + countStash(p, d.id);
            const cur = w.ammo === d.id;
            return (
              <tr key={d.id}>
                <td><b style={{ color: TIER_COLORS[d.tier] }}>{d.name}</b><div><WordLine d={d} /></div></td>
                <td class="small dim">穿透 {d.gear!.ammo!.level}</td>
                <td class="small mono">持有 {own}</td>
                <td class="small gold mono">{d.shop !== undefined ? `${fmtCoins(d.shop * 60)} / 60` : '不出售'}</td>
                <td><div class="row">
                  {cur ? <span class="accent small">已装填</span>
                    : <button class="btn tiny" disabled={own === 0 && (d.shop === undefined || p.coins < d.shop * magSize(w))} onClick={() => run(loadOp(sel.slot, d.id), [`Loaded ${d.name}`, '已换装弹药'])}>装填 Load</button>}
                  <button class="btn tiny" disabled={d.shop === undefined || p.coins < d.shop * 60} onClick={() => run(supplyOp(d.id, 60), [`+60 ${d.name}`, '已放入胸挂/背包'])}>+60 携带</button>
                </div></td>
              </tr>
            );
          })}
        </tbody></table></div>
      </>
    );
  }
  if (sel.kind === 'att') {
    const w = p.equip[sel.slot];
    if (!w) return <Empty />;
    const cur = w.att?.[sel.att];
    const { owned, shop } = attachmentsFor(p, sel.att);
    return (
      <>
        <h3>配件 = 词缀 · {ATT_CN[sel.att]} {sel.att}<span class="dim">{getDef(w.def).name}</span></h3>
        <div class="scroll" style={{ padding: '6px 10px' }}>
          {cur ? <div class="row lo-opt"><span>已安装 <b class="accent">{getDef(cur).name}</b></span><span class="grow" />
            <button class="btn tiny" onClick={() => run(detachOp(sel.slot, sel.att), ['Detached', '配件已放回仓库'])}>卸下</button></div> : null}
          {owned.length ? <div class="slot-label" style={{ marginTop: 8 }}>仓库 OWNED</div> : null}
          {owned.map((a) => <OptRow key={a.uid} d={getDef(a.def)} it={a} action={<button class="btn tiny" onClick={() => run(attachOp(sel.slot, a.def, false), [`Installed ${getDef(a.def).name}`, '免费安装'])}>安装</button>} />)}
          <div class="slot-label" style={{ marginTop: 8 }}>军需处 QUARTERMASTER</div>
          {shop.map((d) => <OptRow key={d.id} d={d} action={cur === d.id ? <span class="accent small">已安装</span>
            : <button class="btn tiny primary" disabled={p.coins < d.shop!} onClick={() => run(attachOp(sel.slot, d.id, true), [`Installed ${d.name}`, d.cn])}>购买并安装 {fmtCoins(d.shop!)}</button>} />)}
        </div>
      </>
    );
  }
  const slot = sel.slot;
  const owned = ownedFor(p, slot);
  const cur = p.equip[slot];
  return (
    <>
      <h3>{SLOT_CN[slot]} · {slot}<span class="dim">仓库中的装备免费 · 军需处直接用英币购买并装备</span></h3>
      <div class="scroll" style={{ padding: '6px 10px' }}>
        <div class="slot-label">仓库 OWNED ({owned.length})</div>
        {owned.length ? owned.map((it) => <OptRow key={it.uid} d={getDef(it.def)} it={it}
          action={<button class="btn tiny" onClick={() => run(equipOwnedOp(slot, it.uid), [`Equipped ${getDef(it.def).name}`, '来自仓库'])}>装备 Equip</button>} />)
          : <div class="small dim" style={{ margin: '4px 0 8px' }}>仓库里没有可用于此槽位的装备。</div>}
        <div class="slot-label" style={{ marginTop: 10 }}>军需处 QUARTERMASTER</div>
        {shopFor(slot).map((d) => {
          const pv = preview(p, buyEquipOp(slot, d.id));
          return <OptRow key={d.id} d={d} action={cur?.def === d.id ? <span class="accent small">已装备</span>
            : <button class="btn tiny primary" disabled={p.coins < pv.cost} title={pv.cost > d.shop! ? `含首个弹匣 ${fmtCoins(pv.cost - d.shop!)}` : ''}
                onClick={() => run(buyEquipOp(slot, d.id), [`Bought ${d.name}`, d.word ? `${d.word}：${d.cn}` : d.cn])}>购买并装备 {fmtCoins(pv.cost)}</button>} />;
        })}
      </div>
    </>
  );
}

function OptRow({ d, it, action }: { d: ItemDef; it?: ItemInst; action: ComponentChildren }) {
  return (
    <div class="row lo-opt" style={tierStyle(d.tier)}>
      <div class="col grow" style={{ gap: 2, minWidth: 0 }}>
        <div class="row"><b class="lo-name" onClick={() => openCard(it ?? makeInst(d.id), { kind: 'grid', grid: store.profile!.stash, role: 'stash' })}>{d.name}</b><TierChip t={d.tier} /></div>
        <WordLine d={d} />
        <div class="small dim">{gearStats(it ?? null, d)}</div>
      </div>
      {action}
    </div>
  );
}

const Empty = () => <div class="dim" style={{ padding: 20 }}>请先在左侧装备一把武器。</div>;
