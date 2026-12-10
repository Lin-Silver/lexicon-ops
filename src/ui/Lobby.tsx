import { useMemo, useState } from 'preact/hooks';
import { store, notify, toast, type RaidMode } from '../game/store';
import { saveProfile, loadoutValue, VAULT_SIZES, VAULT_UPGRADE_COST, newProfile, CLASSIFIED_MIN } from '../game/profile';
import { GEAR } from '../data/gear';
import { getDef, pools, lexiconStats } from '../data/lexicon';
import { TIER_COLORS, TIER_NAMES, TIER_CN, type ItemDef } from '../data/types';
import { makeInst, instValue, fmtCoins } from '../items/items';
import { autoPlace } from '../items/grid';
import { buyPrice, marketMod, sellPrice } from '../economy/market';
import { mulberry32, hashStr, pick } from '../core/rng';
import { StashScreen, sellItem } from './Inventory';
import { TUTORIAL_REWARD } from '../game/tutorial';
import { tierStyle, TierChip, ItemCard, closeCard } from './common';
import { vocabTitle } from './common';
import { QuizRunner } from './Quiz';
import { LoadoutScreen, run } from './Loadout';
import { knifeRunOp } from '../economy/loadout';
import { Archive, MAP_INTEL } from './Archive';
import { makeQuestion } from '../learning/quiz';
import { isMastered, inMistakeBook, isDue } from '../learning/srs';
import { speak } from '../learning/tts';
import { audio } from '../core/audio';
import { BOSS_CHANCE, type Game } from '../game/game';
import { SettingsForm, SettingsCard, SettingsRow, applySetting, type SetFn } from './Settings';

type Tab = 'deploy' | 'loadout' | 'stash' | 'market' | 'shop' | 'archive' | 'settings';
export { CLASSIFIED_MIN } from '../game/profile';

export function Lobby({ game }: { game: Game }) {
  const [tab, setTab] = useState<Tab>('deploy');
  const p = store.profile!;
  const tabs: [Tab, string][] = [['deploy', '行动 DEPLOY'], ['loadout', '战备 LOADOUT'], ['stash', '仓库 STASH'], ['market', '市场 MARKET'], ['shop', '军需 SHOP'], ['archive', '档案 ARCHIVE'], ['settings', '设置 SETTINGS']];
  const briefing = () => { audio.ensure(); store.screen = 'briefing'; notify(); };
  return (
    <div class="full lobby">
      <div class="topbar">
        <div class="brand">LEXICON <span>OPS</span></div>
        {tabs.map(([t, l]) => { const [zh, en] = l.split(' '); return <button key={t} class={`tab ${tab === t ? 'on' : ''}`} onClick={() => { setTab(t); audio.click(); closeCard(); }}><b>{zh}</b><small>{en}</small></button>; })}
        <div class="coins mono"><small>英币 ENGCOIN</small>{fmtCoins(p.coins)}</div>
      </div>
      <div class="lobby-body">
        {tab === 'deploy' && <Deploy game={game} toLoadout={() => setTab('loadout')} />}
        {tab === 'loadout' && <LoadoutScreen onBriefing={briefing} />}
        {tab === 'stash' && <StashScreen />}
        {tab === 'market' && <Market />}
        {tab === 'shop' && <Shop />}
        {tab === 'archive' && <Archive review={<Dictionary />} />}
        {tab === 'settings' && <SettingsTab game={game} />}
      </div>
    </div>
  );
}

