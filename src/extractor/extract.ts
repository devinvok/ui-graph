import path from 'node:path';
import {
  Project, SyntaxKind, Node, ts,
  type SourceFile, type JsxOpeningElement, type JsxSelfClosingElement, type Identifier,
  type CallExpression,
} from 'ts-morph';
import {
  EVENT_ATTRS, IdAllocator,
  type Manifest, type ManifestAction, type GraphNode, type GraphEdge, type ElementKind, type Risk,
} from '../spec/types';
import { classifyRisk } from './risk';

type Effect = { method?: string; url?: string; text: string };
type JsxEl = JsxOpeningElement | JsxSelfClosingElement;

const isComponentName = (n: string | undefined): n is string => !!n && /^[A-Z]/.test(n);

/** Name of a function node if it is a function component (capitalized function). */
function fnComponentName(fn: Node): string | undefined {
  if (Node.isFunctionDeclaration(fn)) return isComponentName(fn.getName()) ? fn.getName() : undefined;
  if (Node.isArrowFunction(fn) || Node.isFunctionExpression(fn)) {
    const p = fn.getParent();
    if (p && Node.isVariableDeclaration(p) && isComponentName(p.getName())) return p.getName();
  }
  return undefined;
}

/** Name of the nearest enclosing function component, if any. Mirrors the Babel plugin. */
export function ownerComponent(node: Node): string | undefined {
  for (let cur: Node | undefined = node.getParent(); cur; cur = cur.getParent()) {
    const n = fnComponentName(cur);
    if (n) return n;
  }
  return undefined;
}

function strLit(n: Node | undefined): string | undefined {
  if (!n) return undefined;
  if (Node.isStringLiteral(n) || Node.isNoSubstitutionTemplateLiteral(n)) return n.getLiteralText();
  if (Node.isTemplateExpression(n)) {
    let s = n.getHead().getLiteralText();
    for (const span of n.getTemplateSpans()) s += ':param' + span.getLiteral().getLiteralText();
    return s;
  }
  return undefined;
}

function attrValue(el: JsxEl, name: string): string | undefined {
  const a = el.getAttribute(name);
  if (!a || !Node.isJsxAttribute(a)) return undefined;
  const init = a.getInitializer();
  if (!init) return undefined;
  if (Node.isStringLiteral(init)) return init.getLiteralText();
  if (Node.isJsxExpression(init)) return strLit(init.getExpression());
  return undefined;
}

function elementKind(tag: string, el: JsxEl): ElementKind {
  switch (tag) {
    case 'button': return 'button';
    case 'select': return 'select';
    case 'textarea': return 'textarea';
    case 'form': return 'form';
    case 'input': return attrValue(el, 'type') === 'checkbox' ? 'checkbox' : 'input';
    default: return 'other';
  }
}

function staticLabelOf(el: JsxEl): string | undefined {
  const aria = attrValue(el, 'aria-label');
  if (aria) return aria;
  const ph = attrValue(el, 'placeholder');
  if (ph) return ph;
  if (Node.isJsxOpeningElement(el)) {
    const parent = el.getParent();
    if (Node.isJsxElement(parent)) {
      const text = parent.getJsxChildren().filter(Node.isJsxText).map((t) => t.getText().trim()).join(' ').trim();
      if (text) return text;
    }
  }
  return undefined;
}

// ---------------------------------------------------------------- effect tracing

interface Ctx {
  files: SourceFile[];
  visited: Set<Node>;
  visitedProps: Set<string>;
  effects: Effect[];
  unknowns: string[];
}

const BUILTIN_ROOTS = new Set(['console', 'JSON', 'Math', 'Object', 'Array', 'Number', 'String', 'Boolean', 'Date', 'Promise', 'window', 'document', 'URL']);
const BUILTIN_FNS = new Set(['parseInt', 'parseFloat', 'String', 'Number', 'Boolean', 'isNaN', 'alert', 'confirm', 'setTimeout', 'clearTimeout', 'structuredClone']);

function resolveDeclarations(id: Identifier): Node[] {
  let sym = id.getSymbol();
  if (!sym) return [];
  const aliased = sym.getAliasedSymbol();
  if (aliased) sym = aliased;
  return sym.getDeclarations();
}

function isInLib(n: Node): boolean {
  const sf = n.getSourceFile();
  return sf.isFromExternalLibrary() || sf.isDeclarationFile() || sf.getFilePath().includes('/node_modules/');
}

