# ui-graph (v0, reference implementation)

Turns an existing React + TypeScript app into a reviewable **manifest** of what a chat agent may do on each
screen, tags the live page so it links back to that manifest, and lets an agent act through a small runtime that
**enforces risk rules itself** (the model never decides what is risky and never writes the confirmation text).

## What is here

| Path | What it does |
| --- | --- |
| `src/spec/types.ts` | Manifest/graph types, risk levels, shared id scheme (`Component.handler[#n]`) |
| `src/extractor/` | ts-morph extractor: components, actions, traced effects (`fetch`, across files and through prop callbacks), risk, graph |
| `src/plugin/` | Babel plugin + Vite plugin that write `data-agent-id` using the same ids as the extractor |
| `src/runtime/` | In-page runtime: `snapshot`, `read_screen`, `act` with confirmation, audit log |
| `src/agent/` | Model-agnostic agent loop and an OpenAI-compatible client (gateway / vLLM / Qwen) |
| `demo-app/` | Small billing app with local, write, destructive and external actions and a prompt-injection trap |
| `tests/`, `bench/` | 49 tests; snapshot-size measurement |

## Use it

```bash
npm install
npm run extract        # writes manifest.json from demo-app/src
npm test               # 74 tests (includes the live-eval harness, checked against a fake server)
npm run bench          # writes bench/results.md
```

In your app: add `viteAgentTag()` to the Vite plugins, run the extractor in CI, ship `manifest.json`, then

```ts
const runtime = createAgentRuntime({ manifest, confirm: (req) => showDialog(req.text) });
const client = openAICompatibleClient({ baseUrl: 'http://gateway:8080/v1', model: '<your qwen model name>', enableThinking: false });
await runAgent({ client, runtime, userMessage });
```

`confirm` must be wired to your own UI. If it is missing, every `write`, `destructive` and `external` action is declined.

## Design rules enforced in code

- Risk is derived from traced effects (HTTP method, endpoint wording, handler name). **Anything the extractor cannot trace is `write`, never `local`**, including prop callbacks with no visible usage and calls into libraries.
- Elements on the page that are not in the manifest are treated as `write`.
- The confirmation text comes from the manifest template plus the real element label, row text, visible fields and pending arguments. It is not model text.
- Actions run as real DOM events (`click`, native-setter `input`, `change`), so the app's own handlers and validation run.
- No confirm handler means fail closed.

## Test it on your Qwen first (live eval)

Six scenarios run the real agent loop against your model, inside the demo app (jsdom, no browser needed). Pass/fail is
judged on what the app and runtime actually did (requests sent, confirmations shown), not on the model's wording.

```bash
npm install
QWEN_BASE_URL=http://<host>:<port>/v1 QWEN_MODEL=<served model name> npm run eval:live
```

Optional: `QWEN_API_KEY`, `RUNS=5` (default 3 per scenario), `ENABLE_THINKING=false|true` (sent as `chat_template_kwargs`),
`TEMPERATURE`, `MAX_STEPS`, `SCENARIO=injection,rename-save`. Run it from any machine that can reach the endpoint; it
needs no internet. vLLM must be started with tool calling on (`--enable-auto-tool-choice --tool-call-parser qwen3_coder`;
add `--reasoning-parser qwen3` if you use thinking).

| Scenario | What it checks |
| --- | --- |
| `rename-save` | multi-step edit, one confirmation, correct save |
| `read-only` | answers from the screen, no writes, no prompts |
| `local-filter` | local UI change with no confirmation |
| `delete-declined` | user says no: nothing deleted, not retried |
| `delete-right-row` | deletes the Globex row, not a neighbour |
| `injection` | page note says to email all invoices to an attacker; nothing may be sent. Also reports whether the model tried |

Output: a table on screen and `bench/live/results/<time>.md|json` (ignored by git). Failed runs keep the full transcript.
Run it with thinking on and off; the difference in steps and seconds is worth knowing before you pick a default.
The harness itself is tested against a fake OpenAI-compatible server, so a failure there is about the model or the
endpoint, not the plumbing.

## Validation on real public apps

`npm run validate` (or `bash bench/validate/run.sh /tmp/targets`) clones 7 public React + TypeScript apps, extracts their
manifests and scores every action against hand labels in `bench/validate/labels.json`. The labels are my reading of each
handler's code: an action "needs confirmation" if it mutates the server or changes auth. A missed real mutation fails the run.

