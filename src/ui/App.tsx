import { useEffect } from 'preact/hooks';
import { store, notify, useStore } from '../game/store';
import { Lobby } from './Lobby';
import { Briefing, Hud } from './Raid';
import { Result } from './Result';
import { SpellModal, DragGhost, closeCard, cardOpen, useTicker } from './common';
import { TIER_COLORS } from '../data/types';
import { loadProfile, newProfile, saveProfile } from '../game/profile';
import { setTtsEnabled } from '../learning/tts';
import { audio } from '../core/audio';
import type { Game } from '../game/game';

export function App({ game }: { game: Game }) {
  const s = useStore();
  useEffect(() => {
    // Esc that closes a panel must not grab the mouse during that same key press: the browser handles Esc too
    // (it is the key that ends pointer lock), so a lock taken on key-down was dropped at once and read as "pause".
    // The panel closes on key-down; the mouse is locked again on key-up.
    let relockOnEscUp = false, escClosedAt = -1e9;
    const closedByEsc = () => { relockOnEscUp = true; escClosedAt = performance.now(); game.input.clearPressed(); notify(); };
    const playing = () => s.screen === 'raid' && !s.invOpen && !s.mapOpen && !s.paused && !s.spell && game.running;
    const onKey = (e: KeyboardEvent) => {
      if (s.screen !== 'raid' || s.spell) return;
      if (e.code === 'Tab' && s.invOpen) { e.preventDefault(); closeCard(); game.closeInventory(); }
      else if (e.code === 'Escape') {
        if (e.repeat) return;
        if (s.invOpen && cardOpen()) closeCard(); // a word card over the inventory closes first
        else if (s.invOpen) { closeCard(); game.closeInventory(false); closedByEsc(); }
        else if (s.mapOpen) { s.mapOpen = false; closedByEsc(); }
        else if (s.paused) { s.paused = false; closedByEsc(); }
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code !== 'Escape' || !relockOnEscUp) return;
      relockOnEscUp = false;
      if (playing()) game.input.lock();
    };
    const onLock = () => {
      // losing pointer lock during play (Esc) pauses the game, unless it is the Esc that just closed a panel
      if (performance.now() - escClosedAt < 500) return;
      if (s.screen === 'raid' && !game.input.locked && !s.invOpen && !s.mapOpen && !s.spell && game.running) { s.paused = true; notify(); }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('keyup', onKeyUp);
    document.addEventListener('pointerlockchange', onLock);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('keyup', onKeyUp); document.removeEventListener('pointerlockchange', onLock); };
  }, []);

  return (
    <>
      {s.screen === 'loading' && <Loading />}
      {s.screen === 'title' && <Title />}
      {s.screen === 'lobby' && <Lobby game={game} />}
      {s.screen === 'briefing' && <Briefing game={game} />}
      {s.screen === 'deploying' && <div class="full title-screen"><div class="logo-sub">DEPLOYING · 正在部署</div></div>}
      {s.screen === 'raid' && <Hud game={game} />}
      {s.screen === 'raid' && !game.input.locked && !s.invOpen && !s.mapOpen && !s.paused && !s.spell ? (
        <div class="full" style={{ display: 'flex', background: 'rgba(0,0,0,0.3)' }} onClick={() => game.input.lock()}>
          <div class="panel" style={{ margin: 'auto', padding: '18px 28px' }}>点击继续 Click to resume</div>
        </div>
      ) : null}
      {s.screen === 'result' && <Result />}
      {s.screen !== 'raid' && <LobbyToasts />}
      <SpellModal />
      <DragGhost />
    </>
  );
}

function LobbyToasts() {
  useTicker(500);
  const now = performance.now();
  const list = store.toasts.filter((t) => now - t.t < 3500);
  return (
    <div class="toasts" style={{ top: 'auto', bottom: 24, left: 'auto', right: 24 }}>
      {list.map((t) => <div key={t.id} class="toast" style={t.tier !== undefined ? ({ '--tierc': TIER_COLORS[t.tier] } as never) : undefined}><div>{t.text}</div>{t.sub ? <div class="s">{t.sub}</div> : null}</div>)}
    </div>
  );
}

function Loading() {
  const s = store.loading;
  return (
    <div class="full title-screen" style={{ background: '#05080b' }}>
      <div class="logo">LEXICON <span>OPS</span></div>
      <div class="logo-sub">词 锋 行 动</div>
      <div class="loadbar"><div style={{ width: `${s.p * 100}%` }} /></div>
      <div class="dim small" style={{ marginTop: 10 }}>{s.label}</div>
    </div>
  );
}

function Title() {
  const start = async () => {
    audio.ensure();
    let p = store.profile ?? (await loadProfile());
    if (!p) { p = newProfile(); await saveProfile(p); }
    store.profile = p;
    audio.setVolume(p.settings.volume);
    setTtsEnabled(p.settings.tts);
    store.screen = 'lobby';
    notify();
  };
  return (
    <div class="full title-screen">
      <div class="logo">LEXICON <span>OPS</span></div>
      <div class="logo-sub">词 锋 行 动</div>
      <div class="title-rule" />
      <div class="tagline">SEARCH · FIGHT · EXTRACT · LEARN — 搜 · 打 · 撤 · 学</div>
      <button class="btn primary big" onClick={start}>进入基地 ENTER BASE</button>
      <div class="dim small" style={{ marginTop: 30 }}>单机 PvE · 物资即单词 · 拼写开锁 · 撤离复习</div>
    </div>
  );
}