function isTsLib(n: Node): boolean {
  return /[\\/]typescript[\\/]lib[\\/]/.test(n.getSourceFile().getFilePath());
}

function isImportedIdentifier(id: Identifier): boolean {
  return (id.getSymbol()?.getDeclarations() ?? []).some((d) => Node.isImportSpecifier(d) || Node.isImportClause(d) || Node.isNamespaceImport(d));
}

function functionBodyOf(decl: Node): Node | undefined {
  if (Node.isFunctionDeclaration(decl)) return decl;
  if (Node.isVariableDeclaration(decl)) {
    const init = decl.getInitializer();
    if (init && (Node.isArrowFunction(init) || Node.isFunctionExpression(init))) return init;
  }
  return undefined;
}

/** If this declaration is a prop of a function component, say which component and prop. */
function propRefOfDecl(decl: Node, accessed?: string): { owner: string; prop: string } | undefined {
  const bind = Node.isBindingElement(decl) ? decl : undefined;
  const param = bind ? bind.getFirstAncestorByKind(SyntaxKind.Parameter) : Node.isParameterDeclaration(decl) ? decl : undefined;
  if (!param) return undefined;
  const fn = param.getParent();
  const owner = fn ? fnComponentName(fn) : undefined;
  if (!owner) return undefined;
  const prop = bind ? (bind.getPropertyNameNode()?.getText() ?? bind.getName()) : accessed;
  return prop ? { owner, prop } : undefined;
}

function fetchEffect(call: CallExpression): Effect {
  const [urlArg, optsArg] = call.getArguments();
  const url = strLit(urlArg) ?? '(dynamic url)';
  let method = 'GET';
  if (optsArg && Node.isObjectLiteralExpression(optsArg)) {
    const m = optsArg.getProperty('method');
    if (m && Node.isPropertyAssignment(m)) method = (strLit(m.getInitializer()) ?? 'GET').toUpperCase();
  }
  return { method, url, text: `${method} ${url}` };
}

/** Follow a prop callback to the expressions parents pass for it (e.g. <List onOpen={setOpenId} />). */
function traceProp(owner: string, prop: string, ctx: Ctx, depth: number): void {
  const key = `${owner}.${prop}`;
  if (ctx.visitedProps.has(key) || depth > 4) return;
  ctx.visitedProps.add(key);
  let found = 0;
  for (const sf of ctx.files) {
    for (const n of sf.getDescendants()) {
      if (!(Node.isJsxOpeningElement(n) || Node.isJsxSelfClosingElement(n))) continue;
      if (n.getTagNameNode().getText() !== owner) continue;
      const a = n.getAttribute(prop);
      if (!a || !Node.isJsxAttribute(a)) continue;
      const init = a.getInitializer();
      const expr = init && Node.isJsxExpression(init) ? init.getExpression() : undefined;
      found++;
      if (expr) analyzeExpr(expr, ctx, depth + 1);
      else ctx.unknowns.push(`prop ${key} has no expression`);
    }
  }
  if (found === 0) ctx.unknowns.push(`prop callback ${key}: no usage found`);
}

/** Collect the effects of calling whatever this expression refers to. */
function analyzeExpr(expr: Node, ctx: Ctx, depth: number): void {
  if (depth > 6) return;
  if (Node.isArrowFunction(expr) || Node.isFunctionExpression(expr)) { scanFunction(expr, ctx, depth); return; }
  if (Node.isIdentifier(expr)) {
    const name = expr.getText();
    if (/^set[A-Z]/.test(name) || BUILTIN_FNS.has(name)) return;
    const decls = resolveDeclarations(expr);
    if (decls.length === 0) { ctx.unknowns.push(`unresolved ${name}`); return; }
    const pr = decls.map((d) => propRefOfDecl(d)).find((x) => !!x);
    if (pr) { traceProp(pr.owner, pr.prop, ctx, depth); return; }
    const bodies = decls.map(functionBodyOf).filter((b): b is Node => !!b && !isInLib(b));
    if (bodies.length) { bodies.forEach((b) => scanFunction(b, ctx, depth)); return; }
    // TypeScript's own lib (parseInt, Number, ...) is safe; any other library function is not traced.
    if (decls.every(isTsLib)) return;
    ctx.unknowns.push(`untraced ${isInLib(decls[0]) ? 'library ' : ''}call ${name}()`);
    return;
  }
  if (Node.isPropertyAccessExpression(expr)) {
    let root: Node = expr;
    while (Node.isPropertyAccessExpression(root)) root = root.getExpression();
    if (!Node.isIdentifier(root)) return;
    if (BUILTIN_ROOTS.has(root.getText())) return;
    const decls = resolveDeclarations(root);
    const pr = decls.map((d) => propRefOfDecl(d, expr.getName())).find((x) => !!x);
    if (pr) { traceProp(pr.owner, pr.prop, ctx, depth); return; }
    if (isImportedIdentifier(root)) {
      // e.g. api.save() or axios.delete(): follow it into the project if we can, otherwise it is unknown
      let sym = expr.getNameNode().getSymbol();
      const aliased = sym?.getAliasedSymbol();
      if (aliased) sym = aliased;
      const bodies = (sym?.getDeclarations() ?? []).map(functionBodyOf).filter((b): b is Node => !!b && !isInLib(b));
      if (bodies.length) bodies.forEach((b) => scanFunction(b, ctx, depth));
      else ctx.unknowns.push(`untraced library call ${expr.getText()}()`);
    }
    // calls on local values (e.g. event.preventDefault()) are not traced
    return;
  }
  ctx.unknowns.push('expression not analyzable');
}

