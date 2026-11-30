import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extract } from '../src/extractor/extract';
import { classifyRisk } from '../src/extractor/risk';
import type { Manifest } from '../src/spec/types';

let m: Manifest;
const byId = (id: string) => m.actions.find((a) => a.id === id)!;

beforeAll(() => { m = extract(path.resolve('demo-app/src')); });

describe('extractor on the demo app', () => {
  it('finds every handler element once, with unique ids', () => {
    expect(m.actions).toHaveLength(12);
    expect(new Set(m.actions.map((a) => a.id)).size).toBe(12);
  });

  it('classifies risk from traced effects', () => {
    expect(byId('InvoiceList.handleDelete').risk).toBe('destructive');
    expect(byId('InvoiceList.handleDelete').effects).toEqual(['DELETE /api/invoices/:param']);
    expect(byId('InvoiceEditor.saveInvoice').risk).toBe('write');
    expect(byId('InvoiceEditor.saveInvoice').effects).toEqual(['PUT /api/invoices/:param']);
    expect(byId('InvoiceEditor.sendInvoice').risk).toBe('external');
    expect(byId('InvoiceEditor.sendInvoice').effects).toEqual(['POST /api/invoices/send']);
  });

  it('treats local state changes and navigation as safe', () => {
    for (const id of ['InvoiceEditor.handleClientChange', 'InvoiceEditor.toggleReminder', 'ExportButton.onExport']) expect(byId(id).risk).toBe('local');
    for (const id of ['InvoiceList.handleFilter', 'InvoiceList.onOpen', 'SettingsPanel.showBilling']) expect(byId(id).risk).toBe('read');
  });

  it('traces prop callbacks through parent JSX, so a filter is not flagged as unknown', () => {
    expect(byId('InvoiceList.handleFilter').unknownEffects).toBe(false);
    expect(m.unknowns).toEqual([]);
  });

  it('records element kinds and labels', () => {
    expect(byId('InvoiceEditor.toggleReminder').kind).toBe('checkbox');
    expect(byId('InvoiceList.handleFilter').kind).toBe('select');
    expect(byId('InvoiceEditor.saveInvoice').staticLabel).toBe('Save invoice');
  });

  it('requires a confirm template for write, destructive and external actions only', () => {
    for (const a of m.actions) {
      const needs = ['write', 'destructive', 'external'].includes(a.risk);
      expect(!!a.confirm).toBe(needs);
    }
  });

  it('builds a graph with renders, triggers and calls edges', () => {
    const has = (from: string, to: string, type: string) => m.graph.edges.some((e) => e.from === from && e.to === to && e.type === type);
    expect(has('component:App', 'component:InvoiceList', 'renders')).toBe(true);
    expect(has('component:InvoiceEditor', 'action:InvoiceEditor.sendInvoice', 'triggers')).toBe(true);
    expect(has('action:InvoiceEditor.sendInvoice', 'effect:POST /api/invoices/send', 'calls')).toBe(true);
  });
});

describe('extractor on code it cannot fully trace', () => {
  function run(files: Record<string, string>): Manifest {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uig-'));
    for (const [name, src] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), src);
    return extract(dir);
  }

  it('defaults an untraceable prop callback to write and reports it as unknown', () => {
    const out = run({
      'A.tsx': `export function Panel({ onGo }: { onGo: () => void }) { return <button onClick={onGo}>Go</button>; }`,
    });
    expect(out.actions[0].risk).toBe('write');
    expect(out.actions[0].unknownEffects).toBe(true);
    expect(out.unknowns.some((u) => u.reason.includes('no usage found'))).toBe(true);
  });

  it('defaults a handler that calls an unresolved function to write', () => {
    const out = run({
      'A.tsx': `import { mystery } from 'not-installed-lib';\nexport function Panel() { return <button onClick={() => mystery()}>Go</button>; }`,
    });
    expect(out.actions[0].risk).toBe('write');
    expect(out.actions[0].unknownEffects).toBe(true);
  });

  it('numbers duplicate handler names within a component', () => {
    const out = run({
      'A.tsx': `export function Panel() { const go = () => {}; return <div><button onClick={go}>A</button><button onClick={go}>B</button></div>; }`,
    });
    expect(out.actions.map((a) => a.id)).toEqual(['Panel.go', 'Panel.go#2']);
  });

  it('follows fetch through nested helper functions in another file', () => {
    const out = run({
      'api.ts': `export function inner() { return fetch('/api/x', { method: 'PATCH' }); }\nexport function outer() { return inner(); }`,
      'A.tsx': `import { outer } from './api';\nexport function Panel() { return <button onClick={() => outer()}>Go</button>; }`,
    });
    expect(out.actions[0].id).toBe('Panel.outer');
    expect(out.actions[0].effects).toEqual(['PATCH /api/x']);
    expect(out.actions[0].risk).toBe('write');
  });
});

