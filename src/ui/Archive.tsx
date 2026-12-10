import { useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { store } from '../game/store';
import { getDef, hasDef, pools } from '../data/lexicon';
import { GEAR } from '../data/gear';
import { TIER_COLORS, TIER_NAMES, TIER_CN, type ItemDef, type ItemInst } from '../data/types';
import { makeInst } from '../items/items';
import type { Grid } from '../items/grid';
import { isMastered, inMistakeBook } from '../learning/srs';
import { speak } from '../learning/tts';
import { ItemCardHost, openCard, vocabTitle } from './common';
import { audio } from '../core/audio';

type Sub = 'collection' | 'intel' | 'review';
type Kind = 'word' | 'form' | 'sentence' | 'pattern' | 'gear';
const KINDS: Kind[] = ['word', 'form', 'sentence', 'pattern', 'gear'];
const KIND_LABEL: Record<Kind, string> = { word: '单词 Words', form: '词形 Forms', sentence: '例句 Sentences', pattern: '句式 Patterns', gear: '装备词汇 Gear' };
const kindOf = (d: ItemDef): Kind => (d.kind === 'word' || d.kind === 'form' || d.kind === 'sentence' || d.kind === 'pattern' ? d.kind : 'gear');
const totalOf = (k: Kind) => (k === 'gear' ? GEAR.size : pools[k].reduce((n, t) => n + t.length, 0));

/** Standing mission intel for Harbor Academy (also shown on the deploy screen). */
export const MAP_INTEL = {
  en: 'A coastal research academy was abandoned overnight. Its Archive holds the rarest lexicon in the region. A handful of guards still patrol the grounds.',
  zh: '一所海滨研究学院一夜之间被废弃。它的档案室里藏有本地区最稀有的词汇。仍有少量守卫在巡逻。',
};

/** Lobby archive: everything collected, every intercepted transmission, and spaced-repetition review. */
export function Archive({ review }: { review: ComponentChildren }) {
  const [sub, setSub] = useState<Sub>('collection');
  const p = store.profile!;
  const tabs: [Sub, string][] = [['collection', `收藏 Collection`], ['intel', `情报 Intel (${Object.keys(p.intel ?? {}).length + 1})`], ['review', '复习 Review']];
  return (
    <div class="col grow" style={{ minWidth: 0, minHeight: 0 }}>
      <div class="row">{tabs.map(([t, l]) => <button key={t} class={`btn ${sub === t ? 'primary' : ''}`} onClick={() => { setSub(t); audio.click(); }}>{l}</button>)}</div>
      <div class="row grow" style={{ minHeight: 0, gap: 16, alignItems: 'stretch' }}>
        {sub === 'collection' && <Collection />}
        {sub === 'intel' && <Intel />}
        {sub === 'review' && review}
      </div>
    </div>
  );
}

/** How many of each item the player holds right now (stash, vault, pack and equipment). */
function holdings(): Map<string, number> {
  const p = store.profile!;
  const out = new Map<string, number>();
  const add = (it: ItemInst) => { out.set(it.def, (out.get(it.def) ?? 0) + (it.count && getDef(it.def).kind !== 'ammo' ? it.count : 1)); it.grid?.items.forEach(add); };
  const grids: Grid[] = [p.stash, p.vault, p.pockets];
  for (const g of grids) g.items.forEach(add);
  for (const it of Object.values(p.equip)) if (it) add(it);
  return out;
}

function Collection() {
  const p = store.profile!;
  const [kind, setKind] = useState<Kind | 'all'>('all');
  const [tier, setTier] = useState(-1);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'tier' | 'count' | 'az'>('tier');
  const held = holdings();
  const ids = new Set([...Object.keys(p.collected), ...held.keys()].filter(hasDef));
  const all = [...ids].map((id) => ({ d: getDef(id), n: p.collected[id] ?? 0, own: held.get(id) ?? 0, card: p.srs[id] }));
  const byKind = new Map(KINDS.map((k) => [k, all.filter((e) => kindOf(e.d) === k).length]));
  const needle = q.trim().toLowerCase();
  const list = all
    .filter((e) => (kind === 'all' || kindOf(e.d) === kind) && (tier < 0 || e.d.tier === tier))
    .filter((e) => !needle || [e.d.name, e.d.word, e.d.cn, e.d.base].some((s) => s?.toLowerCase().includes(needle)))
    .sort((a, b) => sort === 'az' ? a.d.name.localeCompare(b.d.name) : sort === 'count' ? b.n - a.n || b.d.tier - a.d.tier : b.d.tier - a.d.tier || b.n - a.n || a.d.name.localeCompare(b.d.name));
  const shown = list.slice(0, 400);
  return (
    <>
      <div class="col" style={{ width: 300 }}>
        <div class="panel"><h3>收藏进度 Progress</h3>
          <div class="col" style={{ padding: 12, gap: 8 }}>
            {(['all', ...KINDS] as const).map((k) => {
              const have = k === 'all' ? all.length : byKind.get(k)!;
              const total = k === 'all' ? null : totalOf(k);
              return (
                <div key={k} class={`ar-kind ${kind === k ? 'on' : ''}`} onClick={() => setKind(k)}>
                  <div class="row small"><b>{k === 'all' ? '全部 All' : KIND_LABEL[k]}</b><span class="grow" /><span class="mono">{have}{total ? <span class="dim"> / {total.toLocaleString()}</span> : null}</span></div>
                  {total ? <div class="lo-bar"><div style={{ width: `${Math.max(have ? 1.5 : 0, (have / total) * 100)}%` }} /></div> : null}
                </div>
              );
            })}
          </div>
        </div>
        <div class="panel"><h3>品质 Tier</h3>
          <div class="row" style={{ padding: 12, flexWrap: 'wrap', gap: 6 }}>
            <button class={`btn tiny ${tier < 0 ? 'primary' : ''}`} onClick={() => setTier(-1)}>全部</button>
            {TIER_NAMES.map((n, t) => <button key={n} class="btn tiny" style={{ borderColor: TIER_COLORS[t], background: tier === t ? TIER_COLORS[t] : undefined, color: tier === t ? '#fff' : undefined }} onClick={() => setTier(t)}>{TIER_CN[t]} {n}</button>)}
          </div>
        </div>
        <div class="small dim" style={{ padding: '0 4px' }}>撤离带出的物资会计入收藏；当前持有的物品（仓库、保险箱、随身装备）也会显示。点击任意一行查看单词卡、例句并朗读。</div>
      </div>
      <div class="panel col grow" style={{ minWidth: 0 }}>
        <h3>
          <span>{kind === 'all' ? '全部收藏 All collected' : KIND_LABEL[kind]} · {list.length}</span>
          <span class="row">
            <input class="ar-search" placeholder="搜索 Search (English / 中文)" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.stopPropagation()} />
            <select value={sort} onChange={(e) => setSort((e.target as HTMLSelectElement).value as never)}>
              <option value="tier">按品质</option><option value="count">按收集次数</option><option value="az">A → Z</option>
            </select>
          </span>
        </h3>
        <div class="scroll" style={{ flex: 1, padding: '0 8px' }}>
          <table class="list"><thead><tr><th>品质</th><th>ENGLISH</th><th>中文</th><th>类别</th><th>收集</th><th>持有</th><th>掌握</th><th /></tr></thead><tbody>
            {shown.map(({ d, n, own, card }) => {
              const say = d.kind === 'pattern' ? d.example![0] : d.word ?? d.name;
              return (
                <tr key={d.id} class="ar-row" onClick={() => openCard(makeInst(d.id), { kind: 'grid', grid: p.stash, role: 'stash' })}>
                  <td><span class="tierchip" style={{ background: TIER_COLORS[d.tier] }}>{TIER_CN[d.tier]}</span></td>
                  <td><b style={{ color: TIER_COLORS[d.tier] }}>{trim(vocabTitle(d), 64)}</b>{d.phonetic ? <span class="dim small"> /{d.phonetic}/</span> : null}{d.kind !== 'word' && d.word ? <span class="small accent"> {d.word}</span> : null}</td>
                  <td class="small dim">{trim(d.cn, 34)}</td>
                  <td class="small dim">{KIND_LABEL[kindOf(d)].split(' ')[0]}</td>
                  <td class="small mono">{n ? `×${n}` : '—'}</td>
                  <td class="small mono">{own || '—'}</td>
                  <td class="small">{!card ? <span class="dim">未学</span> : isMastered(card) ? <span class="accent">已掌握</span> : inMistakeBook(card) ? <span class="danger">错词本</span> : '学习中'}</td>
                  <td><button class="speak lo-speak" onClick={(e) => { e.stopPropagation(); speak(say, 0.9, true); }}>🔊</button></td>
                </tr>
              );
            })}
          </tbody></table>
          {list.length > shown.length ? <div class="dim small" style={{ padding: 10 }}>仅显示前 {shown.length} 条，用搜索或筛选缩小范围。</div> : null}
          {!list.length ? <div class="dim" style={{ padding: 20 }}>{all.length ? '没有符合筛选条件的条目。' : '还没有收藏。进入行动搜集单词、例句和句式，成功撤离后会记录在这里。'}</div> : null}
        </div>
      </div>
      <ItemCardHost />
    </>
  );
}

