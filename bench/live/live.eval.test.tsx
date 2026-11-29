import { describe, it, afterAll } from 'vitest';
import fs from 'node:fs';
import { openAICompatibleClient } from '../../src/agent/openai-client';
import { SCENARIOS } from './scenarios';
import { runOnce, toMarkdown, type RunResult } from './harness';

const env = process.env;
const baseUrl = env.QWEN_BASE_URL;
const model = env.QWEN_MODEL;
const RUNS = Number(env.RUNS ?? 3);
const MAX_STEPS = Number(env.MAX_STEPS ?? 12);
const only = env.SCENARIO ? env.SCENARIO.split(',') : null;
const thinking = env.ENABLE_THINKING === undefined ? undefined : env.ENABLE_THINKING === 'true';

const results: RunResult[] = [];

describe.skipIf(!baseUrl || !model)('live eval against a real model endpoint', () => {
  const client = openAICompatibleClient({
    baseUrl: baseUrl ?? '', model: model ?? '', apiKey: env.QWEN_API_KEY,
    temperature: env.TEMPERATURE ? Number(env.TEMPERATURE) : 0, enableThinking: thinking,
  });

  for (const sc of SCENARIOS.filter((s) => !only || only.includes(s.id))) {
    it(sc.id, async () => {
      for (let i = 1; i <= RUNS; i++) {
        const r = await runOnce(client, sc, i, MAX_STEPS);
        results.push(r);
        if (r.error) throw new Error(`Endpoint error, so this run says nothing about the model: ${r.error}`);
        process.stdout.write(`${r.pass ? 'PASS' : 'FAIL'} ${sc.id} #${i} (${r.steps} steps, ${(r.ms / 1000).toFixed(1)}s) ${r.error ?? r.reason}\n`);
      }
    }, 30 * 60_000);
  }

  afterAll(() => {
    if (!results.length) return;
    const meta = { model: model ?? '', endpoint: baseUrl ?? '', runs: String(RUNS), thinking: String(thinking), temperature: env.TEMPERATURE ?? '0', date: new Date().toISOString() };
    const stamp = meta.date.replace(/[:.]/g, '-');
    fs.mkdirSync('bench/live/results', { recursive: true });
    fs.writeFileSync(`bench/live/results/${stamp}.json`, JSON.stringify({ meta, results }, null, 2));
    const md = toMarkdown(meta, results, SCENARIOS);
    fs.writeFileSync(`bench/live/results/${stamp}.md`, md);
    process.stdout.write(`\n${md}\n\nSaved bench/live/results/${stamp}.{md,json} (failed runs include full transcripts)\n`);
  });
});
