import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { Settings } from '../game/profile';
import type { Game } from '../game/game';
import { DEFAULT_PIPELINE, UPSCALE_SCALE, type Quality, type Upscale, type AAMode } from '../render/renderer';
import type { SSRMode } from '../render/ssr';
import { setTtsEnabled } from '../learning/tts';
import { audio } from '../core/audio';

export type SetFn = <K extends keyof Settings>(k: K, v: Settings[K]) => void;

/** Applies one changed setting to the running game (the caller stores and saves it). */
export function applySetting(game: Game, k: keyof Settings, v: unknown) {
  if (k === 'quality') game.r.setQuality(v as Quality);
  if (k === 'upscale' || k === 'aa' || k === 'sharpen' || k === 'ssr') game.applyPipeline();
  if (k === 'volume') audio.setVolume(v as number);
  if (k === 'tts') setTtsEnabled(v as boolean);
}

type Cat = 'graphics' | 'controls' | 'audio' | 'learning' | 'profile';
const CATS: [Cat, string, string][] = [
  ['graphics', '画面', 'Graphics'], ['controls', '操作', 'Controls'], ['audio', '声音', 'Audio'], ['learning', '学习', 'Learning'], ['profile', '存档', 'Profile'],
];

// ---------------------------------------------------------------- controls

function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: [T, string, string?][]; onChange: (v: T) => void }) {
  return (
    <div class="seg" role="radiogroup">
      {options.map(([v, label, sub]) => (
        <button key={String(v)} type="button" role="radio" aria-checked={v === value} class={v === value ? 'on' : ''} onClick={() => { if (v !== value) { audio.click(); onChange(v); } }}>
          {label}{sub ? <small>{sub}</small> : null}
        </button>
      ))}
    </div>
  );
}

function Slider({ value, min, max, step, format, onInput }: { value: number; min: number; max: number; step: number; format: (v: number) => string; onInput: (v: number) => void }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <div class="sld">
      <input type="range" min={min} max={max} step={step} value={value} style={{ '--p': `${pct}%` }} onInput={(e) => onInput(Number((e.target as HTMLInputElement).value))} />
      <span class="sld-val mono">{format(value)}</span>
    </div>
  );
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} class={`tgl ${checked ? 'on' : ''}`} onClick={() => { audio.click(); onChange(!checked); }}>
      <i />
    </button>
  );
}

function Row({ zh, en, desc, children, wide }: { zh: string; en: string; desc?: ComponentChildren; children: ComponentChildren; wide?: boolean }) {
  return (
    <div class={`set-row ${wide ? 'wide' : ''}`}>
      <div class="set-label"><b>{zh}</b><span>{en}</span>{desc ? <p>{desc}</p> : null}</div>
      <div class="set-ctl">{children}</div>
    </div>
  );
}

function Card({ title, en, children, badge }: { title: string; en: string; children: ComponentChildren; badge?: ComponentChildren }) {
  return (
    <section class="set-card">
      <h4>{title}<span>{en}</span>{badge ? <em>{badge}</em> : null}</h4>
      {children}
    </section>
  );
}

// ---------------------------------------------------------------- pages

function GraphicsPage({ s, set, game }: { s: Settings; set: SetFn; game?: Game }) {
  const upscale = s.upscale ?? DEFAULT_PIPELINE.upscale, aa = s.aa ?? DEFAULT_PIPELINE.aa;
  const sharpen = s.sharpen ?? DEFAULT_PIPELINE.sharpen, ssr = s.ssr ?? DEFAULT_PIPELINE.ssr;
  const res = game?.r.resolution;
  const temporal = aa === 'taa';
  return (
    <>
      <Card title="画质预设" en="Quality preset">
        <Row zh="整体画质" en="Overall quality" desc="阴影分辨率与距离、环境光遮蔽、植被密度、渲染倍率。" wide>
          <Segmented<Quality> value={s.quality} onChange={(v) => set('quality', v)}
            options={[['low', '低', 'Low'], ['medium', '中', 'Medium'], ['high', '高', 'High'], ['ultra', '极致', 'Ultra']]} />
        </Row>
      </Card>

      <Card title="超分辨率与抗锯齿" en="Upscaling & anti-aliasing"
        badge={res ? <span class="mono">{res.internal.x}×{res.internal.y} → {res.output.x}×{res.output.y}</span> : null}>
        <Row zh="渲染分辨率" en="Render scale" wide
          desc={temporal ? '时域超分 TAAU：每帧以不同的亚像素偏移渲染，在屏幕分辨率上逐帧累积，重建出接近原生的细节（与 DLSS 2 / FSR 2 同类的做法）。' : '关闭 TAA 时只做双三次放大，低于 100% 会明显变糊。'}>
          <Segmented<Upscale> value={upscale} onChange={(v) => set('upscale', v)}
            options={([['native', '原生'], ['ultra', '超级画质'], ['quality', '画质'], ['balanced', '均衡'], ['performance', '性能']] as [Upscale, string][])
              .map(([v, l]) => [v, l, `${Math.round(UPSCALE_SCALE[v] * 100)}%`])} />
        </Row>
        <Row zh="抗锯齿" en="Anti-aliasing" wide>
          <Segmented<AAMode> value={aa} onChange={(v) => set('aa', v)}
            options={[['taa', 'TAAU', '时域 · 推荐'], ['smaa', 'SMAA'], ['fxaa', 'FXAA', '最省'], ['off', '关闭', 'Off']]} />
        </Row>
        <Row zh="锐化" en="Sharpening (RCAS)" desc="对比度自适应锐化，抵消时域累积带来的柔化。">
          <Slider value={sharpen} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onInput={(v) => set('sharpen', v)} />
        </Row>
      </Card>

      <Card title="光线追踪" en="Ray tracing">
        <Row zh="光线追踪反射" en="Ray-traced reflections (screen space)" wide
          desc={<>水面、金属、车漆等光滑表面沿真实反射方向逐像素追踪光线，映出码头、船体和建筑；光线离开屏幕时回退到天空反射。{!temporal && ssr !== 'off' ? <b class="warn"> 未开启 TAAU 时只做镜面反射（无粗糙度模糊）。</b> : null}</>}>
          <Segmented<SSRMode> value={ssr} onChange={(v) => set('ssr', v)}
            options={[['off', '关闭', 'Off'], ['low', '标准', 'Low'], ['high', '高', 'High']]} />
        </Row>
      </Card>

      <Card title="性能" en="Performance">
        <Row zh="帧率上限" en="Frame cap" desc="菜单界面自动降为 30 帧、半分辨率。" wide>
          <Segmented<number> value={s.fpsCap ?? 0} onChange={(v) => set('fpsCap', v)}
            options={[[0, '不限', 'Unlimited'], [144, '144'], [120, '120'], [60, '60'], [30, '30']]} />
        </Row>
      </Card>

      <p class="set-note">DLSS 与硬件光线追踪需要 NVIDIA 原生驱动接口（DirectX / Vulkan），浏览器的 WebGL 无法调用。本作用同类技术替代：TAAU 时域超分 + RCAS 锐化，以及基于深度缓冲的屏幕空间光线追踪反射。</p>
    </>
  );
}

