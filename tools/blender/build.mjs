// Rebuilds the Blender models: runs each script in tools/blender/models headless and writes GLBs to
// public/assets/models/blender (knives.py also regenerates src/render/knifeOutlines.ts).
//
//   npm run models                     all models
//   npm run models -- hand knives      only these scripts
//   npm run models -- --preview        also render check images into tools/blender/previews
//
// Blender is found through the BLENDER environment variable, then the usual install folders.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const args = process.argv.slice(2);
const preview = args.includes('--preview');
const wanted = args.filter((a) => !a.startsWith('--'));

function findBlender() {
  if (process.env.BLENDER && fs.existsSync(process.env.BLENDER)) return process.env.BLENDER;
  const roots = process.platform === 'win32'
    ? ['C:/Program Files/Blender Foundation']
    : process.platform === 'darwin' ? ['/Applications'] : ['/usr/bin', '/opt', '/snap/bin'];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    if (process.platform === 'darwin' && fs.existsSync(`${root}/Blender.app/Contents/MacOS/Blender`)) return `${root}/Blender.app/Contents/MacOS/Blender`;
    if (fs.existsSync(path.join(root, 'blender'))) return path.join(root, 'blender');
    const dirs = fs.readdirSync(root).filter((d) => d.toLowerCase().startsWith('blender')).sort().reverse(); // newest first
    for (const d of dirs) {
      const exe = path.join(root, d, process.platform === 'win32' ? 'blender.exe' : 'blender');
      if (fs.existsSync(exe)) return exe;
    }
  }
  return null;
}

const blender = findBlender();
if (!blender) {
  console.error('Blender not found: install Blender 4.2+ or set BLENDER to its executable.');
  process.exit(1);
}
const scripts = fs.readdirSync(path.join(here, 'models')).filter((f) => f.endsWith('.py')).map((f) => f.slice(0, -3))
  .filter((n) => !wanted.length || wanted.includes(n));
if (!scripts.length) { console.error(`No model scripts match ${wanted.join(', ')}`); process.exit(1); }
const previews = path.join(here, 'previews');
if (preview) fs.mkdirSync(previews, { recursive: true });

let failed = 0;
for (const name of scripts) {
  const t0 = Date.now();
  const run = spawnSync(blender, ['-b', '--factory-startup', '-P', path.join(here, 'models', `${name}.py`), '--', previews, ...(preview ? ['--preview'] : [])], { encoding: 'utf8' });
  const out = `${run.stdout ?? ''}${run.stderr ?? ''}`;
  const exported = out.split('\n').filter((l) => /^(EXPORTED|WROTE|PREVIEW) /.test(l));
  const error = run.status !== 0 || /Traceback|Error:/.test(out);
  if (error) {
    failed++;
    console.error(`✗ ${name}\n${out.split('\n').filter((l) => /Traceback|Error|File "|line \d+/.test(l)).slice(-12).join('\n')}`);
  } else console.log(`✓ ${name} (${((Date.now() - t0) / 1000).toFixed(1)} s)\n  ${exported.join('\n  ')}`);
}
process.exit(failed ? 1 : 0);
