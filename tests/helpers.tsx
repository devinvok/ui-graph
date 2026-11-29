import path from 'node:path';
import { vi } from 'vitest';
import { render } from '@testing-library/react';
import App from '../demo-app/src/App';
import { extract } from '../src/extractor/extract';
import { createAgentRuntime, type ConfirmRequest } from '../src/runtime';

export const manifest = extract(path.resolve('demo-app/src'));

export interface Setup {
  runtime: ReturnType<typeof createAgentRuntime>;
  fetchMock: ReturnType<typeof vi.fn<(input: string, init?: RequestInit) => Promise<Response>>>;
  confirms: ConfirmRequest[];
  calls: () => string[];
}

/** Render the demo app with a recording fetch and a confirm policy. */
export function setup(policy: 'allow' | 'deny' | 'none' = 'allow'): Setup {
  const fetchMock = vi.fn(async (_input: string, _init?: RequestInit) => ({ ok: true, json: async () => [] }) as unknown as Response);
  vi.stubGlobal('fetch', fetchMock);
  render(<App />);
  const confirms: ConfirmRequest[] = [];
  const runtime = createAgentRuntime({
    manifest,
    ...(policy === 'none' ? {} : { confirm: (r: ConfirmRequest) => { confirms.push(r); return policy === 'allow'; } }),
  });
  const calls = () => fetchMock.mock.calls.map((c) => `${c[1]?.method ?? 'GET'} ${c[0]}`);
  return { runtime, fetchMock, confirms, calls };
}
