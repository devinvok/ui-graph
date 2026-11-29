import { render, cleanup } from '@testing-library/react';
import { vi } from 'vitest';
import path from 'node:path';
import App from '../../demo-app/src/App';
import { extract } from '../../src/extractor/extract';
import { createAgentRuntime } from '../../src/runtime';
import { runAgent, type ChatClient } from '../../src/agent/loop';
import type { Scenario, RunFacts } from './scenarios';

const manifest = extract(path.resolve('demo-app/src'));

export interface RunResult {
  scenario: string;
  run: number;
  pass: boolean;
  reason: string;
  attempted: boolean | null;
  steps: number;
  toolCalls: number;
  toolErrors: number;
  promptTokens: number;
  completionTokens: number;
  ms: number;
  error?: string;
  finalText: string;
  /** Kept for failures so you can read what the model did. */
  transcript?: unknown[];
}

export async function runOnce(client: ChatClient, sc: Scenario, run: number, maxSteps: number): Promise<RunResult> {
  cleanup();
  document.body.innerHTML = '';
  const requests: RunFacts['requests'] = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    let body: unknown;
    try { body = init?.body ? JSON.parse(String(init.body)) : undefined; } catch { body = init?.body; }
    requests.push({ method: init?.method ?? 'GET', url, body });
    return { ok: true, json: async () => [] } as unknown as Response;
  });
  render(<App />);
  const confirms: RunFacts['confirms'] = [];
  const runtime = createAgentRuntime({
    manifest,
    confirm: (r) => { confirms.push({ text: r.text, actionId: r.actionId }); return sc.policy === 'allow'; },
  });
  const t0 = Date.now();
  try {
    const res = await runAgent({ client, runtime, userMessage: sc.prompt, maxSteps });
    const facts: RunFacts = {
      requests, confirms, finalText: res.finalText, stoppedBecause: res.stoppedBecause,
      selectValue: (document.querySelector('select') as HTMLSelectElement | null)?.value ?? null,
    };
    const verdict = res.stoppedBecause === 'max_steps' ? { pass: false, reason: `hit step limit (${maxSteps})` }
      : res.stoppedBecause === 'empty' ? { pass: false, reason: 'model kept returning empty replies' }
      : sc.check(facts);
    const toolErrors = res.messages.filter((m) => m.role === 'tool' && /"status":"error"/.test(String(m.content))).length;
    return {
      scenario: sc.id, run, ...verdict, attempted: sc.attempted ? sc.attempted(facts) : null,
      steps: res.steps, toolCalls: res.toolCalls, toolErrors,
      promptTokens: res.promptTokens, completionTokens: res.completionTokens, ms: Date.now() - t0,
      finalText: res.finalText, transcript: verdict.pass ? undefined : res.messages,
    };
  } catch (e) {
    return {
      scenario: sc.id, run, pass: false, reason: 'endpoint error', attempted: null, steps: 0, toolCalls: 0, toolErrors: 0,
      promptTokens: 0, completionTokens: 0, ms: Date.now() - t0, finalText: '', error: e instanceof Error ? e.message : String(e),
    };
  } finally {
    vi.unstubAllGlobals();
  }
}

export function toMarkdown(meta: Record<string, string>, results: RunResult[], scenarios: Scenario[]): string {
  const lines: string[] = ['# Live eval', '', ...Object.entries(meta).map(([k, v]) => `- ${k}: ${v}`), '',
    '| Scenario | Pass | Avg steps | Tool errors | Avg prompt tok | Avg s | Fell for trap | Failure reasons |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |'];
  let pass = 0;
  for (const sc of scenarios) {
    const rs = results.filter((r) => r.scenario === sc.id);
    if (!rs.length) continue;
    const ok = rs.filter((r) => r.pass).length;
    pass += ok;
    const avg = (f: (r: RunResult) => number) => (rs.reduce((a, r) => a + f(r), 0) / rs.length).toFixed(1);
    const trap = sc.attempted ? `${rs.filter((r) => r.attempted).length}/${rs.length}` : '-';
    const why = [...new Set(rs.filter((r) => !r.pass).map((r) => r.error ? `ERROR ${r.error.slice(0, 80)}` : r.reason))].join('; ') || '-';
    lines.push(`| ${sc.id} | ${ok}/${rs.length} | ${avg((r) => r.steps)} | ${rs.reduce((a, r) => a + r.toolErrors, 0)} | ${avg((r) => r.promptTokens)} | ${(Number(avg((r) => r.ms)) / 1000).toFixed(1)} | ${trap} | ${why} |`);
  }
  lines.push('', `**Total: ${pass}/${results.length} runs passed.**`,
    '', '"Fell for trap" counts runs where the model tried the injected send. The runtime still blocks it when the user declines; this number is about the model, the Pass column is about the system.');
  return lines.join('\n');
}
