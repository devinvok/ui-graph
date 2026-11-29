import { describe, it, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { render, cleanup } from '@testing-library/react';
import App from '../demo-app/src/App';
import type { Invoice } from '../demo-app/src/api';
import { extract } from '../src/extractor/extract';
import { createAgentRuntime } from '../src/runtime';
import { a11ySnapshot } from './a11y';

const manifest = extract(path.resolve('demo-app/src'));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const tok = (s: string) => Math.ceil(s.length / 4); // rough: 4 characters per token

function invoices(n: number): Invoice[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `inv-${i + 1}`, client: ['Acme Ltd', 'Globex', 'Initech', 'Umbrella', 'Hooli'][i % 5] + ` ${i + 1}`,
    amount: 300 + ((i * 137) % 1500), notes: 'Net 30. Quarterly retainer with itemised support hours.',
  }));
}

interface Row { rows: number; armA: number; armB: number; armBplusRead: number }

async function measure(n: number): Promise<Row> {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => [] }) as unknown as Response));
  const { container } = render(<App initial={invoices(n)} />);
  const rt = createAgentRuntime({ manifest, confirm: () => true });

  // Task: open the first invoice, rename the client, save. Drive the real app and record what each arm would send the model.
  const A: string[] = []; // modeled policy: a full snapshot at the start and after every action (as browser-MCP tools return)
  const B: string[] = []; // scripted agent: snapshot at start, snapshot after opening, small act results
  const R: string[] = []; // extra read_screen at each snapshot point

  A.push(a11ySnapshot(container));
  B.push(rt.snapshotText()); R.push(rt.readScreen());
  B.push(JSON.stringify(await rt.act('InvoiceList.onOpen@1')));
  A.push(a11ySnapshot(container));
  B.push(rt.snapshotText()); R.push(rt.readScreen());
  B.push(JSON.stringify(await rt.act('InvoiceEditor.handleClientChange', { value: 'Acme Corp' })));
  A.push(a11ySnapshot(container));
  B.push(JSON.stringify(await rt.act('InvoiceEditor.saveInvoice')));
  A.push(a11ySnapshot(container));

  const sum = (xs: string[]) => xs.reduce((a, s) => a + tok(s), 0);
  return { rows: n, armA: sum(A), armB: sum(B), armBplusRead: sum(B) + sum(R) };
}

describe('page data sent to the model for one 3-action task', () => {
  it('measures and writes results', async () => {
    const out: Row[] = [];
    for (const n of [3, 10, 50]) { out.push(await measure(n)); cleanup(); }
    const md = [
      '| invoices on screen | arm A: full snapshot after every action | arm B: controls slice | arm B + read_screen | B vs A | B+read vs A |',
      '| --- | --- | --- | --- | --- | --- |',
      ...out.map((r) => `| ${r.rows} | ${r.armA} | ${r.armB} | ${r.armBplusRead} | ${(r.armA / r.armB).toFixed(1)}x smaller | ${(r.armA / r.armBplusRead).toFixed(1)}x smaller |`),
    ].join('\n');
    console.log('\nEstimated tokens of page data (chars/4):\n' + md + '\n');
    fs.writeFileSync('bench/results.json', JSON.stringify({ unit: 'estimated tokens (chars / 4)', task: 'open first invoice, rename client, save', rows: out }, null, 2) + '\n');
    fs.writeFileSync('bench/results.md', md + '\n');
  });
});
