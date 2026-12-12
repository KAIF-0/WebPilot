# WebPilot Re-engineering Plan (Master)

## 1. Current architecture assessment (audited)

### Runtime shape
- **Extension**: WXT + React sidepanel + MV3 background service worker + content script.
- **Entry points**: `entrypoints/background.ts` -> `src/background/main.ts`; `entrypoints/sidepanel/main.tsx`/`App.tsx`; `entrypoints/content.ts` -> `src/content/main.ts`.
- **State**: in-memory `SessionManager` (`src/background/session-manager.ts`) persisted to `chrome.storage.session` (best-effort) keyed by tab. Settings in `chrome.storage.local` (`src/storage/settings-store.ts`).
- **Model**: OpenAI SDK browser client (`src/ai/openai-client.ts`) against user-configured OpenAI-compatible baseURL/apiKey/model. Provider test verifies chat + tool calling.
- **Messaging**: sidepanel <-> background via `chrome.runtime.sendMessage` (`uiToBg` schema) + port `webpilot-panel`; background <-> content via `chrome.tabs.sendMessage` / `scripting.executeScript` (`ensureContentScript`).

### Current agent execution path (Agent mode)
1. UI sends `START_TASK` (`entrypoints/sidepanel/App.tsx`).
2. Background routes to `runTask(tabId,instruction)` (`src/background/main.ts`).
3. `runTask` (`src/agent/orchestrator.ts`, ~monolith): validates settings, creates/resets task, captures previous-task context, classifies intent (`classifyIntent`), builds static plan (`buildPlan`), validates capabilities, handles `general/clarification_required/unsupported` early.
4. For browser intents: ensures content script, builds system prompt + tool defs filtered by intent, injects recent convo + previous context + plan, performs initial `inspect_page`.
5. Main loop (bounded by planning turns/actions/time/no-progress): calls `completeWithTools` (model chooses tool calls), executes each tool via local `execTool` switch (arg validation, intent/mode checks, approval gate for some consequential actions, question/approval waits), appends tool results to messages, does simple replanning heuristic (`maybeReplan`) on no-progress/repeated failures, finishes on `done` or errors/budgets.
6. `done` in research/hybrid synthesizes answer via `synthesizeResearchAnswer` when findings exist.

### Current General Chat path
- `runGeneralChat` (`src/agent/general-chat.ts`) builds read-only page context (inspect + bounded scroll reads via `dispatchPageTool`/`tool-policy` enforcing `general_readonly`) then calls `completeText` (no tool loop). UI has include-page toggle and separate chat state.

### Existing useful assets to preserve
- Settings/provider test flow, local-only credential handling (background only), sidepanel UX (agent/chat/settings, status, approvals/questions), tab session isolation basics, content-script DOM tools (inspect/find/click/fill/type/select/scroll/wait/extract/read/navigate), zod message schemas, capability/skill/intent/plan/finding schemas and utilities, `save_finding` evidence model.

## 2. Confirmed architectural problems / root causes

1. **Sequential/preset behaviour**: planner emits fixed step templates by intent (`planner.ts`); orchestrator gives model tools but no explicit decision contract (CONTINUE/REPLAN/BACKTRACK/TRY_ALTERNATIVE/VERIFY/etc.). Model can drift; loop mostly “tool-call until done”.
2. **Weak goal/page understanding**: only initial snapshot + compact text/elements; no structured page-role/destination-vs-current-site reasoning artifact; context can still be lossy/large.
3. **No authoritative adaptive state machine**: task state split across `TaskRuntime`, `AgentTaskState`, messages, and local variables; no single reducer/transition validator.
4. **Backtracking/recovery limited**: `go_back` exists and `maybeReplan` heuristic exists, but no checkpointed alternative-strategy execution, no stale-ref recovery policy abstraction, no evaluated recovery selection.
5. **Evidence/verification underused**: `save_finding`/`verifyFindings`/`synthesizeResearchAnswer` exist but loop does not enforce evidence collection/verification gates for research completion; findings not surfaced in UI.
6. **Monolith & duplication**: `orchestrator.ts` contains prompts, tool defs, policy, dispatch, state mutation, recovery, synthesis, error mapping. Duplicated/unused modules: `src/background/service-worker.ts` (old), `src/agent/tool-dispatcher.ts` only used by general chat, `orchestrator_patch.txt`, capability registry not authoritative over tool defs.
7. **Context/token risk**: raw/compacted snapshots and growing message history sent; no token/observation budget manager or explicit summarization checkpoint.
8. **No tests/build checks for behaviour**: no unit/integration tests; regressions (missing `save_finding` handler, follow-up context loss) reached runtime.
9. **Safety/approval gaps**: consequential-action heuristic is narrow (only navigate_to + some click reasons); no central safety policy evaluation for tool args/risk classes.

