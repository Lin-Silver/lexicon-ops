// Builds public/data/lexicon.json + examples.json from ECDICT (MIT) and Tatoeba (CC-BY 2.0 FR).
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const RAW = path.resolve('tools/raw');
const OUT = path.resolve('public/data');
fs.mkdirSync(OUT, { recursive: true });

// Value ranges per tier (EngCoin)
const RANGE = [[100, 600], [600, 2500], [2500, 10000], [10000, 40000], [40000, 150000], [150000, 1000000]];

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0) / 4294967296;
}
const clamp01 = (x) => Math.max(0, Math.min(1, x));
function valueIn(tier, t) {
  const [lo, hi] = RANGE[tier];
  return Math.round((lo * Math.pow(hi / lo, clamp01(t))) / 10) * 10; // log-scale within range
}

// --- CSV parsing (quoted fields, commas inside quotes) ---
function parseCsvLine(line) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }
  out.push(cur);
  return out;
}

function cleanCn(t) {
  const lines = t.split('\\n').map((s) => s.trim()).filter((s) => s && !s.startsWith('['));
  let s = lines.slice(0, 2).join('；');
  if (s.length > 44) s = s.slice(0, 44).replace(/[,，;；][^,，;；]*$/, '') + '…';
  return s;
}
const cleanPhon = (p) => p.replace(/ә/g, 'ə');

function sizeFor(word) {
  const n = word.length;
  if (n <= 5) return [1, 1];
  if (n <= 9) return [2, 1];
  if (n <= 12) return [3, 1];
  return [2, 2];
}

// --- Words ---
const lines = fs.readFileSync(path.join(RAW, 'ecdict.csv'), 'utf8').split('\n');
const words = [];
const lemmaOf = new Map(); // inflected headword -> lemma, filled during parse
const tierOfWord = new Map();
for (let i = 1; i < lines.length; i++) {
  const line = lines[i];
  if (!line) continue;
  const f = parseCsvLine(line);
  const [w, ph, , tr, , collins, , tag, bnc, frq, exch] = f;
  if (!tag || !/^[a-z][a-z-]*[a-z]$/.test(w)) continue;
  const tags = tag.split(' ');
  const has = (t) => tags.includes(t);
  if (!(has('zk') || has('gk') || has('cet4') || has('cet6') || has('ky') || has('ielts'))) continue;
  const cn = cleanCn(tr || '');
  if (!cn || /^abbr/.test(cn) || /人名|姓氏|地名/.test(cn.slice(0, 8))) continue;
  const freq = Number(frq) || Number(bnc) || 0;
  const col = Number(collins) || 0;
  let tier;
  if (has('zk') || (has('gk') && freq > 0 && freq <= 1200)) tier = 0;
  else if (has('gk')) tier = 1;
  else if (has('cet4')) tier = 2;
  else if (has('cet6')) tier = 3;
  else if ((freq > 0 && freq <= 16000) || col >= 2) tier = 4;
  else tier = 5;
  const lem = /(?:^|\/)0:([a-z-]+)/.exec(exch || '');
  if (lem && lem[1] !== w) lemmaOf.set(w, lem[1]);
  const m = (tr || '').match(/^([a-z]+)\./);
  words.push({ w, ph: cleanPhon(ph || ''), cn, pos: m ? m[1] : '', tier, freq, col, exch: exch || '' });
  tierOfWord.set(w, tier);
}

// drop entries that are inflections of another vocab word: they come back as forms of the lemma
for (let i = words.length - 1; i >= 0; i--) {
  const l = lemmaOf.get(words[i].w);
  if (l && tierOfWord.has(l)) { tierOfWord.delete(words[i].w); words.splice(i, 1); }
}

function wordValue(x, stars = 2) {
  const rarity = x.freq ? clamp01(Math.log(x.freq) / Math.log(40000)) : 0.9;
  const len = clamp01((x.w.length - 3) / 10);
  const t = 0.5 * rarity + 0.25 * len + 0.25 * hash(x.w) + (stars - 2) * 0.12;
  return valueIn(x.tier, t);
}

