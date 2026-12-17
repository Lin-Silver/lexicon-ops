import { readdirSync, statSync, existsSync } from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const source = path.join(root, 'public');
const output = path.join(root, 'dist');
let count = 0;
function verify(dir, relative = '') {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = path.join(relative, entry.name);
    if (entry.isDirectory()) verify(path.join(source, rel), rel);
    else if (entry.isFile()) {
      const dest = path.join(output, rel);
      if (!existsSync(dest) || statSync(dest).size !== statSync(path.join(source, rel)).size) throw new Error(`Missing or incomplete asset: ${rel}`);
      count++;
    }
  }
}
verify(source);
for (const file of ['index.html', 'data/lexicon.json', 'data/examples.json']) if (!existsSync(path.join(output, file))) throw new Error(`Missing ${file}`);
console.log(`Verified ${count} public files`);