## 3. Target architecture (LLM-orchestrated, local-first)

### Core principle
**LLM decides WHAT to do next. Capability/skill registries define WHAT is possible/how. Orchestrator validates/state-transitions. Browser engine executes validated actions. Observation/evaluator report WHAT happened. State/context manager preserves goal + evidence. Safety layer enforces permissions/approvals.**

### Modules (target)
- `agent/intent/` (or `intent.ts` evolved): structured intent + confidence + guardrails.
- `agent/planner/`: initial plan + replanning (LLM-assisted, schema-validated) preserving completed verified steps.
- `agent/capabilities/`: authoritative registry (schema, permissions, risk, availability, limits) -> derives tool defs/allowlists.
- `agent/skills/`: metadata + retrieval by intent/task signals (small snippets, not full dump).
- `agent/state/`: authoritative `AgentSessionState` reducer + checkpoints + budgets + selectors for prompt context.
- `agent/context/`: builds compact model context pack (goal, plan, current step, last observation delta, findings, failures, budget).
- `agent/orchestrator/`: adaptive loop controller (state machine). Asks model for next **decision** (not just raw tool calls) or structured action+reason; validates; dispatches; records.
- `agent/observe/`: page observation collector (snapshot deltas, page summary, interactive candidates, result of action).
- `agent/evaluate/`: deterministic + LLM-assisted checks for action success, evidence sufficiency, goal completion.
- `agent/recovery/`: failure classification, alternative strategy selection, backtrack commands.
- `agent/safety/`: mode/tool/arg/risk approval policy (agent vs general_readonly).
- `browser/` (content + dispatcher): execute validated tools, return normalized `ToolResult` + observation hints.
- `background/session-manager`: tab session lifecycle + persistence + event broadcast.
- `ui/`: renders timeline from structured events/state (no logic duplication).

### Authoritative state (single per tab session)
`AgentState` (evolved): goal, intent, plan+version, step statuses, current objective, observations (bounded), action history, navigation/checkpoints, findings/evidence, failed strategies, pending user/approval, budgets/counters, final outcome. Updated only via reducer/helpers.

### Adaptive loop (target)
Observe -> Build context -> LLM decision (JSON schema) -> Validate (safety/capability/args/state) -> Execute one action/batch-safe read -> Observe result -> Evaluate progress/evidence -> Update state/checkpoint -> continue/replan/backtrack/ask/complete/reject. Deterministic operations (snapshot parse, ref validation, budget checks, URL safety, duplicate-action detection) stay local.

## 4. Model interaction design
- **Calls**: (1) intent (small/optional when heuristic confident), (2) initial plan/replan (structured JSON), (3) next-decision/next-action step (structured JSON, small context), (4) synthesis/verification when needed.
- **Structured outputs** validated by zod; repair/retry once on invalid JSON.
- **Context pack**: goal+intent+success criteria, active plan steps (compact), last N actions/results (summarized), latest observation delta, key findings, failed strategies, budget left, allowed tools/capabilities relevant now.
- **No full DOM/history by default**; snapshot compacted and diff-aware.