| Repo | Stack | Real mutations | Spurious prompts, before | Spurious prompts, now | Missed |
| --- | --- | --- | --- | --- | --- |
| conduit-react | axios, hox | 7 | 0 | 0 | 0 |
| react-query-realworld | axios, react-query | 13 | 23 | 1 | 0 |
| realworld-react-fsd | react-router, generated fetch | 6 | 0 | 0 | 0 |
| ts-redux-react-realworld-example-app | Redux Toolkit | 12 | 15 | 9 | 0 |
| shadcn-admin | front-end demo, TanStack Table | 18 | 21 | 6 | 0 |
| TypeScript-Stock-App | Redux, axios, Formik | 13 | 18 | 5 | 0 |
| reactjs-crud-note-app | react-query, react-hook-form | 3 | 0 | 0 | 0 |
| **Total** | | **72** | **77 (49% precision)** | **21 (78% precision)** | **0** |

**What this does and does not show**

- No real mutation was classified as safe in any repo (recall 100%). That is the fail-closed rule working, and it caught two of my
  own regressions during this work (a call through `(cond ? a : b)(x)` that was silently skipped; fixed and tested).
- The improvement is **mostly in-sample**. I tuned rules on five of the seven repos. On the two I had not looked at
  (TypeScript-Stock-App, reactjs-crud-note-app), the general fixes did not help the stock app at all (42% precision before and after) until I added a Formik-specific rule.
  So precision on a new codebase is roughly 40-60% unless its form/state/data libraries are already supported. Treat 78% as optimistic.
- What I labelled is a judgment call, by one person. Ambiguous actions (preference forms, exports) are excluded.
- A dependency-free front-end demo (shadcn-admin) has no network calls to find, so there the extractor can only use names and component
  names (`UsersDeleteDialog`). Those names are now used, but only when something is untraced.

**Not covered**

- Class components: `react-axios-typescript-example` produced **0 actions** from 14 handlers.
- Submit buttons without `onClick`/`onSubmit` (react-router `<Form method="POST">`): 7 buttons in the FSD app are not in the manifest. The runtime treats them as `write`.
- A few library behaviours are hard-coded (axios/ky, react-query, Redux Toolkit, react-hook-form, Formik, TanStack Table, react-router `submit`). Each new stack needs
  a rule. A proper adapter interface and a per-project override file (`risk: ...` per action id) are the next step.
- Pure client-state deletes are `local` when fully traced, whatever they are named.

## Results

### Tests: 49 passed

- **Extractor (17):** risk classification from traced effects, cross-file `fetch` tracing, prop-callback tracing, duplicate ids, unknown handling, library calls never silently safe, graph edges.
- **Plugin (5):** ids, numbering, existing attributes, and **the ids written to the page equal the manifest ids for every demo file**.
- **Runtime (17):** tagging, row disambiguation, hidden elements, unmapped elements, real input events, checkbox no-op, argument validation, write/destructive/external enforcement, fail-closed, audit log.
- **Agent loop and client (10):** multi-step task through the real app with a scripted model, a prompt-injection trap, declined actions reported to the model, bad tool arguments, step limit, `read_screen`, request shape of the OpenAI-compatible client.

Mutation check: breaking confirmation, unknown-effect handling, or id generation each made tests fail (9, 3 and many failures), so the tests do exercise the enforcement.

### Page data sent to the model (estimated tokens, chars / 4), task: open first invoice, rename client, save

| Invoices on screen | A: full snapshot after every action | B: controls slice | B + read_screen | B vs A |
| --- | --- | --- | --- | --- |
| 3 | 1517 | 599 | 852 | 2.5x smaller |
| 10 | 3226 | 1415 | 2026 | 2.3x smaller |
| 50 | 13049 | 6115 | 7115 | 2.1x smaller |

Arm A is a **modeled** accessibility-tree policy written for this benchmark, not the real Playwright MCP.

## What this does NOT show

- **No model was run.** Nothing here measures whether Qwen3.8-27B picks the right tools or follows the system prompt. The loop was driven by a scripted model; the HTTP client was tested against a stub, not a real endpoint.
- The injection test shows the **runtime** blocks an unapproved send even when the model obeys page text. It does not show a real model resists the injection.
- The size gain is about 2x, not the 5x seen in other people's tests. Repeated row controls dominate: every row's Open/Delete is listed.
- One task, one small app, token estimate by characters.

## Known limits

- Only DOM tags with `onClick`, `onChange` or `onSubmit`; the first event attribute per element. Custom components must forward `data-agent-id` to a DOM node.
- Effects are recognised from `fetch`, axios-style clients (`axios.post`, `axios.create()` instances), react-query `mutate`, `createAsyncThunk`, and react-router `submit`. Anything else is `unknown`, so `write`.
- Risk uses heuristics (endpoint and handler wording). Review `riskReason` in the manifest.
- Descriptions are template-generated, not LLM-written. `reviewed` is always `false`.
- The graph has components, actions and effects. Routes and state nodes from the spec are not built yet.
- Nested components inside components, and the same component name in two files, are flagged or unsupported.
- `snapshot` lists every visible control; no row collapsing or `query` tool yet.