const wordRows = words.map((x) => {
  const [w, h] = sizeFor(x.w);
  return [x.w, x.ph, x.cn, x.pos, x.tier, wordValue(x), w, h];
});

// --- Word forms (inflections): star quality, irregular forms get a tier bump ---
const FORM = { p: 1, d: 1, i: 1, 3: 1, r: 1, t: 1, s: 1 };
function isRegular(b, form, code) {
  const stem = b.replace(/e$/, ''), y = b.replace(/y$/, 'i'), dbl = b + b.slice(-1);
  const cand = {
    p: [b + 'ed', b + 'd', y + 'ed', dbl + 'ed'],
    d: [b + 'ed', b + 'd', y + 'ed', dbl + 'ed'],
    i: [b + 'ing', stem + 'ing', dbl + 'ing', b.replace(/ie$/, 'y') + 'ing'],
    3: [b + 's', b + 'es', y + 'es'],
    s: [b + 's', b + 'es', y + 'es'],
    r: [b + 'er', b + 'r', y + 'er', dbl + 'er'],
    t: [b + 'est', b + 'st', y + 'est', dbl + 'est'],
  }[code];
  return !cand || cand.includes(form);
}
const formRows = [];
const seenForms = new Set();
words.forEach((x, bi) => {
  if (!x.exch) return;
  for (const part of x.exch.split('/')) {
    const [code, form] = part.split(':');
    if (!FORM[code] || !form || form === x.w || !/^[a-z-]+$/.test(form)) continue;
    if (tierOfWord.has(form) || seenForms.has(form)) continue; // standalone words are items already
    seenForms.add(form);
    const irregular = !isRegular(x.w, form, code);
    const stars = irregular ? 3 : code === 'r' || code === 't' ? 2 : 1;
    const tier = Math.min(5, x.tier + (irregular && x.tier < 4 ? 1 : 0));
    const v = wordValue({ ...x, w: form, tier }, stars);
    const [w, h] = sizeFor(form);
    formRows.push([form, bi, code, tier, v, stars, w, h]);
  }
});

