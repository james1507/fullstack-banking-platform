// Fails the build when the JavaScript a first visit downloads grows past the budget.
// Usage: node scripts/check-bundle.mjs (after `vite build`).
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const BUDGET_KB = { initialGzip: 175, largestChunkRaw: 500 };
const html = readFileSync('dist/index.html', 'utf8');
// index.html names the entry script and every chunk Vite preloads with it.
const initial = [...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]);
if (!initial.length) throw new Error('No scripts found in dist/index.html; run vite build first.');
const sizes = initial.map((file) => {
  const bytes = readFileSync(`dist/${file}`);
  return { file, raw: bytes.length / 1024, gzip: gzipSync(bytes).length / 1024 };
});
const total = sizes.reduce((sum, s) => sum + s.gzip, 0);
const largest = Math.max(...sizes.map((s) => s.raw));
for (const s of sizes)
  console.log(`${s.file}  ${s.raw.toFixed(1)} kB  (gzip ${s.gzip.toFixed(1)} kB)`);
console.log(`initial JS gzip ${total.toFixed(1)} / ${BUDGET_KB.initialGzip} kB`);
const problems = [];
if (total > BUDGET_KB.initialGzip)
  problems.push(`initial JS gzip ${total.toFixed(1)} kB > ${BUDGET_KB.initialGzip} kB`);
if (largest > BUDGET_KB.largestChunkRaw)
  problems.push(`largest chunk ${largest.toFixed(1)} kB > ${BUDGET_KB.largestChunkRaw} kB`);
if (problems.length) {
  console.error(`Bundle budget exceeded: ${problems.join('; ')}`);
  process.exit(1);
}
