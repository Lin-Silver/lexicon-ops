import { useEffect, useRef, useState } from 'preact/hooks';
import type { Question } from '../learning/quiz';
import { checkSpelling, spellingHint } from '../learning/spelling';
import { review } from '../learning/srs';
import { speak } from '../learning/tts';
import { store } from '../game/store';
import { TierChip } from './common';
import { audio } from '../core/audio';

const KIND_TITLE: Record<Question['kind'], string> = {
  listen: '听音选词 Listen & choose', en2zh: '英译中 What does it mean?', zh2en: '中译英 Choose the English', spell: '拼写 Spell it',
};

/** Runs a list of questions; records results in the SRS deck. */
export function QuizRunner({ questions, onDone, title }: { questions: Question[]; onDone: (correct: number, results: boolean[]) => void; title: string }) {
  const [i, setI] = useState(0);
  const [results, setResults] = useState<boolean[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const inp = useRef<HTMLInputElement>(null);
  const q = questions[i];
  useEffect(() => {
    setPicked(null); setTyped('');
    if (!q) return;
    if (q.kind === 'listen' || q.kind === 'spell') setTimeout(() => speak(q.def.name, 0.85, true), 200);
    if (q.kind === 'spell') setTimeout(() => inp.current?.focus(), 50);
  }, [i]);
  if (!q) return null;
  const answer = (val: string) => {
    if (picked !== null) return;
    const ok = q.kind === 'spell' ? checkSpelling(val, q.answer) : val === q.answer;
    setPicked(val);
    audio.ui(ok ? 'ok' : 'error');
    const p = store.profile!;
    p.srs[q.def.id] = review(p.srs[q.def.id], ok ? 4 : 1, Date.now());
    if (q.kind !== 'listen' && q.kind !== 'spell') speak(q.def.name, 0.9, true);
    const next = [...results, ok];
    setResults(next);
    setTimeout(() => { if (i + 1 >= questions.length) onDone(next.filter(Boolean).length, next); else setI(i + 1); }, ok ? 900 : 2000);
  };
  return (
    <div class="panel quiz interactive">
      <div class="row"><b style={{ letterSpacing: '0.12em' }}>{title}</b><span class="grow" />
        <div class="progress-dots">{questions.map((_, k) => <i key={k} class={k < results.length ? (results[k] ? 'ok' : 'bad') : ''} />)}</div></div>
      <div class="row" style={{ marginTop: 18 }}><span class="dim">{KIND_TITLE[q.kind]}</span><span class="grow" /><TierChip t={q.def.tier} /></div>
      <div style={{ fontSize: q.kind === 'en2zh' ? 40 : 28, fontWeight: 700, margin: '22px 0 6px', minHeight: 44 }}>
        {q.kind === 'listen' ? <button class="btn big" onClick={() => speak(q.def.name, 0.8, true)}>🔊 再听一遍 Replay</button> : q.prompt}
      </div>
      {q.kind === 'en2zh' && q.def.phonetic ? <div class="dim">/{q.def.phonetic}/</div> : null}
      {q.kind === 'spell' ? (
        <div class="spell" style={{ width: '100%', border: 'none', background: 'none', padding: 0 }}>
          <div class="hint">{picked !== null ? q.answer : spellingHint(q.answer, q.def.tier)}</div>
          <input ref={inp} value={typed} onInput={(e) => setTyped((e.target as HTMLInputElement).value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') answer(typed); }} spellcheck={false} autocomplete="off" />
          <button class="btn primary" style={{ marginTop: 12 }} onClick={() => answer(typed)}>确认 Enter</button>
        </div>
      ) : (
        <div class="opts">
          {q.options.map((o) => (
            <button key={o} class={`opt ${picked !== null && o === q.answer ? 'right' : ''} ${picked === o && o !== q.answer ? 'wrong' : ''}`} onClick={() => answer(o)}>{o}</button>
          ))}
        </div>
      )}
      {picked !== null ? <div class="dim" style={{ marginTop: 14 }}>{q.def.name} {q.def.phonetic ? `/${q.def.phonetic}/` : ''} — {q.def.cn}</div> : null}
    </div>
  );
}
