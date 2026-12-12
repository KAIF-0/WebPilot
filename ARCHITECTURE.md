# WebPilot Architecture (Current -> Target)

## 1. Current architecture (as-is)

### Components
- **Sidepanel UI** (`entrypoints/sidepanel/App.tsx`): Agent mode + General Chat mode + Settings. Polls/receives session updates; sends UI commands.
- **Background service worker** (`entrypoints/background.ts`, `src/background/main.ts`): message routing, tab/session association, settings/provider tests, task lifecycle, general chat.
- **Session manager** (`src/background/session-manager.ts`): in-memory per-tab sessions + persistence to `chrome.storage.session`; abort/port handling.
- **Agent orchestrator** (`src/agent/orchestrator.ts`): monolithic controller (intent, plan, prompt, loop, tool exec, approvals, recovery, synthesis).
- **Intent/Planner/Skills/Capabilities** (`src/agent/intent.ts`, `planner.ts`, `skills/registry.ts`, `capabilities.ts`): partially structured but not authoritative/driving a formal decision loop.
- **Tool policy/dispatch** (`src/agent/tool-policy.ts`, `tool-dispatcher.ts`): read-only enforcement for general chat; agent mode mostly enforced inside orchestrator.
- **Content script / browser engine** (`src/content/main.ts`): DOM snapshot + element ref registry + interaction/read/navigation tools.
- **AI client** (`src/ai/openai-client.ts`): OpenAI-compatible chat + tool-calling wrappers.
- **Storage** (`src/storage/settings-store.ts`, `session-store.ts`): local settings and session snapshots.

### Current data flow (Agent)
User input -> UI `START_TASK` -> background `runTask` -> classify intent -> build static plan -> inspect page -> LLM tool-call loop -> `execTool` -> content script -> tool result -> message history -> repeat until `done`/error/budget -> session update -> UI.

### Current data flow (General Chat)
User input -> `GENERAL_CHAT_SEND` -> `runGeneralChat` -> (optional read-only page inspect/scroll via dispatcher+policy) -> LLM text completion -> session chat update -> UI.

### Key boundaries (today)
- **Good:** content script has no provider keys; settings stored locally; general chat read-only tool gate exists.
- **Weak:** orchestrator owns too many responsibilities; no single state reducer; planner/skills/capabilities not authoritative; duplicated legacy `service-worker.ts`.

## 2. Target architecture (to-be)

```text
Sidepanel UI
  -> Background Router
    -> Session Manager (per-tab authoritative state)
      -> Agent Controller (mode-aware)
          -> Intent Service
          -> Planner/Replanner
          -> Context Builder
          -> Decision Engine (LLM, schema-validated)
          -> Safety/Policy Gate
          -> Browser Executor (validated tool calls)
          -> Observation Collector
          -> Evaluator/Verifier
          -> Recovery/Backtrack Manager
          -> Evidence Store / Synthesizer
      -> General Chat Controller (read-only page context only)
    -> Content Script Browser Engine (DOM observe/act)
```

## 3. Target module responsibilities

### Intent Service
- Input: user request + compact recent context.
- Output: validated `IntentResult` (type, goal, objectives, requiresBrowser/PageInteraction/Research, confidence).

### Planner / Replanner
- Produces initial structured plan (objectives, steps, dependencies, success criteria, alternatives).
- Replans remaining work only when evidence demands it; preserves completed verified steps.

### Capability Registry (authoritative)
- Single source for tool name, description, args schema, result expectations, risk class, mode availability, requirements/limits.
- Drives: model tool schemas, policy checks, planner capability validation, UI capability display.

### Skill Registry
- Reusable workflow guidance metadata (observe-before-act, form fill, research/synthesis, recovery, read-only page reading).
- Retrieved selectively by intent/task/failure mode; never dump all skills into every call.

