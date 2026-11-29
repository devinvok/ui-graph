import fs from 'node:fs';
import { extract } from './extract';

const [dir, out] = process.argv.slice(2);
if (!dir || !out) {
  console.error('usage: tsx src/extractor/cli.ts <source dir> <output manifest.json>');
  process.exit(2);
}
const m = extract(dir);
fs.writeFileSync(out, JSON.stringify(m, null, 2) + '\n');
const byRisk: Record<string, number> = {};
for (const a of m.actions) byRisk[a.risk] = (byRisk[a.risk] ?? 0) + 1;
console.log(`actions: ${m.actions.length}`, byRisk, `unknowns: ${m.unknowns.length}`);
for (const u of m.unknowns) console.log(`  unknown: ${u.where}: ${u.reason}`);
