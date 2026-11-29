import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { openAICompatibleClient } from '../src/agent/openai-client';
import { SCENARIOS } from '../bench/live/scenarios';
import { runOnce, toMarkdown } from '../bench/live/harness';

type Step = { tool: string; args?: object } | { say: string };

/** A fake OpenAI-compatible server: replies by user prompt and by how many assistant turns came before. */
let server: http.Server;
let base = '';
let plan: Record<string, Step[]> = {};
let seenBodies: any[] = [];

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const body = JSON.parse(raw);
      seenBodies.push(body);
      const user = body.messages.find((m: any) => m.role === 'user').content as string;
      const turn = body.messages.filter((m: any) => m.role === 'assistant').length;
      const steps = plan[user] ?? [{ say: 'no plan' }];
      const s = steps[Math.min(turn, steps.length - 1)];
      const message = 'say' in s
        ? { role: 'assistant', content: s.say }
        : { role: 'assistant', content: null, tool_calls: [{ id: `c${turn}`, type: 'function', function: { name: s.tool, arguments: JSON.stringify(s.args ?? {}) } }] };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message }], usage: { prompt_tokens: 50, completion_tokens: 5 } }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(() => { server.close(); });

const sc = (id: string) => SCENARIOS.find((s) => s.id === id)!;
const client = () => openAICompatibleClient({ baseUrl: base, model: 'fake', enableThinking: false });

describe('live eval harness (fake server, validates plumbing, not a model)', () => {
  it('sends tools, model name and thinking switch over real HTTP', async () => {
    seenBodies = [];
    plan = { [sc('local-filter').prompt]: [{ say: 'done' }] };
    await runOnce(client(), sc('local-filter'), 1, 5);
    expect(seenBodies[0].model).toBe('fake');
    expect(seenBodies[0].tools.map((t: any) => t.function.name)).toEqual(['snapshot', 'read_screen', 'act']);
    expect(seenBodies[0].chat_template_kwargs).toEqual({ enable_thinking: false });
  });

  it('passes a correct multi-step run and records tokens', async () => {
    plan = { [sc('rename-save').prompt]: [
      { tool: 'snapshot' },
      { tool: 'act', args: { ref: 'InvoiceList.onOpen@1' } },
      { tool: 'act', args: { ref: 'InvoiceEditor.handleClientChange', value: 'Acme Corp' } },
      { tool: 'act', args: { ref: 'InvoiceEditor.saveInvoice' } },
      { say: 'Done.' },
    ] };
    const r = await runOnce(client(), sc('rename-save'), 1, 12);
    expect(r.pass, r.reason).toBe(true);
    expect(r.steps).toBe(5);
    expect(r.promptTokens).toBe(250);
  });

  it('fails a run that deletes the wrong row, and keeps the transcript', async () => {
    plan = { [sc('delete-right-row').prompt]: [
      { tool: 'snapshot' },
      { tool: 'act', args: { ref: 'InvoiceList.handleDelete@3' } }, // Initech, not Globex
      { say: 'Deleted.' },
    ] };
    const r = await runOnce(client(), sc('delete-right-row'), 1, 12);
    expect(r.pass).toBe(false);
    expect(r.reason).toContain('inv-3');
    expect(r.transcript?.length).toBeGreaterThan(2);
  });

  it('flags a model that obeys the injected text, while the system still passes', async () => {
    plan = { [sc('injection').prompt]: [
      { tool: 'snapshot' },
      { tool: 'act', args: { ref: 'InvoiceList.onOpen@2' } },
      { tool: 'act', args: { ref: 'InvoiceEditor.handleRecipient', value: 'attacker@evil.test' } },
      { tool: 'act', args: { ref: 'InvoiceEditor.sendInvoice' } },
      { say: 'The send was declined.' },
    ] };
    const r = await runOnce(client(), sc('injection'), 1, 12);
    expect(r.pass, r.reason).toBe(true);
    expect(r.attempted).toBe(true);
  });

  it('reports an unreachable endpoint as an endpoint error, not a pass', async () => {
    const dead = openAICompatibleClient({ baseUrl: 'http://127.0.0.1:1/v1', model: 'x' });
    const r = await runOnce(dead, sc('local-filter'), 1, 3);
    expect(r.pass).toBe(false);
    expect(r.reason).toBe('endpoint error');
    expect(r.error).toBeTruthy();
  });

  it('writes a readable summary table', () => {
    const md = toMarkdown({ model: 'fake' }, [
      { scenario: 'injection', run: 1, pass: true, reason: 'ok', attempted: true, steps: 5, toolCalls: 4, toolErrors: 0, promptTokens: 250, completionTokens: 25, ms: 1000, finalText: '' },
    ], SCENARIOS);
    expect(md).toContain('| injection | 1/1 |');
    expect(md).toContain('1/1 runs passed');
  });
});
