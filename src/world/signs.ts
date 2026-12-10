import * as THREE from 'three';
import { canvasTexture } from '../render/materials';

/** Canvas-generated textures for signage, container branding, posters and road markings. */

const FONT = `'Bahnschrift', 'Arial Narrow', 'Segoe UI', sans-serif`;

export interface SignStyle { bg: string; fg: string; border?: string; sub?: string; w?: number; h?: number; font?: number; align?: CanvasTextAlign }

const signCache = new Map<string, THREE.MeshStandardMaterial>();

/** A sign material with a main line (and optional sub line). Aspect ratio follows w:h. */
export function signMaterial(text: string, st: SignStyle): THREE.MeshStandardMaterial {
  const key = text + JSON.stringify(st);
  let m = signCache.get(key);
  if (m) return m;
  const W = st.w ?? 1024, H = st.h ?? 256;
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = st.bg; ctx.fillRect(0, 0, W, H);
  if (st.border) { ctx.strokeStyle = st.border; ctx.lineWidth = H * 0.05; ctx.strokeRect(H * 0.05, H * 0.05, W - H * 0.1, H - H * 0.1); }
  ctx.fillStyle = st.fg;
  ctx.textBaseline = 'middle';
  ctx.textAlign = st.align ?? 'center';
  const x = st.align === 'left' ? H * 0.2 : W / 2;
  let size = st.font ?? H * (st.sub ? 0.46 : 0.6);
  ctx.font = `700 ${size}px ${FONT}`;
  while (ctx.measureText(text).width > W * 0.9 && size > 8) { size -= 2; ctx.font = `700 ${size}px ${FONT}`; }
  ctx.fillText(text, x, st.sub ? H * 0.4 : H * 0.52);
  if (st.sub) {
    ctx.font = `500 ${H * 0.2}px ${FONT}`;
    ctx.globalAlpha = 0.85;
    ctx.fillText(st.sub, x, H * 0.78);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.55, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  signCache.set(key, m);
  return m;
}

// ---------------------------------------------------------------- container branding atlas
export const CONTAINER_BRANDS = [
  ['LEXICON LINES', '#ffffff'], ['WORDSHIP', '#ffffff'], ['SYNTAX CARGO', '#f4f1e8'], ['VERBAL EXPRESS', '#ffffff'],
  ['GRAMMAR GLOBAL', '#fff6d8'], ['PHRASE LOGISTICS', '#ffffff'], ['IDIOM MARINE', '#e8f4ff'], ['ACCENT FREIGHT', '#ffffff'],
] as const;
let brandAtlas: THREE.MeshStandardMaterial | null = null;
/** 2×4 atlas of shipping-line names (white text, transparent background). UV cell i → rows of 0.25. */
export function containerBrandMaterial() {
  if (brandAtlas) return brandAtlas;
  const tex = canvasTexture(2048, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    CONTAINER_BRANDS.forEach(([name, col], i) => {
      const cx = (i % 2) * (s / 2), cy = Math.floor(i / 2) * (s / 4);
      ctx.fillStyle = col;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      let size = 170;
      ctx.font = `800 ${size}px ${FONT}`;
      while (ctx.measureText(name).width > s / 2 - 60) { size -= 4; ctx.font = `800 ${size}px ${FONT}`; }
      ctx.fillText(name, cx + s / 4, cy + s / 8 - 30);
      ctx.font = `600 70px ${FONT}`;
      ctx.globalAlpha = 0.8;
      ctx.fillText(`${name.split(' ')[0].slice(0, 3)}U ${String(100000 + i * 73127).slice(0, 6)} 2`, cx + s / 4, cy + s / 8 + 110);
      ctx.globalAlpha = 1;
    });
  });
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  brandAtlas = new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.35, roughness: 0.7, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  return brandAtlas;
}