function Deploy({ game, toLoadout }: { game: Game; toLoadout: () => void }) {
  const p = store.profile!;
  const lv = loadoutValue(p);
  const canClassified = lv >= CLASSIFIED_MIN;
  const armed = !!(p.equip.primary || p.equip.secondary);
  const garrison = game.map.zones.reduce((n, z) => n + z.guards, 0); // Top Secret mans every zone
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  const pickGated = (mode: RaidMode, cn: string) => {
    if (canClassified) { store.raidMode = mode; notify(); } else toast(`Needs loadout value ${fmtCoins(CLASSIFIED_MIN)}`, `${cn}模式需要战备值达到门槛`);
  };
  return (
    <>
      <div class="panel deploy-card interactive">
        <div class="hero" style={{ backgroundImage: `url(${game.mapImage})`, backgroundSize: '160%', backgroundPosition: '40% 45%' }}>
          <div class="name">HARBOR ACADEMY<div class="small dim" style={{ letterSpacing: '0.3em' }}>海港学院</div></div>
        </div>
        <div style={{ padding: 16 }} class="col">
          <div class="dim small">Intel: {MAP_INTEL.en}</div>
          <div class="dim small">情报：{MAP_INTEL.zh}</div>
          <div class="row" style={{ alignItems: 'stretch' }}>
            <div class={`mode ${store.raidMode === 'normal' ? 'on' : ''}`} onClick={() => { store.raidMode = 'normal'; notify(); }}><b>常规 Normal</b><div class="small dim">无门槛 · <span style={{ whiteSpace: 'nowrap' }}>4–8 名敌人</span> · <span style={{ whiteSpace: 'nowrap' }}>校长 {pct(BOSS_CHANCE.normal)}</span></div></div>
            <div class={`mode ${store.raidMode === 'classified' ? 'on' : ''} ${canClassified ? '' : 'locked'}`} onClick={() => pickGated('classified', '机密')}>
              <b>机密 Classified</b><div class="small dim">战备值 ≥ {fmtCoins(CLASSIFIED_MIN)} · <span style={{ whiteSpace: 'nowrap' }}>5–9 名敌人</span> · <span style={{ whiteSpace: 'nowrap' }}>校长 {pct(BOSS_CHANCE.classified)}</span> · 更多金/红</div></div>
            <div class={`mode ${store.raidMode === 'topSecret' ? 'on' : ''} ${canClassified ? '' : 'locked'}`} onClick={() => pickGated('topSecret', '绝密')}
              title={`原版人机：每个区域满编守卫（共 ${garrison} 名 + 校长），开局 1:15 和 7:00 各有 2 名敌对干员渗透；人机强度固定为原版（困难），不受设置影响；物资同机密`}>
              <b>绝密 Top Secret</b><div class="small dim">战备值 ≥ {fmtCoins(CLASSIFIED_MIN)} · <span style={{ whiteSpace: 'nowrap' }}>{garrison + 1}+ 名敌人</span> · 原版强度</div></div>
          </div>
          <div class="row"><span>战备值 Loadout value</span><span class="grow" /><b class={canClassified ? 'accent' : ''}>{fmtCoins(lv)}</b></div>
          {!armed ? <div class="accent small">跑刀模式：只携带 EDGE 战术刀出发，零成本 · Knife run（也可到「战备」配装）</div>
            : <button class="btn tiny" style={{ alignSelf: 'flex-start' }} onClick={() => run(knifeRunOp, ['Knife run', '装备已放回仓库 · 只带战术刀'])}>一键跑刀 Knife run · Ɛ0</button>}
          <div class="row">
            <button class="btn big" onClick={toLoadout}>战备 LOADOUT</button>
            <button class="btn big grow primary" onClick={() => { audio.ensure(); store.screen = 'briefing'; notify(); }}>任务简报 BRIEFING →</button>
          </div>
        </div>
      </div>
      <div class="col grow">
        <BootCampCard game={game} />
        <div class="panel"><h3>档案 Operator record</h3>
          <div class="statgrid" style={{ padding: 12 }}>
            <div class="stat"><b>{p.stats.raids}</b><span>RAIDS 出击</span></div>
            <div class="stat"><b>{p.stats.extracts}</b><span>EXTRACTED 撤离</span></div>
            <div class="stat"><b>{p.stats.kills}</b><span>KILLS 击倒</span></div>
            <div class="stat"><b>{Object.keys(p.collected).length}</b><span>COLLECTED 收集词条</span></div>
            <div class="stat"><b>{Object.values(p.srs).filter(isMastered).length}</b><span>MASTERED 已掌握</span></div>
            <div class="stat"><b class="gold">{fmtCoins(p.stats.bestHaul)}</b><span>BEST HAUL 最佳收获</span></div>
          </div>
        </div>
        <div class="panel"><h3>操作 Controls</h3>
          <div style={{ padding: '10px 14px', lineHeight: 1.9 }} class="small">
            WASD 移动 · Shift 冲刺 · C 蹲(切换) / 按住 Ctrl 蹲 · Space 跳(蹲下时起身) · Q/E 侧身 · 鼠标左键 射击 · 右键 瞄准 · R 换弹 · 1/2 切枪 · 3 战术刀 · V 快速挥刀 · 滚轮 切换 · F 检视<br />
            持刀：左键 轻击连招 · 右键 重击 · F 检视；刀皮在「战备 LOADOUT」里选：EDGE 战术刀（左右交替连招 / 重刺，移速 +10%）· CRESCENT 新月指环刀（三段快连 / 绕指回旋斩，移速 +15%，距离更短）<br />
            E 交互/搜索 · Tab 背包 · M 地图 · H 快捷治疗 · Esc 暂停<br />
            <span class="dim">注意：按住 Ctrl 蹲时再按 W 是浏览器的「关闭标签页」快捷键，网页无法拦截；对局中会先弹出确认框，推荐用 C 蹲。</span><br />
            <span class="dim">物资就是单词：品质越高的单词越难，越值钱。拼写正确才能开保险箱和门禁；搜到的物品双击就能收进背包，不用拼写。</span>
          </div>
        </div>
        <div class="panel"><h3>词库 Lexicon database</h3>
          <div style={{ padding: '10px 14px' }} class="small dim">{(() => { const s = lexiconStats(); return s ? `${s.words} 单词 · ${s.forms} 词形变化 · ${s.sentences} 例句物资 · ${s.patterns} 句式（ECDICT / Tatoeba）` : ''; })()}</div>
        </div>
      </div>
    </>
  );
}

