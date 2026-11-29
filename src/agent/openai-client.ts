import type { ChatClient, ChatMessage, Completion } from './loop';

/** OpenAI-compatible chat client, for a gateway or vLLM endpoint serving Qwen. */
export function openAICompatibleClient(opts: {
  baseUrl: string; // e.g. http://gateway:8080/v1
  model: string;
  apiKey?: string;
  temperature?: number;
  /** Qwen3.x: set false to skip thinking on simple tool-calling steps (vLLM chat_template_kwargs). */
  enableThinking?: boolean;
  fetchImpl?: typeof fetch;
  /** Extra attempts after a network error, 429 or 5xx. Default 3. */
  retries?: number;
  /** Base wait between attempts in ms (doubles each time). Default 1000. */
  retryDelayMs?: number;
}): ChatClient {
  const f = opts.fetchImpl ?? fetch;
  return {
    async complete({ messages, tools }) {
      const body: Record<string, unknown> = {
        model: opts.model,
        messages,
        tools,
        tool_choice: 'auto',
        temperature: opts.temperature ?? 0,
      };
      if (opts.enableThinking !== undefined) body.chat_template_kwargs = { enable_thinking: opts.enableThinking };
      const attempts = (opts.retries ?? 3) + 1;
      let res!: Response;
      for (let i = 1; i <= attempts; i++) {
        try {
          res = await f(`${opts.baseUrl.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...(opts.apiKey ? { authorization: `Bearer ${opts.apiKey}` } : {}) },
            body: JSON.stringify(body),
          });
        } catch (e) {
          if (i === attempts) throw new Error(`chat completion failed after ${attempts} attempts: ${e instanceof Error ? `${e.message}${e.cause ? ` (${String((e.cause as Error).message ?? e.cause)})` : ''}` : String(e)}`);
          await new Promise((r) => setTimeout(r, (opts.retryDelayMs ?? 1000) * 2 ** (i - 1)));
          continue;
        }
        if ((res.status === 429 || res.status >= 500) && i < attempts) {
          await new Promise((r) => setTimeout(r, (opts.retryDelayMs ?? 1000) * 2 ** (i - 1)));
          continue;
        }
        break;
      }
      if (!res.ok) throw new Error(`chat completion failed: ${res.status} ${await res.text()}`);
      const json = (await res.json()) as {
        choices: { message: { content?: string | null; tool_calls?: { id: string; function: { name: string; arguments: string } }[] } }[];
        usage?: { prompt_tokens: number; completion_tokens: number };
      };
      const m = json.choices[0].message;
      const out: Completion = {
        content: m.content,
        tool_calls: m.tool_calls?.map((c) => ({ id: c.id, name: c.function.name, arguments: c.function.arguments })),
        usage: json.usage,
      };
      return out;
    },
  };
}
export type { ChatMessage };