function scanFunction(fn: Node, ctx: Ctx, depth: number): void {
  if (ctx.visited.has(fn) || depth > 6) return;
  ctx.visited.add(fn);
  for (const call of fn.getDescendantsOfKind(SyntaxKind.CallExpression)) {
    const callee = call.getExpression();
    if (Node.isIdentifier(callee)) {
      const name = callee.getText();
      if (name === 'fetch') { ctx.effects.push(fetchEffect(call)); continue; }
      if (name === 'navigate' || name === 'navigateTo') { ctx.effects.push({ text: `navigate ${strLit(call.getArguments()[0]) ?? ''}`.trim() }); continue; }
      analyzeExpr(callee, ctx, depth + 1);
    } else if (Node.isPropertyAccessExpression(callee)) {
      analyzeExpr(callee, ctx, depth + 1);
    }
  }
}

/** For `() => doThing(x)` style handlers, name the action after the called function. */
function inlineHandlerName(fn: Node): string | undefined {
  if (!Node.isArrowFunction(fn) && !Node.isFunctionExpression(fn)) return undefined;
  let body: Node | undefined = fn.getBody();
  if (body && Node.isBlock(body)) {
    const stmts = body.getStatements();
    if (stmts.length !== 1) return undefined;
    const st = stmts[0];
    body = Node.isExpressionStatement(st) ? st.getExpression() : Node.isReturnStatement(st) ? st.getExpression() : undefined;
  }
  while (body && Node.isAwaitExpression(body)) body = body.getExpression();
  if (body && Node.isCallExpression(body)) {
    const callee = body.getExpression();
    if (Node.isIdentifier(callee)) return callee.getText();
    if (Node.isPropertyAccessExpression(callee)) return callee.getName();
  }
  return undefined;
}

// ---------------------------------------------------------------- text helpers

function describe(kind: ElementKind, label: string, handler: string, effects: Effect[]): string {
  const verb =
    kind === 'button' ? `Click "${label}"` :
    kind === 'checkbox' ? `Toggle "${label}"` :
    kind === 'select' ? `Choose an option in "${label}"` :
    kind === 'form' ? `Submit "${label}"` :
    `Edit "${label}"`;
  const eff = effects.length ? ` Calls ${effects.map((e) => e.text).join(', ')}.` : '';
  return `${verb} (runs ${handler}).${eff}`;
}

