/**
 * Approximation of a Playwright-MCP-style accessibility snapshot (YAML-like text tree of roles,
 * names and refs). It is NOT the real Playwright output; it is a stand-in so snapshot sizes can be
 * compared without a browser.
 */
const norm = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim();

function visible(el: Element): boolean {
  for (let n: Element | null = el; n; n = n.parentElement) {
    if ((n as HTMLElement).hidden || n.getAttribute('aria-hidden') === 'true') return false;
  }
  return true;
}

function role(el: Element): string | undefined {
  const t = el.tagName.toLowerCase();
  if (el.getAttribute('role')) return el.getAttribute('role')!;
  if (/^h[1-6]$/.test(t)) return 'heading';
  switch (t) {
    case 'button': return 'button';
    case 'select': return 'combobox';
    case 'option': return 'option';
    case 'textarea': return 'textbox';
    case 'ul': return 'list';
    case 'li': return 'listitem';
    case 'section': return 'region';
    case 'main': return 'main';
    case 'label': return undefined;
    case 'input': return (el as HTMLInputElement).type === 'checkbox' ? 'checkbox' : 'textbox';
    default: return undefined;
  }
}

function nameOf(el: Element, r: string): string {
  const aria = norm(el.getAttribute('aria-label'));
  if (aria) return aria;
  if (r === 'textbox' || r === 'checkbox' || r === 'combobox') {
    const wrap = el.closest('label');
    if (wrap) return norm(Array.from(wrap.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' '));
    return norm(el.getAttribute('placeholder'));
  }
  if (r === 'button' || r === 'heading' || r === 'option') return norm(el.textContent);
  return '';
}

export function a11ySnapshot(root: Element): string {
  const lines: string[] = [];
  let ref = 0;
  const walk = (node: Node, depth: number) => {
    if (node.nodeType === 3) {
      const t = norm(node.textContent);
      if (t) lines.push(`${'  '.repeat(depth)}- text: ${t}`);
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as Element;
    if (!visible(el)) return;
    const r = role(el);
    if (!r) { el.childNodes.forEach((c) => walk(c, depth)); return; }
    const name = nameOf(el, r);
    const interactive = ['button', 'textbox', 'checkbox', 'combobox', 'option'].includes(r);
    const attrs: string[] = [];
    if (r === 'heading') attrs.push(`[level=${el.tagName[1]}]`);
    if (r === 'checkbox' && (el as HTMLInputElement).checked) attrs.push('[checked]');
    if ((el as HTMLButtonElement).disabled) attrs.push('[disabled]');
    if (interactive) attrs.push(`[ref=e${++ref}]`);
    let head = `${'  '.repeat(depth)}- ${r}${name ? ` "${name}"` : ''}${attrs.length ? ' ' + attrs.join(' ') : ''}`;
    if (r === 'textbox') head += `: ${(el as HTMLInputElement).value}`;
    const hasKids = el.childNodes.length > 0 && r !== 'button' && r !== 'heading' && r !== 'option' && r !== 'textbox' && r !== 'checkbox';
    lines.push(head + (hasKids ? ':' : ''));
    if (hasKids) el.childNodes.forEach((c) => walk(c, depth + 1));
  };
  walk(root, 0);
  return lines.join('\n');
}