function ControlsPage({ s, set }: { s: Settings; set: SetFn }) {
  return (
    <>
      <Card title="视角" en="View">
        <Row zh="鼠标灵敏度" en="Mouse sensitivity">
          <Slider value={s.sensitivity} min={0.2} max={3} step={0.05} format={(v) => v.toFixed(2)} onInput={(v) => set('sensitivity', v)} />
        </Row>
        <Row zh="视野" en="Field of view">
          <Slider value={s.fov} min={60} max={100} step={1} format={(v) => `${v}°`} onInput={(v) => set('fov', v)} />
        </Row>
      </Card>
      <Card title="对手" en="Opponents">
        <Row zh="人机难度" en="AI difficulty" desc="影响常规与机密行动；绝密行动固定为困难。" wide>
          <Segmented value={s.aiDifficulty ?? 'normal'} onChange={(v) => set('aiDifficulty', v)}
            options={[['easy', '简单', 'Easy'], ['normal', '普通', 'Normal'], ['hard', '困难', 'Hard · 原版']]} />
        </Row>
      </Card>
    </>
  );
}

function AudioPage({ s, set }: { s: Settings; set: SetFn }) {
  return (
    <Card title="音量" en="Volume">
      <Row zh="主音量" en="Master volume">
        <Slider value={s.volume} min={0} max={1} step={0.05} format={(v) => `${Math.round(v * 100)}%`} onInput={(v) => set('volume', v)} />
      </Row>
      <Row zh="拾取时朗读单词" en="Pronounce on pickup" desc="捡到单词类物资时用系统语音读出。">
        <Toggle checked={s.tts} onChange={(v) => set('tts', v)} />
      </Row>
    </Card>
  );
}

function LearningPage({ s, set }: { s: Settings; set: SetFn }) {
  return (
    <Card title="中文辅助" en="Chinese hints">
      <Row zh="物品格显示中文" en="Chinese on item tiles" desc="仓库和背包格子里在英文下方显示释义。">
        <Toggle checked={s.showChinese} onChange={(v) => set('showChinese', v)} />
      </Row>
      <Row zh="情报显示中文字幕" en="Chinese subtitles for intel" desc="无线电情报下方显示中文翻译。">
        <Toggle checked={s.intelChinese} onChange={(v) => set('intelChinese', v)} />
      </Row>
    </Card>
  );
}

/**
 * The settings screen: a category rail and grouped cards. Used by the lobby tab and the pause menu;
 * `profile` adds the save-data page (lobby only).
 */
export function SettingsForm({ s, set, game, profile }: { s: Settings; set: SetFn; game?: Game; profile?: ComponentChildren }) {
  const [cat, setCat] = useState<Cat>('graphics');
  const cats = CATS.filter(([c]) => c !== 'profile' || profile);
  return (
    <div class="settings">
      <nav class="set-nav">
        {cats.map(([c, zh, en]) => (
          <button key={c} type="button" class={cat === c ? 'on' : ''} onClick={() => { audio.click(); setCat(c); }}>
            <b>{zh}</b><span>{en}</span>
          </button>
        ))}
      </nav>
      <div class="set-body">
        {cat === 'graphics' && <GraphicsPage s={s} set={set} game={game} />}
        {cat === 'controls' && <ControlsPage s={s} set={set} />}
        {cat === 'audio' && <AudioPage s={s} set={set} />}
        {cat === 'learning' && <LearningPage s={s} set={set} />}
        {cat === 'profile' && profile}
      </div>
    </div>
  );
}

export { Card as SettingsCard, Row as SettingsRow };