## 5. Browser interaction / observation design
- Keep existing content-script tool surface; normalize results (`success/changed/verification/evidence/retryable`).
- After any nav/click/DOM-mutating action: require reinspect/condition wait before trusting refs.
- Observation object: url/title/pageType guess, key text, interactive elements (ranked relevant), scroll state, errors, change summary.

## 6. Session/context lifecycle
- Per-tab `sessionId`; keep conversation + agent state in memory; persist serializable snapshot to `chrome.storage.session`.
- On panel close: preserve session per existing product requirement? (currently clears) — must confirm/align; PRD says temporary session context remains while extension/tab session open and cleaned up when session ends. **Decision needed** (see DECISIONS).
- On tab close/service-worker restart: mark interrupted task recoverably (already partially implemented).

## 7. Safety architecture
- Central `tool-policy` + capability risk metadata + approval evaluator.
- Enforce by code: mode allowlist, arg schema, URL restrictions, restricted pages, consequential-action approval, no arbitrary JS/eval, no secrets in content/page.
- General Chat hard read-only dispatch only.

## 8. Performance strategy
- Deterministic-first: no model call for trivial validations/state updates.
- Small prompts; capability/skill summaries cached; relevant-skill retrieval only.
- Observation delta + bounded history; summarize older turns into state.
- Avoid duplicate identical failing actions (fingerprint + state guard).
- Track metrics (model calls, tokens if available, tool durations, observation chars, retries) in task debug state.

## 9. Migration plan (milestones)
- **M1 Audit/Docs (this pass)**: map code, problems, target design, checklist. No refactor.
- **M2 State + schema foundation**: unify AgentState/types/schemas; authoritative reducer; capability registry drives tool defs/policy; remove duplicate/unused files safely.
- **M3 Intent/planner/decision contracts**: strict decision schema (CONTINUE/OBSERVE/NAVIGATE/EXTRACT/REPLAN/BACKTRACK/TRY_ALTERNATIVE/VERIFY/SAVE_FINDING/ASK_USER/COMPLETE/REJECT), model-driven planner/replanner.
- **M4 Adaptive observe-act-evaluate loop**: replace monolith with orchestrator + executor + observation/evaluator; one controlled action per cycle; real result feedback.
- **M5 Recovery/backtracking**: checkpoints, alternative strategies, stale-ref recovery, bounded retries.
- **M6 Evidence/research synthesis**: enforce evidence capture for research/hybrid; verified/contradictory handling; final answer synthesis gate.
- **M7 Context/perf/UI timeline**: context compaction, metrics, clearer activity timeline from state events.
- **M8 Isolation/safety regression**: General Chat read-only enforcement tests, per-tab isolation, approvals, restricted pages.
- **M9 Cleanup/docs/tests**: remove dead code/deps, ARCHITECTURE/DECISIONS finalized, regression suite + build/lint/tsc.

## 10. Testing strategy
- **Static**: `npm run compile`, `npm run build` (and lint script if added).
- **Unit (Vitest to add minimally)**: intent guardrails, planner validation, tool-policy/safety decisions, state reducer, finding verification, context compaction, decision-schema parsing.
- **Integration/manual browser**: required acceptance scenarios from prompt (PDF editors research, YouTube from Google, dynamic backtrack, multi-site research, form action w/ approval, general chat isolation, multi-tab isolation, failure/stop). Record in CHECKLIST.

## 11. Risks / decisions (summary)
- MV3 service worker can suspend: long tasks must be resumable/interrupt-safe.
- OpenAI-compatible providers vary in tool-calling/JSON reliability: strict schema + repair + fallback.
- Content-script DOM snapshot is heuristic: keep bounded, resilient, never claim certainty.
- Need to avoid scope explosion: migrate incrementally, keep extension build green each milestone.

## 12. Immediate next implementation steps (after docs)
1. Confirm session lifecycle decision (panel close clears vs preserves) against PRD/expected UX.
2. Add typed decision schema + state reducer module (no behavior change yet) and wire capability registry as single source for tool defs/policy.
3. Extract orchestrator into loop + executor + prompt/context builders; keep existing UI contract.
4. Add tests for intent/policy/reducer/finding verification.