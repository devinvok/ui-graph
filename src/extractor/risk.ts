import type { Risk } from '../spec/types';

export interface RiskInput {
  handlerName: string;
  /** Other words that describe the action: the component it lives in and the visible button text. */
  hints?: string[];
  effects: { method?: string; url?: string; text: string }[];
  unknownEffects: boolean;
}

const EXTERNAL_URL = /(send|email|mail|notify|message|sms|invite|publish|share)/i;
const EXTERNAL_NAME = /^(send|email|notify|invite|publish|share|submitTo)/i;
const DESTRUCTIVE_NAME = /(delete|remove|destroy|revoke|cancel|erase|purge)/i;
const AUTH_NAME = /^(on|handle)?(log ?out|sign ?out|log ?in|sign ?in|register|sign ?up|logoff)/i;
const READ_NAME = /^(on|handle)?(show|open|view|filter|select|sort|search|expand|collapse|switch|goto|navigate|tab)/i;

/**
 * Conservative default risk. Order matters: the highest applicable level wins.
 * Unknown effects never go below `write`.
 */
export function classifyRisk(input: RiskInput): { risk: Risk; reason: string } {
  const { handlerName, effects, unknownEffects } = input;
  const hints = input.hints ?? [];
  const named = (re: RegExp) => [handlerName, ...hints].find((w) => re.test(w));
  // A handler whose effects were fully traced and none touch the network only changes local state,
  // whatever it is called (removeTag, shareDialogOpen). Names only matter when something is untraced or networked.
  const hasNetwork = effects.some((e) => e.method && e.method !== 'GET');
  const nameCounts = unknownEffects || hasNetwork;

  for (const e of effects) {
    if (e.url && EXTERNAL_URL.test(e.url)) return { risk: 'external', reason: `calls ${e.text} (endpoint looks like an outbound message)` };
  }
  if (nameCounts && EXTERNAL_NAME.test(handlerName)) return { risk: 'external', reason: `handler name "${handlerName}" looks like an outbound message` };
  const inviteHint = hints.find((w) => /^(invite|send|email|notify)\b/i.test(w) || /(Invite|Send|Email|Notify)[A-Z]?\w*(Dialog|Button|Form|Modal)$/.test(w));
  if (nameCounts && inviteHint) return { risk: 'external', reason: `"${inviteHint}" looks like an outbound message` };

  for (const e of effects) {
    if (e.method === 'DELETE') return { risk: 'destructive', reason: `calls ${e.text}` };
  }
  const destructiveWord = nameCounts ? named(DESTRUCTIVE_NAME) : undefined;
  if (destructiveWord) return { risk: 'destructive', reason: `"${destructiveWord}" looks destructive` };

  for (const e of effects) {
    if (e.method && e.method !== 'GET') return { risk: 'write', reason: `calls ${e.text}` };
  }
  // Changing who is signed in is never "just local", even when the handler only clears client state.
  if (AUTH_NAME.test(handlerName)) return { risk: 'write', reason: `handler name "${handlerName}" changes the signed-in session` };
  if (unknownEffects) return { risk: 'write', reason: 'handler could not be fully traced; defaulting to write' };

  if (effects.length > 0) return { risk: 'read', reason: `only reads: ${effects.map((e) => e.text).join(', ')}` };
  if (READ_NAME.test(handlerName)) return { risk: 'read', reason: `handler name "${handlerName}" looks like navigation or filtering` };
  return { risk: 'local', reason: 'no network effects found; changes local UI state only' };
}