### Session/State Manager
- Owns authoritative per-tab `AgentState`.
- Reducer-only mutations for: plan set/update, step status, action recorded, observation recorded, finding added, failure recorded, checkpoint added, question/approval, terminal status.
- Persists serializable state; handles service-worker restart recovery.

### Context Builder
- Produces minimal decision context: goal, intent, success criteria, current/next plan slice, last observation delta, relevant findings/failures, budget, allowed tools.
- Applies compaction/summarization; excludes stale/noisy history.

### Agent Controller (orchestrator)
- Runs adaptive loop until complete/reject/ask-user/cancel/budget exhausted.
- Never blindly executes model text; accepts only validated decisions/actions.

### Safety/Policy Gate
- Validates mode permissions, tool allowlist, arg schema, URL/scheme restrictions, risk/approval requirements.
- Blocks mutating tools in General Chat; blocks unsupported/unsafe actions.

### Browser Executor / Observation Collector
- Executes validated tool in current tab only.
- Returns normalized result + post-action observation (url/title/changed elements/text delta/evidence).
- Invalidates stale refs after navigation/major DOM mutation.

### Evaluator / Verifier
- Determines if action succeeded (deterministic checks first).
- Determines if step/objective/goal satisfied; flags missing evidence or contradictions.
- Triggers VERIFY/REPLAN/BACKTRACK/TRY_ALTERNATIVE.

### Recovery/Backtrack Manager
- Classifies failures (recoverable / needs alternative / needs user / terminal).
- Uses checkpoints + browser backtrack + strategy switch.
- Prevents repeated identical failing actions.

### Evidence Store / Synthesizer
- Stores findings with source URL/title/evidence/status/confidence.
- Synthesis answers only from collected evidence; reports unknowns/conflicts.

## 4. State model (target)

```ts
interface AgentState {
  sessionId: string; tabId: number;
  goal: string; intent: IntentResult; plan: TaskPlan; planVersion: number;
  currentObjectiveId?: string; currentStepId?: string;
  stepStatus: Record<string, 'pending'|'running'|'completed'|'failed'|'blocked'|'skipped'>;
  observations: Observation[]; // bounded/summarized
  actionHistory: ActionRecord[]; // bounded
  checkpoints: Checkpoint[];
  visitedPages: PageVisit[];
  findings: Finding[];
  failedStrategies: FailedStrategy[];
  pendingQuestion?: PendingQuestion; pendingApproval?: PendingApproval;
  budgets: { maxActions; maxModelCalls; maxDurationMs; actionsUsed; modelCallsUsed; startedAt; };
  status: 'idle'|'planning'|'running'|'waiting_for_user'|'paused'|'completed'|'failed'|'unsupported'|'cancelled';
  lastError?: StructuredError; summary?: string;
}
```

## 5. Decision contract (target)
Validated JSON decision:
- `decision`: `CONTINUE|OBSERVE|NAVIGATE|EXTRACT|REPLAN|BACKTRACK|TRY_ALTERNATIVE|VERIFY|SAVE_FINDING|ASK_USER|COMPLETE|REJECT`
- `reason`, `objectiveId?`, `tool?`, `args?`, `expectedOutcome`, `evidenceNeeded?`, `confidence`
- Validation rules: tool must exist+be allowed; args schema valid; decision must be legal for current state/mode; COMPLETE requires evaluator/success criteria pass.

## 6. General Chat isolation
- Separate controller and message store (`session.generalChat`).
- No access to mutating tool executor.
- When include-page is ON: only read-only tools (`get_page_info/inspect_page/read_element/extract_links/scroll_page/scroll_to_element/wait_for_condition`).
- When OFF: pure model chat.

## 7. Migration notes
- Keep `runTask` entrypoint initially but move internals behind modules.
- Preserve message/UI protocol where possible; add richer timeline events incrementally.
- Remove legacy duplicates only after reference checks (`service-worker.ts`, `orchestrator_patch.txt`, dead exports).