describe('classifyRisk', () => {
  it('never rates unknown effects below write', () => {
    expect(classifyRisk({ handlerName: 'handleClick', effects: [], unknownEffects: true }).risk).toBe('write');
  });
  it('rates outbound-looking endpoints as external, above write', () => {
    expect(classifyRisk({ handlerName: 'go', effects: [{ method: 'POST', url: '/api/notify/user', text: 'POST /api/notify/user' }], unknownEffects: false }).risk).toBe('external');
  });
  it('rates DELETE as destructive', () => {
    expect(classifyRisk({ handlerName: 'go', effects: [{ method: 'DELETE', url: '/api/x', text: 'DELETE /api/x' }], unknownEffects: false }).risk).toBe('destructive');
  });
});

describe('library calls are never silently safe', () => {
  const lib = extract(path.resolve('tests/fixtures/lib-calls'));
  const get = (id: string) => lib.actions.find((a) => a.id === id)!;

  it('treats a member call on an imported library as unknown, so write', () => {
    expect(get('ByMember.startTransition').unknownEffects).toBe(true);
    expect(get('ByMember.startTransition').risk).toBe('write');
  });
  it('treats a function imported from a library as unknown, so write', () => {
    expect(get('ByFunction.createPortal').unknownEffects).toBe(true);
    expect(get('ByFunction.createPortal').risk).toBe('write');
  });
  it('still treats event.preventDefault() and TypeScript built-ins as safe', () => {
    expect(get('Plain.onClick').unknownEffects).toBe(false);
    expect(get('Plain.onClick').risk).toBe('local');
  });
});

describe('patterns from real apps (path aliases, axios, react-query, hooks, redux, router)', () => {
  const real = extract(path.resolve('tests/fixtures/real-patterns'));
  const get = (id: string) => real.actions.find((a) => a.id === id)!;

  it('resolves tsconfig path aliases that come through "extends"', () => {
    expect(get('Remove.handleTap').risk).toBe('destructive'); // only reachable through "@/hooks/useItems" -> "@/api/client"
  });
  it('sees axios verbs, including through axios.create(), and takes the method from the verb', () => {
    expect(get('Remove.handleTap').effects.some((e) => String(e).startsWith('DELETE /items'))).toBe(true);
  });
  it('follows react-query mutate -> hook -> mutationFn -> api, so the risk comes from the effect, not the name', () => {
    expect(get('Remove.handleTap').riskReason).toContain('DELETE');
  });
  it('does not treat URLSearchParams.delete() as an HTTP delete', () => {
    expect(get('Paging.handleClearPage').risk).not.toBe('destructive');
    expect(get('Paging.handleClearPage').risk).not.toBe('write');
  });
  it('does not call a fully traced local handler destructive just because of its name (removeTag)', () => {
    expect(get('Tags.removeTag').risk).toBe('local');
  });
  it('treats a setter returned by one of our own hooks as local when the hook has no effects', () => {
    expect(get('Typing.onChange').risk).toBe('local');
  });
  it('keeps login/logout/register at write even when only client state changes', () => {
    expect(get('Session.handleLogout').risk).toBe('write');
  });
  it('browser storage: auth-looking keys are writes, a literal theme key is local', () => {
    expect(get('Session.dropSession').risk).toBe('write');
    expect(get('Session.toggleTheme').risk).toBe('local');
  });
  it('FOLLOWS BOTH BRANCHES of (cond ? a : b)(x) instead of skipping the call', () => {
    const a = get('Follow.toggle');
    expect(a.risk).toBe('destructive'); // unfollowUser is a DELETE in one branch
    expect(a.effects.map(String).join()).toContain('POST /profiles');
  });
  it('FAILS CLOSED on calls it cannot follow, e.g. fns[0](x)', () => {
    const a = get('Follow.dynamic');
    expect(a.unknownEffects).toBe(true);
    expect(a.risk).not.toBe('local');
    expect(a.risk).not.toBe('read');
  });
  it('redux: dispatching a createSlice action is local, dispatching a createAsyncThunk traces its payload function', () => {
    expect(get('Reduxy.typed').risk).toBe('local');
    expect(get('Reduxy.wipe').risk).toBe('destructive');
  });
  it('react-router submit(..., { method: "delete" }) is a destructive effect', () => {
    expect(get('Routed.handleTrash').risk).toBe('destructive');
  });
  it('Formik: handleChange from the <Formik> render prop is local form state', () => {
    expect(get('ItemModal.handleChange').risk).toBe('local');
  });
  it('form.handleSubmit(onValid) analyses onValid', () => {
    expect(get('Valid.onSubmit').risk).toBe('write');
  });
});