/** Entry to the Boot Camp tutorial (recommended until it has been finished once). */
function BootCampCard({ game }: { game: Game }) {
  const p = store.profile!;
  const start = () => {
    audio.ensure();
    store.screen = 'deploying';
    notify();
    setTimeout(async () => {
      await game.startTutorial(p);
      store.screen = 'raid';
      notify();
      game.input.lock();
    }, 60);
  };
  return (
    <div class={`panel bootcamp ${p.tutorialDone ? '' : 'recommend'}`}>
      <div class="bc-body">
        <div class="bc-title">新兵训练场 <span>BOOT CAMP</span>{!p.tutorialDone ? <span class="bc-badge">推荐 · 首次完成 +{fmtCoins(TUTORIAL_REWARD)}</span> : <span class="bc-done">✓ 已完成</span>}</div>
        <div class="small dim">约 5 分钟熟悉全部操作：移动、冲刺、跳跃、蹲伏 → 搜索与收纳 → 拼写开锁 → 射击 → 掏刀偷袭 → 治疗 → 地图与撤离。使用训练装备，不消耗也不会带走你仓库里的东西。</div>
      </div>
      <button class={`btn big ${p.tutorialDone ? '' : 'primary'}`} onClick={start}>{p.tutorialDone ? '再练一次' : '开始训练'} →</button>
    </div>
  );
}