function humanize(s: string): string {
  return s.replace(/^handle/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

function confirmTemplate(risk: Risk): string | undefined {
  switch (risk) {
    case 'write': return 'Run "{label}"{context}? Effects: {effects}.{args}{fields}';
    case 'destructive': return '"{label}"{context} is destructive and may not be undoable. Effects: {effects}. Proceed?{args}';
    case 'external': return '"{label}"{context} sends something outside this app. Effects: {effects}.{args}{fields} Send it?';
    default: return undefined;
  }
}

// ---------------------------------------------------------------- main

export function extract(dir: string): Manifest {
  const project = new Project({
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, strict: true, target: ts.ScriptTarget.ES2022, moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext },
    skipAddingFilesFromTsConfig: true,
  });
  project.addSourceFilesAtPaths([`${dir}/**/*.ts`, `${dir}/**/*.tsx`]);
  const files = project.getSourceFiles().filter((f) => !f.isDeclarationFile()).sort((a, b) => a.getFilePath().localeCompare(b.getFilePath()));

  const actions: ManifestAction[] = [];
  const unknowns: Manifest['unknowns'] = [];
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];
  const edgeSeen = new Set<string>();
  const addEdge = (e: GraphEdge) => { const k = `${e.from}|${e.to}|${e.type}`; if (!edgeSeen.has(k)) { edgeSeen.add(k); edges.push(e); } };
  const jsxIn = (sf: SourceFile) => sf.getDescendants().filter((n) => Node.isJsxOpeningElement(n) || Node.isJsxSelfClosingElement(n)) as JsxEl[];

  const componentNames = new Set<string>();
  const componentFile = new Map<string, string>();
  for (const sf of files) for (const el of jsxIn(sf)) {
    const owner = ownerComponent(el);
    if (owner) { componentNames.add(owner); componentFile.set(owner, rel(dir, sf)); }
  }
  for (const c of componentNames) nodes.set(`component:${c}`, { id: `component:${c}`, type: 'component', label: c, file: componentFile.get(c) });

  for (const sf of files) {
    const allocators = new Map<string, IdAllocator>();
    for (const el of jsxIn(sf)) {
      const owner = ownerComponent(el);
      if (!owner) continue;
      const tag = el.getTagNameNode().getText();
      if (isComponentName(tag) && componentNames.has(tag)) addEdge({ from: `component:${owner}`, to: `component:${tag}`, type: 'renders' });

      const attr = el.getAttributes().find((a) => Node.isJsxAttribute(a) && (EVENT_ATTRS as readonly string[]).includes(a.getNameNode().getText()));
      if (!attr || !Node.isJsxAttribute(attr)) continue;
      const event = attr.getNameNode().getText();
      const init = attr.getInitializer();
      const expr = init && Node.isJsxExpression(init) ? init.getExpression() : undefined;

      let handlerName = event;
      if (expr && Node.isIdentifier(expr)) handlerName = expr.getText();
      else if (expr && Node.isPropertyAccessExpression(expr)) handlerName = expr.getName();
      else if (expr && (Node.isArrowFunction(expr) || Node.isFunctionExpression(expr))) handlerName = inlineHandlerName(expr) ?? event;

      const ctx: Ctx = { files, visited: new Set(), visitedProps: new Set(), effects: [], unknowns: [] };
      if (expr) analyzeExpr(expr, ctx, 0); else ctx.unknowns.push('handler has no expression');
      const uniqEffects = ctx.effects.filter((e, i) => ctx.effects.findIndex((x) => x.text === e.text) === i);
      const unk = [...new Set(ctx.unknowns)];

      let alloc = allocators.get(owner);
      if (!alloc) { alloc = new IdAllocator(); allocators.set(owner, alloc); }
      const id = alloc.alloc(owner, handlerName);
      if (actions.some((a) => a.id === id)) unknowns.push({ where: id, reason: 'duplicate action id across files; rename a component' });

      const kind = elementKind(tag, el);
      const staticLabel = staticLabelOf(el);
      const unknownEffects = unk.length > 0;
      const { risk, reason } = classifyRisk({ handlerName, effects: uniqEffects, unknownEffects });
      const label = staticLabel ?? humanize(handlerName);

      actions.push({
        id, component: owner, file: rel(dir, sf), event, tag, kind, staticLabel,
        description: describe(kind, label, handlerName, uniqEffects),
        reviewed: false, risk, riskReason: reason,
        confirm: confirmTemplate(risk),
        effects: uniqEffects.map((e) => e.text),
        unknownEffects,
      });
      for (const u of unk) unknowns.push({ where: id, reason: u });

      nodes.set(`action:${id}`, { id: `action:${id}`, type: 'action', label: id, file: rel(dir, sf) });
      addEdge({ from: `component:${owner}`, to: `action:${id}`, type: 'triggers' });
      for (const e of uniqEffects) {
        nodes.set(`effect:${e.text}`, { id: `effect:${e.text}`, type: 'effect', label: e.text });
        addEdge({ from: `action:${id}`, to: `effect:${e.text}`, type: 'calls' });
      }
    }
  }

  return { specVersion: '0.0.1', generatedFrom: dir, actions, graph: { nodes: [...nodes.values()], edges }, unknowns };
}

function rel(dir: string, sf: SourceFile): string {
  return path.relative(path.resolve(dir), sf.getFilePath());
}
