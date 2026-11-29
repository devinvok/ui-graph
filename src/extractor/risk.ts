import type { Risk } from '../spec/types';

export interface RiskInput {
  handlerName: string;
  effects: { method?: string; url?: string; text: string }[];
  unknownEffects: boolean;
}

const EXTERNAL_URL = /(send|email|mail|notify|message|sms|invite|publish|share)/i;
const EXTERNAL_NAME = /^(send|email|notify|invite|publish|share|submitTo)/i;
const DESTRUCTIVE_NAME = /(delete|remove|destroy|clear|reset|revoke|cancel)/i;
const READ_NAME = /^(on|handle)?(show|open|view|filter|select|sort|search|expand|collapse|switch|goto|navigate|tab)/i;

/**
 * Conservative default risk. Order matters: the highest applicable level wins.
 * Unknown effects never go below `write`.
 */
export function classifyRisk(input: RiskInput): { risk: Risk; reason: string } {
  const { handlerName, effects, unknownEffects } = input;

  for (const e of effects) {
    if (e.url && EXTERNAL_URL.test(e.url)) return { risk: 'external', reason: `calls ${e.text} (endpoint looks like an outbound message)` };
  }
  if (EXTERNAL_NAME.test(handlerName)) return { risk: 'external', reason: `handler name "${handlerName}" looks like an outbound message` };

  for (const e of effects) {
    if (e.method === 'DELETE') return { risk: 'destructive', reason: `calls ${e.text}` };
  }
  if (DESTRUCTIVE_NAME.test(handlerName)) return { risk: 'destructive', reason: `handler name "${handlerName}" looks destructive` };

  for (const e of effects) {
    if (e.method && e.method !== 'GET') return { risk: 'write', reason: `calls ${e.text}` };
  }
  if (unknownEffects) return { risk: 'write', reason: 'handler could not be fully traced; defaulting to write' };

  if (effects.length > 0) return { risk: 'read', reason: `only reads: ${effects.map((e) => e.text).join(', ')}` };
  if (READ_NAME.test(handlerName)) return { risk: 'read', reason: `handler name "${handlerName}" looks like navigation or filtering` };
  return { risk: 'local', reason: 'no network effects found; changes local UI state only' };
}
