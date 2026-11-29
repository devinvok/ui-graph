/** Spec v0 for the UI graph and agent manifest. */

export type Risk = 'read' | 'local' | 'write' | 'destructive' | 'external';

/** Risk levels that always require a person's confirmation before running. */
export const CONFIRM_RISKS: ReadonlySet<Risk> = new Set<Risk>(['write', 'destructive', 'external']);

export type ElementKind = 'button' | 'input' | 'checkbox' | 'select' | 'textarea' | 'form' | 'other';

export interface ManifestAction {
  /** Stable id, also written to the page as data-agent-id. Format: Component.handler[#n] */
  id: string;
  component: string;
  file: string;
  /** Event attribute that triggers it: onClick | onChange | onSubmit */
  event: string;
  /** JSX tag name the handler is attached to */
  tag: string;
  kind: ElementKind;
  /** Static label found in source (aria-label, text child, placeholder), if any */
  staticLabel?: string;
  /** Plain-language description. Generated deterministically; `reviewed` marks human review. */
  description: string;
  reviewed: boolean;
  risk: Risk;
  /** Why the extractor chose this risk level (for review) */
  riskReason: string;
  /** Confirmation template; placeholders: {label} {context} {args} {effects} */
  confirm?: string;
  /** Effects found by following the handler (API calls, navigation) */
  effects: string[];
  /** True when the handler could not be fully traced (prop callbacks, unresolved calls) */
  unknownEffects: boolean;
}

export type NodeType = 'component' | 'action' | 'effect';
export type EdgeType = 'renders' | 'triggers' | 'calls';

export interface GraphNode {
  id: string;
  type: NodeType;
  label: string;
  file?: string;
}
export interface GraphEdge {
  from: string;
  to: string;
  type: EdgeType;
}

export interface Manifest {
  specVersion: '0.0.1';
  generatedFrom: string;
  actions: ManifestAction[];
  graph: { nodes: GraphNode[]; edges: GraphEdge[] };
  /** Things the extractor could not resolve, for the coverage report */
  unknowns: { where: string; reason: string }[];
}

/** Shared by the extractor and the Babel tagging plugin so ids always match. */
export const EVENT_ATTRS = ['onClick', 'onChange', 'onSubmit'] as const;
export const AGENT_ID_ATTR = 'data-agent-id';

export class IdAllocator {
  private counts = new Map<string, number>();
  alloc(component: string, handler: string): string {
    const base = `${component}.${handler}`;
    const n = (this.counts.get(base) ?? 0) + 1;
    this.counts.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  }
}
