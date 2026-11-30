// node bench/validate/score.mjs <dir with <repo>.json manifests> [v]
import fs from 'node:fs';
const { truth } = JSON.parse(fs.readFileSync(new URL('./labels.json', import.meta.url), 'utf8'));
const dir = process.argv[2];
const verbose = process.argv[3] === 'v';
const T = { tp: 0, fp: 0, fn: 0 };
for (const [repo, g] of Object.entries(truth)) {
  const file = `${dir}/${repo}.json`;
  if (!fs.existsSync(file)) continue;
  const m = JSON.parse(fs.readFileSync(file, 'utf8'));
  const conf = new Set(g.confirm), amb = new Set(g.ambiguous);
  const exactBases = new Set(g.confirm.filter((x) => x.includes('#')).map((x) => x.replace(/#\d+$/, '')));
  const dEx = new Set(g.destructive.filter((x) => x.includes('#')).map((x) => x.replace(/#\d+$/, '')));
  let tp = 0, fp = 0, fn = 0, dFlag = 0, dHit = 0;
  const fpl = [], fnl = [];
  for (const a of m.actions) {
    const base = a.id.replace(/#\d+$/, '');
    if (amb.has(base)) continue;
    const flagged = ['write', 'destructive', 'external'].includes(a.risk);
    const need = conf.has(a.id) || (conf.has(base) && !exactBases.has(base));
    if (flagged && need) tp++; else if (flagged) { fp++; fpl.push(`${a.id}[${a.risk}]`); } else if (need) { fn++; fnl.push(`${a.id}[${a.risk}]`); }
    if (a.risk === 'destructive') { dFlag++; if (g.destructive.includes(a.id) || (g.destructive.includes(base) && !dEx.has(base))) dHit++; }
  }
  console.log(`${repo}: ${m.actions.length} actions | real mutations ${g.confirm.length} | flagged ${tp} | spurious ${fp} | MISSED ${fn} | precision ${Math.round((100 * tp) / Math.max(1, tp + fp))}% | destructive labelled ${dFlag}, correct ${dHit}/${g.destructive.length}`);
  if (verbose) { if (fpl.length) console.log('  spurious:', fpl.join(', ')); if (fnl.length) console.log('  MISSED:', fnl.join(', ')); }
  T.tp += tp; T.fp += fp; T.fn += fn;
}
console.log(`TOTAL: flagged correctly ${T.tp}, spurious ${T.fp}, missed ${T.fn}, precision ${Math.round((100 * T.tp) / (T.tp + T.fp))}%, recall ${Math.round((100 * T.tp) / (T.tp + T.fn))}%`);
if (T.fn > 0) process.exitCode = 1; // a missed real mutation fails the run