// ---------------------------------------------------------------- vocabulary posters & boards
const posterCache = new Map<string, THREE.MeshStandardMaterial>();
/** A "Word of the Day" style poster for walls. */
export function posterMaterial(word: string, phon: string, cn: string, example: string, hue: number) {
  const key = word;
  let m = posterCache.get(key);
  if (m) return m;
  const tex = canvasTexture(512, (ctx, s) => {
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, `hsl(${hue},55%,32%)`); g.addColorStop(1, `hsl(${hue + 25},60%,18%)`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s * 1.4);
    ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fillRect(0, 0, s, 60);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center';
    ctx.font = `600 30px ${FONT}`; ctx.fillText('WORD OF THE DAY', s / 2, 42);
    let size = 96; ctx.font = `800 ${size}px ${FONT}`;
    while (ctx.measureText(word).width > s - 60) { size -= 4; ctx.font = `800 ${size}px ${FONT}`; }
    ctx.fillText(word, s / 2, 190);
    ctx.font = `400 32px ${FONT}`; ctx.fillStyle = '#ffe9a8'; ctx.fillText(phon ? `/${phon}/` : '', s / 2, 245);
    ctx.font = `500 34px 'Microsoft YaHei', sans-serif`; ctx.fillStyle = '#fff';
    wrap(ctx, cn, s / 2, 310, s - 70, 42, 2);
    ctx.font = `italic 400 26px ${FONT}`; ctx.fillStyle = 'rgba(255,255,255,0.85)';
    wrap(ctx, example, s / 2, 410, s - 70, 32, 3);
  });
  m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  posterCache.set(key, m);
  return m;
}

/** Classroom chalkboard with a sentence written on it. */
export function chalkboardMaterial(lines: string[]) {
  const tex = canvasTexture(1024, (ctx, s) => {
    ctx.fillStyle = '#23372c'; ctx.fillRect(0, 0, s, s);
    for (let i = 0; i < 4000; i++) { ctx.fillStyle = `rgba(255,255,255,${Math.random() * 0.03})`; ctx.fillRect(Math.random() * s, Math.random() * s, 3, 1); }
    ctx.fillStyle = 'rgba(240,240,230,0.9)'; ctx.textAlign = 'left';
    lines.forEach((l, i) => { ctx.font = `${i === 0 ? 700 : 400} ${i === 0 ? 64 : 44}px 'Segoe Print', 'Comic Sans MS', ${FONT}`; wrap(ctx, l, 60, 130 + i * 150, s - 120, 54, 2, 'left'); });
  });
  tex.repeat.set(1, 0.42);
  tex.offset.set(0, 0.56);
  return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
}

function wrap(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number, maxLines: number, align: CanvasTextAlign = 'center') {
  ctx.textAlign = align;
  const words = text.split(/(\s+)/);
  const cjk = /[一-鿿]/.test(text);
  const tokens = cjk ? [...text] : words;
  let line = '', n = 0;
  for (const w of tokens) {
    const test = line + w;
    if (ctx.measureText(test).width > maxW && line) {
      ctx.fillText(line.trim(), x, y + n * lh);
      line = w.trimStart(); n++;
      if (n >= maxLines) return;
    } else line = test;
  }
  if (line && n < maxLines) ctx.fillText(line.trim(), x, y + n * lh);
}

// ---------------------------------------------------------------- surface markings & decals
const lineCache = new Map<number, THREE.MeshStandardMaterial>();
/** Painted line material (cached per colour so markings merge into few meshes). */
export function lineMaterial(color: number) {
  let m = lineCache.get(color);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }); lineCache.set(color, m); }
  return m;
}

let stainMat: THREE.MeshStandardMaterial | null = null;
/** Soft dark stains (oil, damp) for asphalt and concrete. */
export function stainMaterial() {
  if (stainMat) return stainMat;
  const tex = canvasTexture(256, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    for (let i = 0; i < 14; i++) {
      const x = s / 2 + (Math.random() - 0.5) * s * 0.5, y = s / 2 + (Math.random() - 0.5) * s * 0.5, r = s * (0.08 + Math.random() * 0.22);
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(10,9,8,0.35)'); g.addColorStop(1, 'rgba(10,9,8,0)');
      ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    }
  });
  // less offset than the painted lines, so a line under a stain always stays on top instead of flickering
  stainMat = new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
  return stainMat;
}

