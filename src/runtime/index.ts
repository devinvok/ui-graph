import { AGENT_ID_ATTR, CONFIRM_RISKS, type Manifest, type ManifestAction, type Risk } from '../spec/types';

export interface ConfirmRequest {
  ref: string;
  actionId: string;
  label: string;
  risk: Risk;
  /** Built by the runtime from the manifest template and the real pending arguments. Never model-written. */
  text: string;
  args: ActArgs;
  effects: string[];
}

export interface ActArgs { value?: string; checked?: boolean }

export type ActResult =
  | { status: 'ok'; ref: string }
  | { status: 'declined'; ref: string }
  | { status: 'error'; ref: string; error: string };

export interface AuditEntry { ref: string; actionId: string; risk: Risk; outcome: 'ok' | 'declined' | 'error'; confirmed: boolean; detail?: string }

export interface SnapshotEntry {
  ref: string;
  actionId: string;
  kind: string;
  label: string;
  context?: string;
  value?: string;
  checked?: boolean;
  options?: string[];
  enabled: boolean;
  risk: Risk;
  mapped: boolean;
}

export interface RuntimeOptions {
  manifest: Manifest;
  root?: ParentNode;
  /** Return true to allow. If omitted, risky actions are declined (fail closed). */
  confirm?: (req: ConfirmRequest) => Promise<boolean> | boolean;
  /** Called for every act() attempt, including declined ones. */
  onAudit?: (e: AuditEntry) => void;
}

const MAX_LABEL = 80;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

function isHidden(el: Element): boolean {
  for (let n: Element | null = el; n; n = n.parentElement) {
    if ((n as HTMLElement).hidden) return true;
    if (n.getAttribute('aria-hidden') === 'true') return true;
    const style = (n.ownerDocument.defaultView ?? window).getComputedStyle(n);
    if (style.display === 'none' || style.visibility === 'hidden') return true;
  }
  return false;
}

/** Text of an element without its controls (buttons, fields, options), words joined by spaces. */
function textWithoutControls(el: Element): string {
  const clone = el.cloneNode(true) as Element;
  clone.querySelectorAll('button, select, input, textarea, script, style').forEach((n) => n.remove());
  const doc = el.ownerDocument;
  const walker = doc.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
  const parts: string[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const t = norm(n.textContent);
    if (t) parts.push(t);
  }
  return parts.join(' ');
}

function labelOf(el: Element): string {
  const aria = norm(el.getAttribute('aria-label'));
  if (aria) return aria;
  const id = el.getAttribute('id');
  if (id) {
    const l = Array.from(el.ownerDocument.querySelectorAll('label')).find((x) => x.htmlFor === id);
    if (l) return textWithoutControls(l);
  }
  const wrap = el.closest('label');
  if (wrap) {
    const t = textWithoutControls(wrap);
    if (t) return t;
  }
  const ph = norm(el.getAttribute('placeholder'));
  if (ph) return ph;
  const text = norm(el.textContent);
  if (text && !(el instanceof HTMLSelectElement)) return text;
  return norm(el.getAttribute('title')) || norm(el.getAttribute('name')) || '(unlabeled)';
}

function contextOf(el: Element): string | undefined {
  const row = el.closest('[data-agent-row], li, tr');
  if (!row) return undefined;
  const t = textWithoutControls(row);
  return t ? clip(t, 60) : undefined;
}

/** Visible editable fields in the same section or form, shown in confirmations so the person sees the real values. */
function fieldsOf(el: Element): string {
  const scope = el.closest('[data-agent-scope], form, section');
  if (!scope) return '';
  const parts: string[] = [];
  for (const f of Array.from(scope.querySelectorAll('input, select, textarea'))) {
    if (isHidden(f)) continue;
    const input = f as HTMLInputElement;
    if (input.type === 'password' || input.type === 'hidden') continue;
    const label = clip(labelOf(f), 40);
    if (input.type === 'checkbox') parts.push(`${label}=${input.checked}`);
    else parts.push(`${label}="${clip(input.value, 60)}"`);
  }
  return parts.length ? ` Fields: ${parts.join(', ')}.` : '';
}

