import type { PluginObject, PluginPass, NodePath, types as T } from '@babel/core';
import { EVENT_ATTRS, AGENT_ID_ATTR, IdAllocator } from '../spec/types';

type State = PluginPass & { allocators: Map<string, IdAllocator> };

const isComponentName = (n: string | undefined): n is string => !!n && /^[A-Z]/.test(n);

function ownerComponent(path: NodePath): string | undefined {
  let cur: NodePath | null = path.parentPath;
  while (cur) {
    const n = cur.node;
    if (n.type === 'FunctionDeclaration' && isComponentName(n.id?.name)) return n.id!.name;
    if (n.type === 'ArrowFunctionExpression' || n.type === 'FunctionExpression') {
      const p = cur.parentPath?.node;
      if (p && p.type === 'VariableDeclarator' && p.id.type === 'Identifier' && isComponentName(p.id.name)) return p.id.name;
    }
    cur = cur.parentPath;
  }
  return undefined;
}

/** For `() => doThing(x)` style handlers, name the action after the called function (mirrors the extractor). */
function inlineHandlerName(t: typeof T, fn: T.ArrowFunctionExpression | T.FunctionExpression): string | undefined {
  let body: T.Node | null | undefined = fn.body;
  if (t.isBlockStatement(body)) {
    if (body.body.length !== 1) return undefined;
    const st = body.body[0];
    body = t.isExpressionStatement(st) ? st.expression : t.isReturnStatement(st) ? st.argument : undefined;
  }
  while (body && t.isAwaitExpression(body)) body = body.argument;
  if (body && t.isCallExpression(body)) {
    if (t.isIdentifier(body.callee)) return body.callee.name;
    if (t.isMemberExpression(body.callee) && t.isIdentifier(body.callee.property)) return body.callee.property.name;
  }
  return undefined;
}

/**
 * Writes data-agent-id on the first event-handling attribute's element, using the same
 * Component.handler[#n] scheme as the extractor, so the live page links back to the manifest.
 */
export default function agentTagPlugin({ types: t }: { types: typeof T }): PluginObject<PluginPass> {
  return {
    name: 'ui-graph-agent-tag',
    pre() { (this as State).allocators = new Map(); },
    visitor: {
      JSXOpeningElement(path, rawState) {
        const state = rawState as State;
        const owner = ownerComponent(path);
        if (!owner) return;
        const attrs = path.node.attributes;
        const evAttr = attrs.find(
          (a): a is T.JSXAttribute => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && (EVENT_ATTRS as readonly string[]).includes(a.name.name),
        );
        if (!evAttr) return;
        const event = (evAttr.name as T.JSXIdentifier).name;
        let handler = event;
        const v = evAttr.value;
        if (v && t.isJSXExpressionContainer(v)) {
          const e = v.expression;
          if (t.isIdentifier(e)) handler = e.name;
          else if (t.isMemberExpression(e) && t.isIdentifier(e.property)) handler = e.property.name;
          else if (t.isArrowFunctionExpression(e) || t.isFunctionExpression(e)) handler = inlineHandlerName(t, e) ?? event;
        }
        let alloc = state.allocators.get(owner);
        if (!alloc) { alloc = new IdAllocator(); state.allocators.set(owner, alloc); }
        const id = alloc.alloc(owner, handler);
        const already = attrs.some((a) => t.isJSXAttribute(a) && t.isJSXIdentifier(a.name) && a.name.name === AGENT_ID_ATTR);
        if (already) return;
        attrs.push(t.jsxAttribute(t.jsxIdentifier(AGENT_ID_ATTR), t.stringLiteral(id)));
      },
    },
  };
}