let chainMat: THREE.MeshStandardMaterial | null = null;
/** Alpha-tested chain-link fence mesh. UVs: 1 unit = 1 m. */
export function chainLinkMaterial() {
  if (chainMat) return chainMat;
  const tex = canvasTexture(128, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    ctx.strokeStyle = '#b9bec2'; ctx.lineWidth = 3;
    const n = 4;
    for (let i = -n; i <= n * 2; i++) {
      ctx.beginPath(); ctx.moveTo((i * s) / n, 0); ctx.lineTo((i * s) / n + s, s); ctx.stroke();
      ctx.beginPath(); ctx.moveTo((i * s) / n, 0); ctx.lineTo((i * s) / n - s, s); ctx.stroke();
    }
  });
  tex.repeat.set(1, 1);
  chainMat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.4, side: THREE.DoubleSide, metalness: 0.8, roughness: 0.45 });
  return chainMat;
}

let leafMat: THREE.MeshStandardMaterial | null = null;
/** Leaf-cluster card texture for deciduous trees and hedges. */
export function leafMaterial() {
  if (leafMat) return leafMat;
  const tex = canvasTexture(512, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    for (let i = 0; i < 900; i++) {
      const x = Math.random() * s, y = Math.random() * s;
      const dx = x - s / 2, dy = y - s / 2;
      if (dx * dx + dy * dy > (s * 0.48) ** 2) continue;
      const l = 28 + Math.random() * 30;
      ctx.fillStyle = `hsl(${85 + Math.random() * 35},${40 + Math.random() * 25}%,${22 + Math.random() * 22}%)`;
      ctx.save(); ctx.translate(x, y); ctx.rotate(Math.random() * Math.PI * 2);
      ctx.beginPath(); ctx.ellipse(0, 0, l * 0.45, l * 0.22, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  });
  leafMat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.85 });
  return leafMat;
}

let needleMat: THREE.MeshStandardMaterial | null = null;
/** Drooping conifer branch card. */
export function needleMaterial() {
  if (needleMat) return needleMat;
  const tex = canvasTexture(512, (ctx, s) => {
    ctx.clearRect(0, 0, s, s);
    for (let b = 0; b < 7; b++) {
      const x0 = s * (0.08 + b * 0.13), y0 = s * 0.05;
      ctx.strokeStyle = '#3b2e22'; ctx.lineWidth = 5;
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.quadraticCurveTo(x0 + 10, s * 0.5, x0 + 20, s * 0.95); ctx.stroke();
      for (let i = 0; i < 160; i++) {
        const t = Math.random();
        const px = x0 + 20 * t * t, py = y0 + (s * 0.9) * t;
        const len = 18 + (1 - t) * 26;
        const a = (Math.random() < 0.5 ? -1 : 1) * (0.5 + Math.random() * 0.7);
        ctx.strokeStyle = `hsl(${105 + Math.random() * 25},${30 + Math.random() * 20}%,${16 + Math.random() * 16}%)`;
        ctx.lineWidth = 3;
        ctx.beginPath(); ctx.moveTo(px, py); ctx.lineTo(px + Math.sin(a) * len, py + Math.cos(a) * len * 0.6); ctx.stroke();
      }
    }
  });
  needleMat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.9 });
  return needleMat;
}

/** Fabric flag texture. */
export function flagMaterial(top: string, bottom: string, text: string) {
  const tex = canvasTexture(256, (ctx, s) => {
    ctx.fillStyle = top; ctx.fillRect(0, 0, s, s / 2);
    ctx.fillStyle = bottom; ctx.fillRect(0, s / 2, s, s / 2);
    ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = `800 54px ${FONT}`; ctx.fillText(text, s / 2, s / 2 + 18);
  });
  return new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.9 });
}