function kindOf(el: Element): string {
  if (el instanceof HTMLSelectElement) return 'select';
  if (el instanceof HTMLTextAreaElement) return 'textarea';
  if (el instanceof HTMLInputElement) return el.type === 'checkbox' ? 'checkbox' : 'input';
  if (el instanceof HTMLButtonElement) return 'button';
  if (el instanceof HTMLFormElement) return 'form';
  return 'other';
}

export function createAgentRuntime(opts: RuntimeOptions) {
  const { manifest } = opts;
  const root = opts.root ?? document;
  const byId = new Map<string, ManifestAction>(manifest.actions.map((a) => [a.id, a]));
  const audit: AuditEntry[] = [];

  function tagged(): { ref: string; el: Element; actionId: string }[] {
    const els = Array.from(root.querySelectorAll(`[${AGENT_ID_ATTR}]`)).filter((e) => !isHidden(e));
    const counts = new Map<string, number>();
    for (const e of els) counts.set(e.getAttribute(AGENT_ID_ATTR)!, (counts.get(e.getAttribute(AGENT_ID_ATTR)!) ?? 0) + 1);
    const seen = new Map<string, number>();
    return els.map((el) => {
      const actionId = el.getAttribute(AGENT_ID_ATTR)!;
      const n = (seen.get(actionId) ?? 0) + 1;
      seen.set(actionId, n);
      return { ref: counts.get(actionId)! > 1 ? `${actionId}@${n}` : actionId, el, actionId };
    });
  }

  function snapshot(): SnapshotEntry[] {
    return tagged().map(({ ref, el, actionId }) => {
      const a = byId.get(actionId);
      const kind = kindOf(el);
      const entry: SnapshotEntry = {
        ref, actionId, kind,
        label: clip(labelOf(el), MAX_LABEL),
        enabled: !(el as HTMLButtonElement).disabled,
        // Elements the manifest does not know are treated as write-level, never silently safe.
        risk: a?.risk ?? 'write',
        mapped: !!a,
      };
      const ctx = contextOf(el);
      if (ctx && kind === 'button') entry.context = ctx;
      if (kind === 'input' || kind === 'textarea') entry.value = (el as HTMLInputElement).value;
      if (kind === 'checkbox') entry.checked = (el as HTMLInputElement).checked;
      if (kind === 'select') {
        const s = el as HTMLSelectElement;
        entry.value = s.value;
        entry.options = Array.from(s.options).map((o) => o.value);
      }
      return entry;
    });
  }

  /** Compact text form for the model. */
  function snapshotText(entries: SnapshotEntry[] = snapshot()): string {
    return entries.map((e) => {
      const parts = [`[${e.ref}] ${e.kind} "${e.label}"`];
      if (e.context) parts.push(`row="${e.context}"`);
      if (e.value !== undefined) parts.push(`value="${clip(e.value, 40)}"`);
      if (e.checked !== undefined) parts.push(`checked=${e.checked}`);
      if (e.options) parts.push(`options=${e.options.join('|')}`);
      if (!e.enabled) parts.push('disabled');
      if (e.risk !== 'read' && e.risk !== 'local') parts.push(`risk=${e.risk}`);
      if (!e.mapped) parts.push('unmapped');
      return parts.join(' ');
    }).join('\n');
  }

  function confirmText(a: ManifestAction | undefined, label: string, ctx: string | undefined, args: ActArgs, fields: string): string {
    const tpl = a?.confirm ?? 'Run "{label}"{context}? This action is not in the manifest.{args}{fields}';
    const argText = args.value !== undefined ? ` Value: "${clip(args.value, 80)}".` : args.checked !== undefined ? ` Set to: ${args.checked}.` : '';
    return tpl
      .replaceAll('{label}', label)
      .replaceAll('{context}', ctx ? ` (${ctx})` : '')
      .replaceAll('{effects}', a && a.effects.length ? a.effects.join(', ') : 'unknown')
      .replaceAll('{args}', argText)
      .replaceAll('{fields}', fields);
  }

  const log = (e: AuditEntry) => { audit.push(e); opts.onAudit?.(e); };

  async function act(ref: string, args: ActArgs = {}): Promise<ActResult> {
    const target = tagged().find((t) => t.ref === ref);
    if (!target) return { status: 'error', ref, error: `no visible element with ref "${ref}"; call snapshot` };
    const { el, actionId } = target;
    const a = byId.get(actionId);
    const risk: Risk = a?.risk ?? 'write';
    const kind = kindOf(el);
    const label = clip(labelOf(el), MAX_LABEL);

    if ((el as HTMLButtonElement).disabled) {
      log({ ref, actionId, risk, outcome: 'error', confirmed: false, detail: 'disabled' });
      return { status: 'error', ref, error: 'element is disabled' };
    }
    if ((kind === 'input' || kind === 'textarea' || kind === 'select') && typeof args.value !== 'string') {
      return { status: 'error', ref, error: `${kind} needs args.value (string)` };
    }
    if (kind === 'checkbox' && typeof args.checked !== 'boolean') {
      return { status: 'error', ref, error: 'checkbox needs args.checked (boolean)' };
    }

    // Skip confirmation when the change would be a no-op (e.g. checkbox already in that state).
    const noop = kind === 'checkbox' && (el as HTMLInputElement).checked === args.checked;
    let confirmed = false;
    if (CONFIRM_RISKS.has(risk) && !noop) {
      const text = confirmText(a, label, contextOf(el), args, fieldsOf(el));
      const ok = opts.confirm ? await opts.confirm({ ref, actionId, label, risk, text, args, effects: a?.effects ?? [] }) : false;
      if (!ok) {
        log({ ref, actionId, risk, outcome: 'declined', confirmed: false });
        return { status: 'declined', ref };
      }
      confirmed = true;
    }

    try {
      perform(el, kind, args);
      await new Promise((r) => setTimeout(r, 0)); // let React flush
      log({ ref, actionId, risk, outcome: 'ok', confirmed });
      return { status: 'ok', ref };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      log({ ref, actionId, risk, outcome: 'error', confirmed, detail });
      return { status: 'error', ref, error: detail };
    }
  }

  /** Visible text on the page, for reading data the controls do not show. Clipped. */
  function readScreen(maxChars = 2000): string {
    const doc = (root as Document).ownerDocument ?? (root as Document);
    const walker = doc.createTreeWalker(root as Node, NodeFilter.SHOW_TEXT);
    const out: string[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const parent = n.parentElement;
      if (!parent || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(parent.tagName) || isHidden(parent)) continue;
      const t = norm(n.textContent);
      if (t) out.push(t);
    }
    return clip(out.join(' | '), maxChars);
  }

  return { snapshot, snapshotText, readScreen, act, audit, manifest };
}

export type AgentRuntime = ReturnType<typeof createAgentRuntime>;

/** Real DOM events, so the app's own handlers and validation run exactly as for a person. */
function perform(el: Element, kind: string, args: ActArgs): void {
  const win = el.ownerDocument.defaultView!;
  if (kind === 'input' || kind === 'textarea') {
    const proto = kind === 'input' ? win.HTMLInputElement.prototype : win.HTMLTextAreaElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, args.value);
    el.dispatchEvent(new win.Event('input', { bubbles: true }));
    return;
  }
  if (kind === 'select') {
    const s = el as HTMLSelectElement;
    if (!Array.from(s.options).some((o) => o.value === args.value)) throw new Error(`"${args.value}" is not one of: ${Array.from(s.options).map((o) => o.value).join(', ')}`);
    Object.getOwnPropertyDescriptor(win.HTMLSelectElement.prototype, 'value')!.set!.call(s, args.value);
    s.dispatchEvent(new win.Event('change', { bubbles: true }));
    return;
  }
  if (kind === 'checkbox') {
    const c = el as HTMLInputElement;
    if (c.checked !== args.checked) c.click();
    return;
  }
  (el as HTMLElement).click();
}