// --- Tatoeba sentences ---
async function readTsv(file, onRow) {
  const rl = readline.createInterface({ input: fs.createReadStream(path.join(RAW, file), 'utf8'), crlfDelay: Infinity });
  for await (const l of rl) onRow(l.split('\t'));
}
const TRAD = /[這們說會來個時國對學樣還裡麼沒從後頭電話關開見長門問題聽讀寫車東風馬魚鳥嗎為給讓認識過書買賣錢愛歡現發經應該覺騙們貓狗麼們幾點對錯請謝間歲語氣氣將當於與無嗎紙樂員動實見務難歷熱燈視氣條飯館醫藥場們邊業農報種變鐘雞雜離雙雖響頁順須預領頭題顏風飛飲餐養體髮鬧鮮麵黃齒龍龜萬擔據層壞員圖團園聲處備復夠夢奧學寶將專導屬岡島帶師幫廣廳彈從徑憑懷戰戲戶拋掃擇擊擺數斷時晝曉會書業極樣標槍權歡歸殺氣決沒沖況淚淨淺渾溝滅滿漢潔潛灣熱爺牆獎現環產畫當疊瘋癒盡監盤眾著矯碼確礎禮禱種稱穩窮競筆築簡籃糧緊線練組細終結絕給統經綠維網緒總續繩罰聖聯聰聽膽臉臟舊艦藝藍蘇蘋虛號蟲術衛裝補複見規視覽覺親觀計訂討訓記設訪許評詞話該詳語誤說請讀變讓豐貝負貨質購貿費資賓賞賴贈贊趕軍輕載輛輸農連運過還這進遠適遲選遺邊郵鄉醫釋鍋鐵銀錄錢鍵長門開間閱關阻陣陽隊階際隨險隱雖雞難雲電靈靜響項順預頓領頻頭顧類顯風飄飯飲飽館馬駕驗驚體髮鬆鬥魚鳥鳴鴨麥麗點黨齊龍]/;
const cmn = new Map();
await readTsv('cmn_sentences.tsv', ([id, , text]) => { if (text && !TRAD.test(text)) cmn.set(id, text); });
const pairs = new Map();
await readTsv('cmn-eng_links.tsv', ([cid, eid]) => { if (cmn.has(cid) && !pairs.has(eid)) pairs.set(eid, cmn.get(cid)); });
const sents = [];
await readTsv('eng_sentences.tsv', ([id, , text]) => {
  if (!pairs.has(id) || !text) return;
  const toks = text.toLowerCase().match(/[a-z']+/g) || [];
  if (toks.length < 3 || toks.length > 16 || /\b(Tom|Mary|John)\b/.test(text)) return;
  sents.push({ en: text.trim(), zh: pairs.get(id).trim(), toks });
});
console.log('sentence pairs', sents.length);

// Examples per word: two shortest sentences containing the headword token
const examples = {};
const byTok = new Map();
sents.forEach((s, i) => { for (const t of new Set(s.toks)) { let a = byTok.get(t); if (!a) byTok.set(t, (a = [])); a.push(i); } });
for (const x of words) {
  const ids = byTok.get(x.w);
  if (!ids) continue;
  const best = ids.filter((i) => sents[i].toks.length >= 4).sort((a, b) => sents[a].toks.length - sents[b].toks.length).slice(0, 2);
  if (best.length) examples[x.w] = best.map((i) => [sents[i].en, sents[i].zh]);
}

// Sentence items: tier = hardest vocab word in the sentence
const sentRows = [];
const usedSent = new Set();
const perTierCap = [2200, 2200, 1600, 700, 250];
const perTier = [0, 0, 0, 0, 0];
const order = sents.map((_, i) => i).sort((a, b) => hash(sents[a].en) - hash(sents[b].en));
for (const i of order) {
  const s = sents[i];
  if (s.toks.length < 4 || usedSent.has(s.en.toLowerCase())) continue;
  let max = 0, known = 0;
  for (const t of s.toks) { const tt = tierOfWord.get(t); if (tt !== undefined) { known++; if (tt > max) max = tt; } }
  if (known < s.toks.length * 0.6) continue;
  let tier = max <= 0 && s.toks.length <= 7 ? 0 : max <= 1 ? 1 : Math.min(4, max);
  if (tier >= 3 && s.toks.length < 7) tier = 2;
  if (perTier[tier] >= perTierCap[tier]) continue;
  perTier[tier]++;
  usedSent.add(s.en.toLowerCase());
  const v = Math.round((valueIn(tier, 0.35 + 0.4 * hash(s.en) + s.toks.length * 0.015) * 1.2) / 10) * 10;
  const [w, h] = tier <= 2 ? [3, 1] : [3, 2];
  sentRows.push([s.en, s.zh, tier, v, w, h]);
}

// Patterns (hand written)
const patterns = JSON.parse(fs.readFileSync('data/patterns.json', 'utf8'));
const patRows = patterns.map((p) => {
  const v = Math.round((valueIn(p.t, 0.3 + 0.5 * hash(p.id)) * 1.3) / 10) * 10;
  const [w, h] = p.t >= 5 ? [3, 3] : [3, 2];
  return [p.id, p.p, p.cn, p.ex, p.en, p.zh, p.t, Math.min(v, 1000000), w, h];
});

fs.writeFileSync(path.join(OUT, 'lexicon.json'), JSON.stringify({ words: wordRows, forms: formRows, sentences: sentRows, patterns: patRows }));
fs.writeFileSync(path.join(OUT, 'examples.json'), JSON.stringify(examples));

const count = (rows, ti) => [0, 1, 2, 3, 4, 5].map((t) => rows.filter((r) => r[ti] === t).length).join('/');
console.log('words', wordRows.length, count(wordRows, 4));
console.log('forms', formRows.length, count(formRows, 3));
console.log('sentences', sentRows.length, count(sentRows, 2));
console.log('patterns', patRows.length, count(patRows, 6));
console.log('examples', Object.keys(examples).length);
for (const f of ['lexicon.json', 'examples.json']) console.log(f, (fs.statSync(path.join(OUT, f)).size / 1e6).toFixed(2), 'MB');
