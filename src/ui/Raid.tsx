import { useState } from 'preact/hooks';
import { store, notify, RAID_MODE_NAME } from '../game/store';
import { TIER_COLORS } from '../data/types';
import { fmtCoins } from '../items/items';
import { RaidInventory } from './Inventory';
import { KeyHints } from './common';
import { QuizRunner } from './Quiz';
import { makeQuiz } from '../learning/quiz';
import { saveProfile, loadoutValue } from '../game/profile';
import { SettingsForm, applySetting, type SetFn } from './Settings';
import { audio } from '../core/audio';
import type { Game } from '../game/game';
import { splitKeys } from '../game/tutorial';

// ---------------------------------------------------------------- briefing quiz → deploy
export function Briefing({ game }: { game: Game }) {
  const [qs] = useState(() => makeQuiz(store.profile!, 8));
  const [score, setScore] = useState<number | null>(null);
  const deploy = () => {
    store.screen = 'deploying';
    notify();
    setTimeout(() => {
      game.startRaid(store.profile!, store.raidMode);
      store.screen = 'raid';
      notify();
      game.input.lock();
    }, 60);
  };
  if (score === null) {
    return (
      <div class="full" style={{ display: 'flex', background: 'rgba(4,7,10,0.8)' }}>
        <div class="col" style={{ margin: 'auto', alignItems: 'center' }}>
          <div class="dim" style={{ letterSpacing: '0.3em' }}>MISSION BRIEFING · 任务简报测验</div>
          <div class="small dim">答对越多，进图奖励越好：≥4 免费 L3 弹药 · ≥6 护甲修满 · ≥7 搜索加速 · 8/8 额外战备值</div>
          <QuizRunner title="BRIEFING" questions={qs} onDone={(c) => {
            setScore(c);
            store.briefingBonus = { ammo: c >= 4, armor: c >= 6, search: c >= 7 ? 0.75 : 1, value: c >= 8 ? 30000 : 0 };
            saveProfile(store.profile!);
            audio.ui(c >= 6 ? 'level' : 'ok');
          }} />
          <button class="btn" onClick={() => { store.screen = 'lobby'; notify(); }}>返回 Back</button>
        </div>
      </div>
    );
  }
  const b = store.briefingBonus;
  return (
    <div class="full" style={{ display: 'flex', background: 'rgba(4,7,10,0.8)' }}>
      <div class="panel col" style={{ margin: 'auto', padding: 30, width: 560, alignItems: 'center' }}>
        <div style={{ fontSize: 48, fontWeight: 800 }}>{score} / {qs.length}</div>
        <div class="col small" style={{ alignSelf: 'stretch' }}>
          <div class={b.ammo ? 'accent' : 'dim'}>{b.ammo ? '✔' : '✗'} Free ammo · 60 发 L3 弹药</div>
          <div class={b.armor ? 'accent' : 'dim'}>{b.armor ? '✔' : '✗'} Armor repaired · 护甲与头盔修满</div>
          <div class={b.search < 1 ? 'accent' : 'dim'}>{b.search < 1 ? '✔' : '✗'} Fast search · 搜索速度 +25%</div>
          <div class={b.value ? 'accent' : 'dim'}>{b.value ? '✔' : '✗'} Loadout value bonus · 战备值 +{fmtCoins(30000)}</div>
          <div class="dim">战备值 {fmtCoins(loadoutValue(store.profile!) + b.value)} · 模式 {RAID_MODE_NAME[store.raidMode]}</div>
        </div>
        <button class="btn primary big" onClick={deploy}>出发 DEPLOY</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- HUD
const fmtTime = (s: number) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

function Compass({ yaw }: { yaw: number }) {
  // yaw 0 faces -Z (north). Heading in degrees clockwise.
  const heading = ((-yaw * 180) / Math.PI + 360) % 360;
  const pxPerDeg = 4;
  const ticks = [];
  for (let d = -180; d <= 540; d += 15) {
    const deg = ((d % 360) + 360) % 360;
    const label = deg === 0 ? 'N' : deg === 90 ? 'E' : deg === 180 ? 'S' : deg === 270 ? 'W' : deg % 45 === 0 ? String(deg) : '';
    const cls = ['N', 'E', 'S', 'W'].includes(label) ? 'major' : label ? 'mid' : 'minor';
    ticks.push(<div key={d} class={`tick ${cls}`} style={{ left: d * pxPerDeg }}><i />{label ? <span>{label}</span> : null}</div>);
  }
  return (
    <>
      <div class="compass"><div class="strip" style={{ left: 230 - heading * pxPerDeg }}>{ticks}</div></div>
      <div class="compass-needle" />
      <div class="compass-deg mono">{String(Math.round(heading) % 360).padStart(3, '0')}</div>
    </>
  );
}

/** 4x scope picture: duplex reticle with holdover ticks, illuminated centre and a soft lens edge. */
function ScopeReticle() {
  const ticks = [10, 20, 30, 40];
  return (
    <div class="scope">
      <svg viewBox="-100 -100 200 200">
        <path d="M-100 0H100M0 -100V100" stroke="#050505" stroke-width="0.32" fill="none" />
        <path d="M-100 0H-34M34 0H100M0 34V100M0 -100V-34" stroke="#050505" stroke-width="2.4" fill="none" />
        {ticks.map((t) => <path key={'h' + t} d={`M${t} -1.6V1.6M${-t} -1.6V1.6`} stroke="#050505" stroke-width="0.32" />)}
        {ticks.slice(0, 3).map((t) => <path key={'v' + t} d={`M-${t === 30 ? 3 : 1.8} ${t}H${t === 30 ? 3 : 1.8}`} stroke="#050505" stroke-width="0.32" />)}
        <circle r="0.85" fill="#ff2a1e" />
      </svg>
    </div>
  );
}

const HUD_KEYS: [string, string][] = [['Tab', '背包'], ['M', '地图'], ['E', '交互'], ['H', '治疗'], ['F', '检视'], ['Esc', '暂停']];

export function Hud({ game }: { game: Game }) {
  const h = store.hud;
  const now = performance.now();
  const s = store.profile!.settings;
  if (!h) return null;
  return (
    <div class="hud">
      {h.scoped ? <ScopeReticle /> : null}
      {now - h.hurtAt < 350 ? <div class="hurt" /> : null}
      {!h.ads ? <div class="crosshair"><i /><i /><i /><i /></div> : null}
      {now - h.hitAt < 160 ? <div class={`hitmarker ${now - h.killAt < 300 ? 'kill' : now - h.headAt < 160 ? 'head' : ''}`} /> : null}
      <Compass yaw={h.yaw} />
      {store.tutorial ? <div class="timer"><span class="t-lbl">TRAINING</span>BOOT CAMP · 新兵训练</div>
        : <div class={`timer ${h.timeLeft < 300 ? 'danger' : ''}`}><span class="t-lbl">撤离倒计时 · TIME LEFT</span><span class="mono">{fmtTime(h.timeLeft)}</span></div>}
      {store.tutorial ? <TutorialPanel /> : null}
      <div class="keys"><KeyHints items={HUD_KEYS} /><span class="haul"><small>本局收获 HAUL</small><b class="mono">{fmtCoins(h.carriedValue)}</b></span></div>
      {store.contracts.length ? (
        <div class="contracts">
          <div class="c-head">合约 CONTRACTS<span class="mono">{store.contracts.filter((c) => c.done).length}/{store.contracts.length}</span></div>
          {store.contracts.map((c) => (
            <div key={c.id} class={`c ${c.done ? 'done' : ''}`}>
              <i class="chk" />
              <div class="c-txt">{c.en}{s.intelChinese ? <div class="small dim">{c.zh}</div> : null}</div>
              <span class="c-rw mono">{fmtCoins(c.reward)}</span>
            </div>
          ))}
        </div>
      ) : null}
      {h.interact ? (
        <div class={`prompt-e ${h.interact.tone ?? ''}`}>
          <span class="kbd big">{h.interact.key}</span>
          <div>
            <div class="pe-verb">{h.interact.verb}</div>
            <div class="pe-name">{h.interact.name}</div>
            {h.interact.note ? <div class="pe-note">{h.interact.note}</div> : null}
          </div>
        </div>
      ) : null}
      {h.healing > 0 ? <div class="healring" style={{ background: `conic-gradient(var(--accent) ${h.healing * 360}deg, rgba(255,255,255,0.1) 0)`, mask: 'radial-gradient(circle, transparent 23px, #000 24px)' }} /> : null}
      {h.extract ? <div class="extract"><div style={{ fontSize: 20, fontWeight: 700 }}>EXTRACTING · 撤离中 — {h.extract.name}</div><div class="bar"><div style={{ width: `${h.extract.progress * 100}%`, background: 'var(--accent)' }} /></div></div> : null}
      <Vitals h={h} />
      <div class="ammo">
        <div class="a-name">{h.weapon}</div>
        {h.melee ? (
          <><div><span class="n mono">∞</span></div><KeyHints class="melee-keys" items={[['左键', '轻击连招'], ['右键', h.meleeHeavy], ['F', '检视']]} /><div class="small dim">偷袭未察觉的敌人可无声击杀</div></>
        ) : (
          <>
            <div class={`a-count ${h.mag && h.loaded <= h.mag * 0.25 && !h.reloading ? 'low' : ''}`}><span class="n mono">{h.reloading ? '··' : h.loaded}</span><span class="r mono">/ {h.reserve}</span></div>
            {h.mag ? <div class="a-mag"><i style={{ width: `${(h.reloading ? 0 : h.loaded / h.mag) * 100}%` }} /></div> : null}
            <div class="a-type">{h.reloading ? <b class="accent">换弹中 RELOADING</b> : h.ammoName}</div>
          </>
        )}
      </div>
      <div class="toasts" style={store.invOpen ? { top: 'auto', bottom: 24, left: 'auto', right: 24 } : undefined}>{store.toasts.filter((t) => now - t.t < 5000).map((t) => (
        <div key={t.id} class="toast" style={t.tier !== undefined ? { '--tierc': TIER_COLORS[t.tier] } as never : undefined}><div>{t.text}</div>{t.sub ? <div class="s">{t.sub}</div> : null}</div>
      ))}</div>
      <div class="radio">{store.radio.filter((r) => now - r.t < 9000).map((r) => (
        <div key={r.id} class="m"><div class="who">COMMAND · 指挥部</div>{r.en}{s.intelChinese ? <div class="zh">{r.zh}</div> : null}</div>
      ))}</div>
      {store.invOpen ? <RaidInventory game={game} /> : null}
      {store.mapOpen ? <MapView game={game} /> : null}
      {store.paused ? <Pause game={game} /> : null}
    </div>
  );
}

/** Health as ten segments with the number beside it, stamina under it, and armour and helmet durability chips. */
function Vitals({ h }: { h: NonNullable<typeof store.hud> }) {
  const f = Math.max(0, h.hp / h.maxHp);
  const low = h.hp < 35;
  const chip = (label: string, lv: number, dur: number, max: number) => {
    const k = max ? dur / max : 0;
    return (
      <div class={`gchip ${k < 0.3 ? 'worn' : ''}`}>
        <b>{lv ? `Lv${lv}` : '—'}</b><span>{label}</span>
        <i><em style={{ width: `${k * 100}%` }} /></i>
        <span class="mono">{max ? `${Math.round(dur)}/${max}` : '无 None'}</span>
      </div>
    );
  };
  return (
    <div class="vitals">
      <div class="v-hp">
        <div class={`v-num mono ${low ? 'low' : ''}`}>{Math.ceil(h.hp)}<small>HP</small></div>
        <div class="v-bars">
          <div class={`v-seg ${low ? 'low' : ''}`}>{Array.from({ length: 10 }, (_, i) => <i key={i}><em style={{ width: `${Math.min(1, Math.max(0, f * 10 - i)) * 100}%` }} /></i>)}</div>
          <div class="v-stam"><em style={{ width: `${h.stamina * 100}%` }} /></div>
        </div>
      </div>
      <div class="v-gear">
        {chip('护甲', h.armorLv, h.armorDur, h.armorMax)}
        {chip('头盔', h.helmetLv, h.helmetDur, h.helmetMax)}
        {h.crouched ? <span class="stance">蹲伏 CROUCHED</span> : null}
      </div>
    </div>
  );
}

/** The Boot Camp drill list: current step with key caps, its progress, and how far along the course you are. */
function TutorialPanel() {
  const t = store.tutorial!;
  return (
    <div class="tut">
      <div class="tut-head"><span>新手训练 · BOOT CAMP</span><span class="grow" /><b class="mono">{Math.min(t.step + 1, t.total)}/{t.total}</b></div>
      <div class="tut-title" key={t.step}>{t.zh}<span>{t.en}</span></div>
      <div class="tut-text">{splitKeys(t.text).map((p, i) => (p.key ? <span key={i} class="kbd">{p.key}</span> : <span key={i}>{p.text}</span>))}</div>
      {t.progress ? <div class="tut-progress">{t.progress}</div> : null}
      <div class="tut-dots">{t.steps.map((s, i) => <i key={i} title={s.zh} class={s.done ? 'done' : i === t.step ? 'cur' : ''} />)}</div>
      <div class="tut-foot">卡住了？按 <span class="kbd">Esc</span> 可以退出训练</div>
    </div>
  );
}

function MapView({ game }: { game: Game }) {
  const h = store.hud!;
  const v = game.mapView;
  const toPct = (x: number, z: number) => ({ left: `${((x - v.cx + v.half) / (2 * v.half)) * 100}%`, top: `${((z - v.cz + v.half) / (2 * v.half)) * 100}%` });
  const zones = game.map.zones;
  return (
    <div class="overlay" onClick={() => { store.mapOpen = false; notify(); game.input.lock(); }}>
      <div class="row"><b style={{ letterSpacing: '0.15em' }}>MAP · 地图 — {v.name} {v.cn}</b><span class="grow" /><span class="dim small">M 关闭</span></div>
      <div class="mapview" style={{ backgroundImage: `url(${game.mapImage})` }}>
        {zones.map((z) => <div key={z.id} class="pin zone" style={toPct(z.center.x, z.center.z)}>{z.name}</div>)}
        {game.map.extractions.map((e) => (
          <div key={e.id} class="pin" style={{ ...toPct(e.pos.x, e.pos.z), color: e.conditional ? (game.towerUnlocked ? 'var(--accent)' : 'var(--gold)') : 'var(--accent)' }}>
            ⬢ EXFIL: {e.name}{e.conditional && !game.towerUnlocked ? '（需激活终端）' : ''}</div>
        ))}
        <div class="pin" style={toPct(h.pos[0], h.pos[1])}><div class="me" style={{ transform: `rotate(${(-h.yaw * 180) / Math.PI}deg)` }} /></div>
      </div>
    </div>
  );
}

function Pause({ game }: { game: Game }) {
  const p = store.profile!;
  const set: SetFn = (k, v) => { p.settings[k] = v; applySetting(game, k, v); notify(); };
  return (
    <div class="overlay" style={{ alignItems: 'center', justifyContent: 'center' }}>
      <div class="panel pause-panel">
        <div class="pause-head"><b>PAUSED · 暂停</b><span class="small dim">单机模式下，暂停时 AI 也会停止。</span></div>
        <SettingsForm s={p.settings} set={set} game={game} />
        <div class="row pause-foot">
          <button class="btn primary" onClick={() => { store.paused = false; notify(); game.input.lock(); }}>继续 Resume</button>
          <span class="grow" />
          {store.tutorial
            ? <button class="btn danger" onClick={() => { store.paused = false; game.endRaid(false, 'Left the training'); }}>退出训练 Leave training</button>
            : <button class="btn danger" onClick={() => { if (confirm('放弃本局？未放入记忆保险箱的物资将全部丢失。Abandon raid?')) { store.paused = false; game.endRaid(false, 'Abandoned the raid · 放弃行动'); } }}>放弃行动 Abandon</button>}
        </div>
      </div>
    </div>
  );
}