// ---------------------------------------------------------------- market
function Market() {
  const p = store.profile!;
  const [view, setView] = useState<ItemDef | null>(null);
  const day = Math.floor(Date.now() / 86_400_000);
  const offers = useMemo(() => {
    const rng = mulberry32(hashStr(`market${day}`) ^ p.stats.raids);
    const out: ItemDef[] = [];
    for (let t = 0; t < 6; t++) for (let i = 0; i < [4, 4, 3, 3, 2, 1][t]; i++) out.push(getDef(pick(rng, pools.word[t])));
    out.push(getDef(pick(rng, pools.pattern[3])), getDef(pick(rng, pools.sentence[1])));
    return out;
  }, [day, p.stats.raids]);
  const vocab = p.stash.items.filter((i) => ['word', 'form', 'sentence', 'pattern'].includes(getDef(i.def).kind)).sort((a, b) => instValue(b) - instValue(a));
  return (
    <>
      <div class="panel col" style={{ flex: 1.2, minWidth: 0 }}>
        <h3>出售 SELL · 仓库中的词汇 <span>{vocab.length}</span></h3>
        <div class="scroll" style={{ flex: 1, padding: '0 8px' }}>
          <table class="list">
            <thead><tr><th>ITEM</th><th>释义</th><th>品质</th><th>今日价</th><th /></tr></thead>
            <tbody>
              {vocab.map((it) => {
                const d = getDef(it.def); const m = marketMod(it.def);
                return (
                  <tr key={it.uid}>
                    <td><b>{vocabTitle(d).length > 48 ? vocabTitle(d).slice(0, 48) + '…' : vocabTitle(d)}</b> <button class="speak" style={{ width: 24, height: 24, fontSize: 11 }} onClick={() => speak(d.kind === 'pattern' ? d.example![0] : d.name, 0.9, true)}>🔊</button></td>
                    <td class="dim small">{d.cn}</td>
                    <td><span class="tierchip" style={{ background: TIER_COLORS[d.tier] }}>{TIER_CN[d.tier]}</span></td>
                    <td class="gold mono">{fmtCoins(sellPrice(instValue(it), m))} <span class={m >= 1 ? 'accent small' : 'danger small'}>{m >= 1 ? '▲' : '▼'}{Math.abs(Math.round((m - 1) * 100))}%</span></td>
                    <td><div class="row"><button class="btn tiny" onClick={() => sellItem(it, { kind: 'grid', grid: p.stash, role: 'stash' }, false)}>出售</button><button class="btn tiny primary" onClick={() => sellItem(it, { kind: 'grid', grid: p.stash, role: 'stash' }, true)}>小测 +20%</button></div></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {!vocab.length ? <div class="dim" style={{ padding: 20 }}>仓库里还没有词汇。去行动中搜集吧！</div> : null}
        </div>
      </div>
      <div class="panel col" style={{ flex: 1, minWidth: 0 }}>
        <h3>今日求购 BUY · Daily offers</h3>
        <div class="scroll" style={{ padding: '0 8px' }}>
          <table class="list"><tbody>
            {offers.map((d) => {
              const price = buyPrice(d.value, marketMod(d.id));
              return (
                <tr key={d.id}>
                  <td><b style={{ color: TIER_COLORS[d.tier] }}>{vocabTitle(d)}</b><div class="dim small">{d.cn}</div></td>
                  <td class="gold mono">{fmtCoins(price)}</td>
                  <td><div class="row"><button class="btn tiny" onClick={() => setView(d)}>查看</button>
                    <button class="btn tiny" disabled={p.coins < price} onClick={() => { const it = makeInst(d.id); if (!autoPlace(p.stash, it)) return toast('Stash full', '仓库已满'); p.coins -= price; audio.ui('coin'); saveProfile(p); notify(); }}>购买</button></div></td>
                </tr>
              );
            })}
          </tbody></table>
        </div>
      </div>
      {view ? <div class="modal-back" onClick={() => setView(null)}><div onClick={(e) => e.stopPropagation()}><ItemCard it={makeInst(view.id)} /></div></div> : null}
    </>
  );
}

// ---------------------------------------------------------------- shop
function Shop() {
  const p = store.profile!;
  const cats: [string, string[]][] = [
    ['武器 Weapons', ['weapon']], ['弹药 Ammo', ['ammo']], ['护甲 Armor', ['armor', 'helmet']], ['携行 Rigs & Packs', ['rig', 'backpack']], ['医疗 Medical', ['med']], ['配件·词缀 Affixes', ['attachment']],
  ];
  const [cat, setCat] = useState(0);
  const items = [...GEAR.values()].filter((d) => d.shop && cats[cat][1].includes(d.kind));
  const buy = (d: ItemDef) => {
    const price = d.kind === 'ammo' ? d.shop! * 60 : d.shop!;
    if (p.coins < price) return toast('Not enough EngCoin', '英币不足');
    const it = makeInst(d.id, d.kind === 'ammo' ? { count: 60 } : d.kind === 'weapon' ? { loaded: 0 } : {});
    if (!autoPlace(p.stash, it)) return toast('Stash full', '仓库已满');
    p.coins -= price;
    audio.ui('coin');
    toast(`Purchased ${d.name}`, d.word ? `${d.word}：${d.cn}` : d.cn, d.tier);
    saveProfile(p); notify();
  };
  const vl = p.vaultLevel;
  return (
    <div class="col grow" style={{ minWidth: 0 }}>
      <div class="row">
        {cats.map(([n], i) => <button key={n} class={`btn ${cat === i ? 'primary' : ''}`} onClick={() => setCat(i)}>{n}</button>)}
        <span class="grow" />
        <div class="panel row" style={{ padding: '8px 14px' }}>
          <span>记忆保险箱 Memory Vault {VAULT_SIZES[vl].join('×')}</span>
          {vl < 2 ? <button class="btn tiny primary" disabled={p.coins < VAULT_UPGRADE_COST[vl + 1]} onClick={() => {
            p.coins -= VAULT_UPGRADE_COST[vl + 1]; p.vaultLevel++; const [w, h] = VAULT_SIZES[p.vaultLevel]; p.vault.w = w; p.vault.h = h; audio.ui('level'); saveProfile(p); notify();
          }}>升级到 {VAULT_SIZES[vl + 1].join('×')} · {fmtCoins(VAULT_UPGRADE_COST[vl + 1])}</button> : <span class="accent small">MAX</span>}
        </div>
      </div>
      <div class="scroll"><div class="shopgrid">
        {items.map((d) => (
          <div class="shopitem" key={d.id} style={tierStyle(d.tier)}>
            <div class="row"><div class="nm">{d.name}</div><span class="grow" /><TierChip t={d.tier} /></div>
            {d.word ? <div style={{ margin: '6px 0' }}><b class="accent">{d.word}</b> <button class="speak" style={{ width: 24, height: 24, fontSize: 11 }} onClick={() => speak(d.word!, 0.9, true)}>🔊</button> <span class="dim">{d.cn}</span></div> : null}
            {d.gear?.weapon ? <div class="small dim">{d.gear.weapon.caliber} · DMG {d.gear.weapon.damage} · {d.gear.weapon.rpm} RPM · MAG {d.gear.weapon.mag}</div> : null}
            {d.gear?.armor ? <div class="small dim">Level {d.gear.armor.level} · DUR {d.gear.armor.dur}</div> : null}
            {d.gear?.grid ? <div class="small dim">容量 {d.gear.grid.w}×{d.gear.grid.h}</div> : null}
            {d.gear?.attachment ? <div class="small dim">{d.gear.attachment.examples.map(([w, c]) => `${w} ${c}`).join(' · ')}</div> : null}
            {d.gear?.med ? <div class="small dim">+{d.gear.med.heal} HP · {d.gear.med.time}s</div> : null}
            <div class="row" style={{ marginTop: 8 }}><span class="gold mono">{fmtCoins(d.kind === 'ammo' ? d.shop! * 60 : d.shop!)}{d.kind === 'ammo' ? ' / 60' : ''}</span><span class="grow" /><button class="btn tiny primary" disabled={p.coins < (d.kind === 'ammo' ? d.shop! * 60 : d.shop!)} onClick={() => buy(d)}>购买 Buy</button></div>
          </div>
        ))}
      </div></div>
    </div>
  );
}

// ---------------------------------------------------------------- dictionary & review
function Dictionary() {
  const p = store.profile!;
  const [session, setSession] = useState<ReturnType<typeof makeQuestion>[] | null>(null);
  const [filter, setFilter] = useState<'all' | 'mistakes' | 'due'>('all');
  const now = Date.now();
  const entries = Object.entries(p.srs).filter(([id]) => { try { getDef(id); return true; } catch { return false; } });
  const list = entries.filter(([, c]) => filter === 'all' || (filter === 'mistakes' ? inMistakeBook(c) : isDue(c, now))).sort((a, b) => (b[1].lost ?? 0) + b[1].lapses - (a[1].lost ?? 0) - a[1].lapses).slice(0, 300);
  const byTier = [0, 1, 2, 3, 4, 5].map((t) => Object.keys(p.collected).filter((id) => { try { return getDef(id).tier === t; } catch { return false; } }).length);
  const due = entries.filter(([, c]) => isDue(c, now)).length;
  const mistakes = entries.filter(([, c]) => inMistakeBook(c)).length;
  const start = (ids: string[]) => {
    const qs = ids.slice(0, 10).map((id) => { const d = getDef(id); return d.kind === 'word' || d.kind === 'form' ? makeQuestion(d) : null; }).filter(Boolean) as ReturnType<typeof makeQuestion>[];
    if (!qs.length) return toast('Nothing to review yet', '暂无可复习内容');
    setSession(qs);
  };
  if (session) return <div class="grow" style={{ display: 'flex' }}><QuizRunner title="复习 REVIEW" questions={session} onDone={(c) => { toast(`Review done: ${c}/${session.length}`, '复习完成'); saveProfile(p); setSession(null); }} /></div>;
  return (
    <>
      <div class="col" style={{ width: 360 }}>
        <div class="panel"><h3>收集图鉴 Collection</h3>
          <div style={{ padding: 12 }}>{byTier.map((n, t) => <div class="row small" key={t} style={{ marginBottom: 6 }}><span class="tierchip" style={{ background: TIER_COLORS[t], width: 90 }}>{TIER_NAMES[t]} {TIER_CN[t]}</span><span class="grow" /><b>{n}</b><span class="dim">/ {pools.word[t].length + pools.form[t].length + pools.sentence[t].length + pools.pattern[t].length}</span></div>)}</div>
        </div>
        <div class="panel col" style={{ padding: 14 }}>
          <button class="btn primary" onClick={() => start(entries.filter(([, c]) => isDue(c, now)).map(([id]) => id))}>今日复习 Due reviews ({due})</button>
          <button class="btn" onClick={() => start(entries.filter(([, c]) => inMistakeBook(c)).map(([id]) => id).sort(() => Math.random() - 0.5))}>错词本练习 Mistake book ({mistakes})</button>
          <div class="small dim">撤离失败时丢失的单词、拼写错误的单词都会进入错词本。间隔重复（SM-2）安排复习时间。</div>
        </div>
      </div>
      <div class="panel col grow" style={{ minWidth: 0 }}>
        <h3>学习记录 Study log <span class="row">{(['all', 'due', 'mistakes'] as const).map((f) => <button key={f} class={`btn tiny ${filter === f ? 'primary' : ''}`} onClick={() => setFilter(f)}>{f === 'all' ? '全部' : f === 'due' ? '待复习' : '错词本'}</button>)}</span></h3>
        <div class="scroll" style={{ flex: 1, padding: '0 8px' }}>
          <table class="list"><thead><tr><th>WORD</th><th>释义</th><th>状态</th><th>✓/✗/丢失</th></tr></thead><tbody>
            {list.map(([id, c]) => { const d = getDef(id); return (
              <tr key={id} onClick={() => speak(d.kind === 'pattern' ? d.example![0] : d.name, 0.9, true)} style={{ cursor: 'pointer' }}>
                <td><b style={{ color: TIER_COLORS[d.tier] }}>{vocabTitle(d).slice(0, 60)}</b>{d.phonetic ? <span class="dim small"> /{d.phonetic}/</span> : null}</td>
                <td class="small dim">{d.cn}</td>
                <td class="small">{isMastered(c) ? <span class="accent">已掌握</span> : isDue(c, now) ? <span class="gold">待复习</span> : '学习中'}</td>
                <td class="small mono">{c.reps}/{c.lapses}/{c.lost ?? 0}</td>
              </tr>); })}
          </tbody></table>
          {!list.length ? <div class="dim" style={{ padding: 20 }}>还没有学习记录。拼写、测验和撤离都会记录到这里。</div> : null}
        </div>
      </div>
    </>
  );
}

// ---------------------------------------------------------------- settings
function SettingsTab({ game }: { game: Game }) {
  const p = store.profile!;
  const s = p.settings;
  const set: SetFn = (k, v) => { s[k] = v; applySetting(game, k, v); saveProfile(p); notify(); };
  const st = p.stats;
  const profile = (
    <>
      <SettingsCard title="存档" en="Save data">
        <SettingsRow zh="战绩" en="Record" wide>
          <span class="mono set-stats">行动 {st.raids} · 撤离 {st.extracts} · 阵亡 {st.deaths} · 击倒 {st.kills} · 累计 {fmtCoins(st.earned)} 英币</span>
        </SettingsRow>
        <SettingsRow zh="重置存档" en="Reset profile" desc="删除仓库、词库进度与战绩，从头开始。无法撤销。">
          <button class="btn danger" onClick={() => { if (confirm('确定要删除存档并重新开始吗？This cannot be undone.')) { store.profile = newProfile(); saveProfile(store.profile); notify(); } }}>重置 Reset</button>
        </SettingsRow>
      </SettingsCard>
      <SettingsCard title="资源与许可" en="Credits">
        <p class="set-note">贴图与环境：Poly Haven (CC0) · 词典：ECDICT (MIT) · 例句：Tatoeba (CC-BY 2.0 FR)</p>
      </SettingsCard>
    </>
  );
  return (
    <div class="panel set-panel">
      <SettingsForm s={s} set={set} game={game} profile={profile} />
    </div>
  );
}
