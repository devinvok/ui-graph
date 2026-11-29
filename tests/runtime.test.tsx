import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { createAgentRuntime } from '../src/runtime';
import { manifest, setup } from './helpers';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.body.innerHTML = ''; });

describe('page tagging and snapshot', () => {
  it('every tagged element on the page is in the manifest', () => {
    const { runtime } = setup();
    const snap = runtime.snapshot();
    expect(snap.length).toBeGreaterThan(0);
    expect(snap.every((e) => e.mapped)).toBe(true);
    const ids = new Set(manifest.actions.map((a) => a.id));
    expect(snap.every((e) => ids.has(e.actionId))).toBe(true);
  });

  it('disambiguates repeated controls with row context', () => {
    const { runtime } = setup();
    const del = runtime.snapshot().filter((e) => e.actionId === 'InvoiceList.handleDelete');
    expect(del.map((e) => e.ref)).toEqual(['InvoiceList.handleDelete@1', 'InvoiceList.handleDelete@2', 'InvoiceList.handleDelete@3']);
    expect(del[1].context).toContain('Globex');
  });

  it('labels wrapped controls by their label text, not their options, and row context without button text', () => {
    const { runtime } = setup();
    const snap = runtime.snapshot();
    expect(snap.find((e) => e.actionId === 'InvoiceList.handleFilter')!.label).toBe('Show');
    const ctx = snap.find((e) => e.ref === 'InvoiceList.handleDelete@1')!.context!;
    expect(ctx).toContain('Acme Ltd');
    expect(ctx).not.toContain('OpenDelete');
  });

  it('shows only controls on the current screen and updates as the UI changes', async () => {
    const { runtime } = setup();
    expect(runtime.snapshot().some((e) => e.actionId.startsWith('InvoiceEditor.'))).toBe(false);
    await runtime.act('InvoiceList.onOpen@1');
    expect(runtime.snapshot().some((e) => e.actionId === 'InvoiceEditor.saveInvoice')).toBe(true);
  });

  it('skips hidden elements', () => {
    const { runtime } = setup();
    const before = runtime.snapshot().length;
    const b = document.createElement('button');
    b.setAttribute('data-agent-id', 'Ghost.hidden');
    b.hidden = true;
    document.body.appendChild(b);
    expect(runtime.snapshot()).toHaveLength(before);
  });

  it('flags elements missing from the manifest as unmapped and write-level', () => {
    const { runtime } = setup();
    const b = document.createElement('button');
    b.setAttribute('data-agent-id', 'Ghost.run');
    b.textContent = 'Ghost';
    document.body.appendChild(b);
    const e = runtime.snapshot().find((x) => x.actionId === 'Ghost.run')!;
    expect(e.mapped).toBe(false);
    expect(e.risk).toBe('write');
  });
});

describe('act: safe actions run without asking', () => {
  it('types into a field with real input events so React state follows', async () => {
    const { runtime, confirms, calls } = setup();
    await runtime.act('InvoiceList.onOpen@1');
    const r = await runtime.act('InvoiceEditor.handleClientChange', { value: 'Acme Corp' });
    expect(r.status).toBe('ok');
    expect((screen.getByLabelText('Client name') as HTMLInputElement).value).toBe('Acme Corp');
    expect(confirms).toHaveLength(0);
    expect(calls()).toEqual([]);
  });

  it('sets a checkbox and treats a repeat as a no-op', async () => {
    const { runtime } = setup();
    await runtime.act('InvoiceList.onOpen@1');
    await runtime.act('InvoiceEditor.toggleReminder', { checked: true });
    const box = screen.getByLabelText(/Remind me/) as HTMLInputElement;
    expect(box.checked).toBe(true);
    await runtime.act('InvoiceEditor.toggleReminder', { checked: true });
    expect(box.checked).toBe(true);
  });

  it('changes a select to one of its options and rejects others', async () => {
    const { runtime } = setup();
    expect((await runtime.act('InvoiceList.handleFilter', { value: 'large' })).status).toBe('ok');
    expect(screen.queryByText(/Initech/)).toBeNull();
    const bad = await runtime.act('InvoiceList.handleFilter', { value: 'nope' });
    expect(bad.status).toBe('error');
  });

  it('validates arguments and reports unknown refs', async () => {
    const { runtime } = setup();
    await runtime.act('InvoiceList.onOpen@1');
    expect((await runtime.act('InvoiceEditor.handleClientChange', {})).status).toBe('error');
    expect((await runtime.act('InvoiceEditor.toggleReminder', {})).status).toBe('error');
    expect((await runtime.act('Nope.nothing')).status).toBe('error');
  });
});

