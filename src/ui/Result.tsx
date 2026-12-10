import { useState } from 'preact/hooks';
import { store, notify } from '../game/store';
import { getDef } from '../data/lexicon';
import { TIER_COLORS } from '../data/types';
import { instValue, fmtCoins } from '../items/items';
import { QuizRunner } from './Quiz';
import { vocabTitle } from './common';
import { makeQuestion } from '../learning/quiz';
import { saveProfile } from '../game/profile';
import { speak } from '../learning/tts';

export function Result() {
  const r = store.result!;
  const [stage, setStage] = useState<'summary' | 'review' | 'done'>('summary');
  const contracts = (r as any).contracts as { en: string; zh: string; reward: number; done: boolean }[];
  const reward = (r as any).reward as number;
  const reviewable = r.newWords.map((id) => getDef(id)).filter((d) => d.kind === 'word' || d.kind === 'form');
  const training = !!(r as any).tutorial;
  const back = () => { store.result = null; store.screen = 'lobby'; saveProfile(store.profile!); notify(); };
  if (stage === 'review' && reviewable.length) {
    return (
      <div class="full" style={{ display: 'flex', background: 'rgba(4,7,10,0.86)' }}>
        <QuizRunner title="撤离复习 POST-RAID REVIEW" questions={reviewable.slice(0, 8).map((d, i) => makeQuestion(d, i % 2 ? 'spell' : 'en2zh'))} onDone={() => { setStage('done'); back(); }} />
      </div>
    );
  }
  const list = r.extracted ? r.items : r.lost;
  return (
    <div class="full" style={{ display: 'flex', background: 'rgba(4,7,10,0.86)' }}>
      <div class="panel col" style={{ margin: 'auto', width: 980, maxHeight: '90vh', padding: 26 }}>
        <div class="row">
          <div style={{ fontSize: training ? 36 : 44, fontWeight: 800, letterSpacing: '0.08em', color: r.extracted ? 'var(--accent)' : 'var(--danger)' }}>
            {training ? (r.extracted ? 'TRAINING COMPLETE · 训练完成' : 'TRAINING LEFT · 已退出训练') : r.extracted ? 'EXTRACTED · 撤离成功' : 'MISSION FAILED · 行动失败'}</div>
          <span class="grow" />
          <div class="col" style={{ alignItems: 'flex-end', gap: 2 }}>
            <div class="dim">{r.extracted ? `via ${r.extractName}` : r.cause}</div>
            <div class="dim small">用时 {Math.floor(r.duration / 60)}m{Math.floor(r.duration % 60)}s · 击倒 {r.kills}</div>
          </div>
        </div>
        <div class="row">
          <div class="stat grow"><b class="gold">{fmtCoins(r.value)}</b><span>带出价值 HAUL VALUE</span></div>
          <div class="stat grow"><b class="gold">{fmtCoins(reward)}</b><span>{training ? '训练奖励 REWARD' : '合约奖励 CONTRACTS'}</span></div>
          <div class="stat grow"><b>{r.newWords.length}</b><span>新获词汇 NEW LEXICON</span></div>
        </div>
        <div class="row" style={{ alignItems: 'stretch', minHeight: 0, flex: 1 }}>
          <div class="panel grow scroll" style={{ maxHeight: 380 }}>
            <h3>{r.extracted ? '带出物资 Extracted items' : '丢失物资 Lost items（已加入错词本）'}<span>{list.length}</span></h3>
            <table class="list"><tbody>
              {list.slice(0, 80).map((it) => { const d = getDef(it.def); return (
                <tr key={it.uid} onClick={() => speak(d.kind === 'pattern' ? d.example![0] : d.word ?? d.name, 0.9, true)} style={{ cursor: 'pointer' }}>
                  <td><b style={{ color: TIER_COLORS[d.tier] }}>{vocabTitle(d).slice(0, 60)}</b></td>
                  <td class="dim small">{d.cn}</td>
                  <td class="gold mono small">{fmtCoins(instValue(it))}</td>
                </tr>); })}
            </tbody></table>
            {!list.length ? <div class="dim" style={{ padding: 14 }}>{training ? '训练场里的物资和装备不会带回仓库，你的仓库没有任何变化。正式行动请回到「行动 DEPLOY」。' : r.extracted ? '这次没有带出新物资。' : '没有丢失物资。'}</div> : null}
          </div>
          <div class="panel" style={{ width: 340 }}>
            <h3>{training ? '训练项目 Drills' : '合约 Contracts'}</h3>
            {training
              ? <div class="scroll" style={{ padding: '8px 12px', maxHeight: 330 }}>{contracts.map((c) => <div key={c.en} class="small" style={{ padding: '3px 0' }}><b class={c.done ? 'accent' : 'dim'}>{c.done ? '✔' : '✗'} {c.zh}</b> <span class="dim">{c.en}</span></div>)}</div>
              : <div style={{ padding: 12 }}>{contracts.map((c) => <div key={c.en} class="small" style={{ marginBottom: 10 }}><b class={c.done ? 'accent' : 'dim'}>{c.done ? '✔' : '✗'} {c.en}</b><div class="dim">{c.zh} · {fmtCoins(c.reward)}</div></div>)}</div>}
            {!r.extracted && !training ? <div class="small dim" style={{ padding: 12 }}>记忆保险箱中的物资已保留。<br />Items in your Memory Vault were kept.</div> : null}
          </div>
        </div>
        <div class="row">
          <span class="grow" />
          {reviewable.length ? <button class="btn primary big" onClick={() => setStage('review')}>复习本局单词 Review ({Math.min(8, reviewable.length)})</button> : null}
          <button class="btn big" onClick={back}>返回基地 Back to base</button>
        </div>
      </div>
    </div>
  );
}