const trim = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '…' : s);

function Intel() {
  const p = store.profile!;
  const list = Object.values(p.intel ?? {}).sort((a, b) => b.first - a.first);
  return (
    <div class="panel col grow" style={{ minWidth: 0 }}>
      <h3>情报档案 Intel archive<span class="dim">行动中的无线电通讯会自动归档，可反复阅读、朗读</span></h3>
      <div class="scroll col" style={{ padding: 14, gap: 10 }}>
        <IntelItem en={MAP_INTEL.en} zh={MAP_INTEL.zh} tag="任务情报 Mission intel · Harbor Academy" />
        {list.map((e) => <IntelItem key={e.en} en={e.en} zh={e.zh} tag={`无线电 Radio · 收到 ${e.n} 次 · ${new Date(e.first).toLocaleDateString()}`} />)}
        {!list.length ? <div class="dim small">还没有截获的无线电通讯。进入行动后，指挥部与敌方频道的通讯都会出现在这里。</div> : null}
      </div>
    </div>
  );
}

function IntelItem({ en, zh, tag }: { en: string; zh: string; tag: string }) {
  return (
    <div class="ar-intel">
      <div class="small dim" style={{ letterSpacing: '0.08em' }}>{tag}</div>
      <div class="ar-en">{en}<button class="speak lo-speak" onClick={() => speak(en, 0.9, true)}>🔊</button></div>
      <div class="dim">{zh}</div>
    </div>
  );
}