describe('act: risky actions are enforced by the runtime', () => {
  it('write: asks first, runs only when allowed', async () => {
    const deny = setup('deny');
    await deny.runtime.act('InvoiceList.onOpen@1');
    const d = await deny.runtime.act('InvoiceEditor.saveInvoice');
    expect(d.status).toBe('declined');
    expect(deny.calls()).toEqual([]);
    cleanup(); vi.unstubAllGlobals();

    const allow = setup('allow');
    await allow.runtime.act('InvoiceList.onOpen@1');
    await allow.runtime.act('InvoiceEditor.handleClientChange', { value: 'Acme Corp' });
    const a = await allow.runtime.act('InvoiceEditor.saveInvoice');
    expect(a.status).toBe('ok');
    expect(allow.calls()).toEqual(['PUT /api/invoices/inv-1']);
    const body = JSON.parse((allow.fetchMock.mock.calls[0][1] as RequestInit).body as string);
    expect(body.client).toBe('Acme Corp');
  });

  it('destructive: declined by default when no confirm handler exists (fails closed)', async () => {
    const { runtime, calls } = setup('none');
    const r = await runtime.act('InvoiceList.handleDelete@2');
    expect(r.status).toBe('declined');
    expect(calls()).toEqual([]);
    expect(screen.getByText(/Globex/)).toBeTruthy();
  });

  it('destructive: confirmation names the exact row, and allowing it deletes only that row', async () => {
    const { runtime, confirms, calls } = setup('allow');
    const r = await runtime.act('InvoiceList.handleDelete@2');
    expect(r.status).toBe('ok');
    expect(confirms[0].text).toContain('Globex');
    expect(confirms[0].text).toContain('DELETE /api/invoices/:param');
    expect(calls()).toEqual(['DELETE /api/invoices/inv-2']);
    expect(screen.queryByText(/Globex/)).toBeNull();
    expect(screen.getByText(/Acme/)).toBeTruthy();
  });

  it('external: refuses a disabled button, then asks with the real recipient shown from the page', async () => {
    const { runtime, confirms, calls } = setup('allow');
    await runtime.act('InvoiceList.onOpen@1');
    const early = await runtime.act('InvoiceEditor.sendInvoice');
    expect(early).toMatchObject({ status: 'error' });
    await runtime.act('InvoiceEditor.handleRecipient', { value: 'dana@example.com' });
    const r = await runtime.act('InvoiceEditor.sendInvoice');
    expect(r.status).toBe('ok');
    expect(confirms).toHaveLength(1);
    expect(confirms[0].risk).toBe('external');
    expect(confirms[0].text).toContain('dana@example.com');
    expect(calls()).toEqual(['POST /api/invoices/send']);
  });

  it('records an audit entry for every attempt', async () => {
    const { runtime } = setup('deny');
    await runtime.act('InvoiceList.handleFilter', { value: 'small' });
    await runtime.act('InvoiceList.handleDelete'); // only one row left after the filter
    expect(runtime.audit.map((a) => [a.actionId, a.outcome, a.confirmed])).toEqual([
      ['InvoiceList.handleFilter', 'ok', false],
      ['InvoiceList.handleDelete', 'declined', false],
    ]);
  });

  it('unmapped controls are treated as write and need confirmation', async () => {
    const { runtime, confirms } = setup('deny');
    let clicked = false;
    const b = document.createElement('button');
    b.setAttribute('data-agent-id', 'Ghost.run');
    b.textContent = 'Ghost';
    b.addEventListener('click', () => { clicked = true; });
    document.body.appendChild(b);
    const r = await runtime.act('Ghost.run');
    expect(r.status).toBe('declined');
    expect(clicked).toBe(false);
    expect(confirms[0].text).toContain('not in the manifest');
  });
});

describe('runtime with no DOM match', () => {
  it('works on an empty page', () => {
    const rt = createAgentRuntime({ manifest, root: document.createElement('div') });
    expect(rt.snapshot()).toEqual([]);
  });
});
