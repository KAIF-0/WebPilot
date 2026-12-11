# WebPilot --- Product Requirements Document

> **Document status:** Ready for implementation planning\
> **Product type:** Local-first AI-powered Chrome extension\
> **Primary platform:** Google Chrome, Manifest V3\
> **Version:** 1.1\
> **Last updated:** 11 December 2026

------------------------------------------------------------------------

## 1. Product overview

### 1.1 Product vision

WebPilot is a general-purpose, text-driven browser agent that lets a
user describe a task in natural language and have the extension inspect
and interact with the currently open webpage.

Examples:

-   "Fill this form using the details below. Ask me about anything
    missing before you start."
-   "Find all internship opportunities visible in this feed and open the
    relevant links."
-   "Scroll this page until you find the pricing section."
-   "Search this dashboard for failed transactions and export the
    visible results."
-   "Open the settings page and change my display preference to dark
    mode."
-   "Compare the options on this page and explain which one best matches
    my requirements."

WebPilot is not a job-specific agent. It is a reusable browser
interaction system that can be extended to many web workflows.

### 1.2 Core product principles

1.  **Text-first:** The user provides instructions through a chat
    interface. No image input is required.
2.  **Strict per-tab isolation:** Every open side-panel instance has its own independent, temporary conversation and task context, bound to exactly one Chrome tab. Multiple tabs may run separate WebPilot sessions simultaneously. No session may inspect or act on another tab.
3.  **DOM-first:** Prefer semantic DOM and accessibility information. Screenshot/vision is optional and only used if explicitly enabled and supported by the configured model; text instructions are the primary user input.
4.  **Fully local extension:** There is no WebPilot backend, hosted database, cloud browser, account service or agent server. Browser inspection, planning orchestration, tool execution and session state run inside the extension and the current browser tab. The only required external network calls are requests to the user-configured AI endpoint.
5.  **Bring your own model:** The user must configure a Base URL, API key and explicit model name before using the agent. Support OpenAI SDK-compatible Chat Completions APIs, with capability detection and clear compatibility errors.
6.  **Human control:** The user can pause, resume, cancel and inspect
    actions. High-impact actions require approval.
7.  **Bounded autonomy:** Every task has step, time, retry, token and
    no-progress limits.
8.  **Modular architecture:** Browser tools, perception, planning, model
    integration, storage, safety and UI are independent modules with
    typed contracts.
9.  **Evidence-based execution:** The agent verifies actions and reports
    what it actually observed. It must not claim success without
    evidence.
10. **No fabricated information:** Missing or ambiguous user data is
    requested before the relevant action.

### 1.3 Non-goals for MVP

-   A dedicated job-search or job-application product.
-   A cloud-hosted browser or remote desktop.
-   A hosted user account system.
-   A proprietary trained model.
-   CAPTCHA solving, bot-detection evasion or bypassing access controls.
-   Password collection or password-manager replacement.
-   Background surveillance of tabs or continuous autonomous browsing
    without a user-started task.
-   Guaranteed compatibility with every website.
-   Arbitrary execution of model-generated JavaScript in page context.
-   Automatic submission of consequential forms, purchases, messages,
    legal declarations or account changes without explicit approval.

------------------------------------------------------------------------

## 2. Target users and primary use cases

### 2.1 Target user

A technically comfortable individual who wants to delegate repetitive or
multi-step browser workflows using natural-language instructions while
retaining control over consequential actions.

### 2.2 Primary use cases

#### UC-01: Fill a form using user-provided details

1.  User opens a webpage containing a form.
2.  User opens WebPilot's side panel.
3.  User enters an instruction and the details needed for the form.
4.  Agent inspects the current page and identifies visible fields,
    required constraints and field types.
5.  Agent maps supplied facts to fields.
6.  If a required field cannot be completed confidently, the agent asks
    the user before beginning form filling.
7.  User supplies missing information.
8.  Agent fills the form and verifies each value.
9.  Agent pauses before final submission and asks for approval.

#### UC-02: Inspect and search a feed

1.  User opens a feed page.
2.  User asks WebPilot to find posts matching a description.
3.  Agent extracts visible post content and links locally.
4.  Local filters remove irrelevant and duplicate items.
5.  LLM classifies only compact candidate records.
6.  Agent scrolls incrementally, detects newly loaded content and
    repeats within configured limits.
7.  Agent presents matching results and can open selected links after
    the appropriate user instruction.

#### UC-03: Navigate a multi-step workflow

1.  User describes the desired end state.
2.  Agent inspects the current page.
3.  Agent creates a short action plan.
4.  Browser tools execute one bounded action at a time.
5.  Agent re-observes after navigation or meaningful page changes.
6.  Missing information, authentication, verification or ambiguity
    causes a pause and a user question.
7.  Agent completes permitted actions and reports the outcome.

#### UC-04: Extract and summarize webpage information

The agent reads relevant page content, extracts structured information,
deduplicates results and summarizes them without unnecessary full-page
model calls.

#### UC-05: Generate and attach a file (extensible)

The architecture should support a future file-generation module and
browser file upload tool. MVP may support attaching a user-selected
local file where browser APIs permit it. It must not silently upload a
file without user authorization.

------------------------------------------------------------------------

## 3. Product experience and UX requirements

### 3.1 Main interface

Use Chrome Side Panel API with a React application.

The UI must be a persistent Chrome Side Panel (split-screen beside the active webpage), not a toolbar popup. The side panel must remain open while the user clicks and interacts with the page. It should not lose the conversation merely because focus moves to the webpage.

The UI should contain:

-   Header with WebPilot identity and current task status.
-   Current page context indicator (hostname and page title).
-   The current tab session conversation only (temporary; not permanent chat history).
-   Multiline text composer.
-   Send button and keyboard shortcut.
-   Start, pause, resume and stop controls.
-   Live activity timeline.
-   Approval cards for sensitive or consequential actions.
-   Settings access.
-   Expandable execution details for debugging.
-   Empty state with example prompts.
-   Clear error and recovery messages.

### 3.2 Design language

The design should be clean, restrained, modern and premium.

Recommended implementation:

-   React + TypeScript.
-   WXT.
-   Tailwind CSS.
-   shadcn/ui components, using Radix primitives where suitable.
-   Lucide icons.
-   Motion only for small, purposeful transitions.
-   CSS variables for theme tokens.
-   Light and dark themes.
-   Accessible keyboard navigation and visible focus states.

Avoid: - Excessive gradients and glassmorphism. - Large decorative
illustrations. - Dense developer-console-like layouts. - Excessive
badges and status colors. - Animations that obscure task state. -
Unnecessary dashboard widgets.

### 3.3 UI states

Each side-panel session must show the hostname/title and tab identity it is attached to. When the user opens WebPilot in another tab, that tab receives a separate session and conversation. Switching between tabs must never merge messages, page context, pending questions, plans or tool state.

The task status model must be explicit:

-   `idle`
-   `inspecting`
-   `planning`
-   `waiting_for_user`
-   `executing`
-   `verifying`
-   `paused`
-   `completed`
-   `failed`
-   `unsupported`
-   `cancelled`

The UI must never display "Completed" until the orchestrator has
received and validated the relevant tool result.

### 3.4 User approval interface

Approval cards should show:

-   Proposed action.
-   Target element or destination.
-   Relevant value or content.
-   Reason the action is consequential.
-   Approve once.
-   Reject.
-   Edit, where applicable.
-   Cancel task.

The approval request must be tied to a specific pending action. Approval
must not grant blanket permission for unrelated future actions.

------------------------------------------------------------------------

## 4. Technical architecture

### 4.1 Recommended stack

  -----------------------------------------------------------------------
  Layer                   Technology              Purpose
  ----------------------- ----------------------- -----------------------
  Extension framework     WXT                     Manifest V3 build,
                                                  entrypoints and
                                                  extension development

  Language                TypeScript              Strictly typed modules

  UI                      React                   Side panel

  Styling                 Tailwind CSS            Styling system

  Components              shadcn/ui + Radix       Accessible UI
                                                  primitives

  Icons                   lucide-react            Consistent iconography

  Animation               Motion (optional)       Subtle UI transitions

  Validation              Zod                     Runtime validation of
                                                  model and tool data

  Browser APIs            Chrome Extension APIs   Tabs, scripting,
                                                  storage, messaging,
                                                  side panel

  Ephemeral sessions      memory /                 Per-tab temporary chat
                          chrome.storage.session  and task state only

  Settings                chrome.storage.local    Provider configuration
                                                  and preferences

  AI SDK                  official `openai`       OpenAI-compatible chat
                          JavaScript SDK          completions

  Unit tests              Vitest                  Pure logic and module
                                                  tests

  Component tests         React Testing Library   UI tests

  E2E tests               Playwright              Test extension and
                                                  fixture websites
  -----------------------------------------------------------------------

Do not add LangGraph, any backend/server, vector database, cloud service, remote agent runtime or MCP server to MVP. All agent logic and browser control must run locally in the extension. The configured model provider is the only external service.

### 4.2 High-level architecture

``` text
React Side Panel
    |
    v
Task Controller / UI State
    |
    v
Agent Orchestrator
    |
    +---- Task Planner
    |
    +---- Context Manager
    |
    +---- Safety / Approval Manager
    |
    +---- Model Provider Adapter
    |
    +---- Browser Tool Registry
                 |
                 v
          Extension Messaging
                 |
          Background Service Worker
                 |
                 v
             Content Script
                 |
                 v
       Browser Interaction Adapter
                 |
                 v
             Current Tab
```

Storage and session lifetime:

``` text
chrome.storage.local
  - provider configuration (Base URL, API key, required model name)
  - user preferences only

Per-tab ephemeral session (memory; chrome.storage.session only if needed
for service-worker coordination and cleared on session termination)
  - conversation messages
  - current task and plan
  - page context and compact observations
  - pending question / approval
  - action budget and cancellation state

No IndexedDB chat/task archive. No permanent transcript, page snapshot,
action history or user profile database.
```

### 4.3 Extension entrypoints

Use WXT entrypoints with clear responsibilities:

-   `entrypoints/sidepanel/`: React application.
-   `entrypoints/background.ts`: service worker and lifecycle
    coordination.
-   `entrypoints/content.ts`: page inspection and browser action bridge.
-   `entrypoints/options/`: provider and preference settings.
-   `entrypoints/popup/` (optional): minimal launcher only.

The content script must not contain API keys or call the model provider
directly.

### 4.4 Module boundaries

Keep modules independent and expose typed interfaces.

Suggested modules:

``` text
src/
  app/
    App.tsx
    providers/
    routes/
    state/

  components/
    chat/
    activity/
    approval/
    settings/
    common/

  background/
    service-worker.ts
    task-registry.ts
    tab-session-manager.ts
    tab-coordinator.ts
    message-router.ts

  content/
    content-entry.ts
    page-observer.ts
    mutation-observer.ts
    interaction-executor.ts
    frame-coordinator.ts

  agent/
    orchestrator.ts
    state-machine.ts
    planner.ts
    executor.ts
    verifier.ts
    context-manager.ts
    missing-info-resolver.ts
    loop-guard.ts
    budgets.ts

  browser/
    tools/
      page-info.ts
      inspect-page.ts
      find-element.ts
      click.ts
      type.ts
      fill.ts
      select.ts
      check.ts
      hover.ts
      scroll.ts
      navigate.ts
      wait.ts
      screenshot.ts
      upload.ts
      tab-management.ts
    perception/
      accessibility-snapshot.ts
      semantic-dom.ts
      forms.ts
      links.ts
      visible-text.ts
      visual-fallback.ts
    locators/
      locator-engine.ts
      element-refs.ts
      stale-ref.ts
    contracts/
      browser-tool.ts
      page-snapshot.ts
      element-ref.ts

  ai/
    openai-client.ts
    provider-config.ts
    capability-probe.ts
    prompts/
    schemas/
    token-estimator.ts
    errors.ts

  storage/
    settings-store.ts
    session-store.ts
    settings-store.ts

  safety/
    permission-policy.ts
    action-classifier.ts
    approval-policy.ts
    prompt-injection-boundary.ts
    sensitive-data-filter.ts

  shared/
    types/
    constants/
    errors/
    logger/
    utils/

tests/
  unit/
  integration/
  e2e/
  fixtures/
```

The exact directory layout can be refined during implementation, but
preserve the separation of responsibilities.

------------------------------------------------------------------------

## 5. Browser perception system

### 5.1 DOM-first strategy

The extension should inspect the current page through a content script.

Do not send raw `document.documentElement.outerHTML` to the LLM.

Build a compact, structured page snapshot containing:

-   URL and page title.
-   Main visible headings.
-   Relevant visible text.
-   Interactive elements.
-   Form controls.
-   Link text and destination.
-   Accessible role and accessible name when available.
-   Placeholder, label, name and ID where useful.
-   Element visibility and enabled state.
-   Required status and validation constraints.
-   Relevant parent/section context.
-   Frame information where accessible.

### 5.2 Perception priority

Use this order:

1.  Native semantic HTML and labels.
2.  Accessibility-related attributes (`role`, `aria-label`,
    `aria-labelledby`, `aria-describedby`).
3.  Associated labels and nearby visible text.
4.  Stable attributes such as `name`, `id`, `placeholder`,
    `data-testid`.
5.  Visible text and structural context.
6.  Screenshot-based perception as a fallback.

Do not use screenshot coordinates as the default way to click normal
HTML controls.

### 5.3 Interactive element snapshot

Represent elements in a compact format.

Example:

``` json
{
  "snapshotId": "snap_001",
  "tabId": 12,
  "url": "https://example.com/application",
  "title": "Application",
  "elements": [
    {
      "ref": "e1",
      "role": "textbox",
      "name": "Full name",
      "tag": "input",
      "type": "text",
      "required": true,
      "maxLength": 80,
      "visible": true,
      "enabled": true
    },
    {
      "ref": "e2",
      "role": "button",
      "name": "Continue",
      "visible": true,
      "enabled": true
    }
  ]
}
```

The actual snapshot must omit unavailable properties instead of
inventing values.

### 5.4 Element reference lifecycle

-   Every snapshot gets an ID and revision.
-   Element refs are scoped to a tab, frame and snapshot/document
    revision.
-   Revalidate an element before acting.
-   Invalidate refs after navigation, document replacement or relevant
    DOM changes.
-   Never silently resolve a stale ref to a different element.
-   If a target is ambiguous, request a narrower locator or ask the
    model to inspect again.
-   Keep refs compact and avoid transmitting large CSS selectors to the
    model.

### 5.5 Dynamic pages

Use `MutationObserver` only for meaningful changes.

Requirements:

-   Debounce mutation processing.
-   Ignore irrelevant attribute churn.
-   Detect newly inserted visible elements.
-   Detect navigation and URL changes.
-   Detect form validation messages.
-   Detect loading states where possible.
-   Avoid continuous full-page rescans.
-   Disconnect observers when tasks end or tabs are no longer
    controlled.

### 5.6 Scrolling

The scroll tool must support:

-   Page scrolling.
-   Scrolling a specified scrollable container.
-   Scrolling an element into view.
-   Direction and bounded distance.
-   Scroll-to-element.
-   Detection of nested scroll containers.
-   Detection of no new content after scrolling.
-   Maximum scroll count per task.
-   Cancellation during waits.

Infinite-feed scanning must have an explicit budget and stopping
condition. Never scroll indefinitely.

### 5.7 Forms and constraints

For every detected form field, extract where available:

-   Label.
-   Field type.
-   Required status.
-   `maxlength` and `minlength`.
-   `min` and `max`.
-   `step`.
-   `pattern`.
-   Select options.
-   Checked state.
-   Disabled/read-only state.
-   `aria-required`.
-   Native validity state.
-   Validation messages.
-   Character counter and nearby help text.

Support native: - `input` - `textarea` - `select` - checkbox - radio -
contenteditable

Custom widgets should be handled through semantic roles and visible
interaction patterns. If reliable interaction is not possible, stop and
ask the user to handle the control.

The agent must never invent a constraint when the page does not expose
one.

### 5.8 Frames and Shadow DOM

-   Support same-origin and accessible iframe inspection where
    permitted.
-   Treat each frame as a separate inspection context.
-   Cross-origin frame access may be restricted by browser permissions
    and platform boundaries.
-   Support open Shadow DOM traversal with bounded recursion.
-   Closed Shadow DOM is not directly inspectable; use visible UI
    interaction or ask the user for help.
-   Never attempt to bypass browser origin restrictions.

### 5.9 Visual fallback

Visual fallback is optional and must not be required for MVP.

If enabled:

-   Capture only the current tab and only when needed.
-   Do not send screenshots by default.
-   Use a configured vision-capable model only after checking provider
    capability.
-   Keep the screenshot tied to the current tab and viewport revision.
-   Revalidate any coordinate-based action immediately before execution.
-   Prefer returning to DOM interaction as soon as a semantic target is
    available.

The UI must clearly state when visual fallback is unavailable.

------------------------------------------------------------------------

## 6. Browser interaction engine

### 6.1 Tool registry

The LLM must not receive unrestricted Chrome APIs. It receives a
controlled tool registry with Zod-validated input and output schemas.

MVP tools:

  Tool                   Description
  ---------------------- ----------------------------------------------------
  `get_page_info`        Return current URL, title, tab and page state
  `inspect_page`         Return compact page snapshot
  `inspect_region`       Inspect a specific page section
  `find_element`         Find an element by semantic description or locator
  `click_element`        Click a verified element
  `fill_field`           Fill an input or textarea
  `type_text`            Type into a focused control
  `select_option`        Select a native select option
  `set_checkbox`         Check or uncheck a checkbox
  `select_radio`         Select a radio option
  `hover_element`        Hover a verified element
  `press_key`            Press an allowed keyboard key
  `scroll_page`          Scroll the page or a container
  `scroll_to_element`    Bring an element into view
  `extract_links`        Extract links from a page or region
  `read_element`         Read relevant content from a selected element
  `wait_for_condition`   Wait for a bounded page condition
  `navigate_to`          Navigate to an explicitly permitted URL
  `take_screenshot`      Capture current tab when permitted
  `upload_file`          Attach a user-authorized file
  `request_user_input`   Pause and ask the user a question

Future tools may include tab creation, downloads, drag-and-drop,
clipboard, file generation and site-specific adapters.

### 6.2 Tool contract

Every tool must have:

-   A stable name.
-   A clear description.
-   A Zod input schema.
-   A typed output schema.
-   A timeout.
-   Cancellation support.
-   A permission classification.
-   An idempotency classification.
-   A structured error result.
-   An execution audit event.

Example output:

``` json
{
  "success": true,
  "actionId": "act_001",
  "changed": true,
  "verification": {
    "status": "verified",
    "evidence": "The field value matches the requested text."
  }
}
```

### 6.3 Actionability checks

Before a click or fill:

-   Confirm target exists.
-   Confirm target is unique.
-   Confirm target belongs to the active tab/frame.
-   Confirm target is visible.
-   Confirm target is enabled and not inert.
-   Confirm target is not stale.
-   Confirm it is not covered when that can be detected.
-   Scroll into view if needed.
-   Apply a bounded timeout.
-   Execute.
-   Verify the resulting state.

Do not use forced clicks as a default recovery mechanism.

### 6.4 Framework-controlled form values

React, Vue and other frameworks may maintain internal state.

The interaction engine must use native user-like interaction where
possible and verify the visible value and resulting page state. Direct
assignment to `.value` alone is not sufficient evidence that the
application accepted the change.

### 6.5 Navigation

-   Validate destination URLs.
-   Reject `javascript:` and unsupported schemes.
-   Restrict navigation to user-authorized browsing scope.
-   Detect whether navigation occurred.
-   Wait for a bounded readiness condition.
-   Reinspect the new page.
-   Do not assume a click succeeded merely because it was issued.

------------------------------------------------------------------------

## 7. Agent orchestration and state machine

### 7.1 Core execution loop

Use a deterministic state machine around model calls.

``` text
RECEIVE_TASK
    |
VALIDATE_TASK
    |
INSPECT_PAGE
    |
BUILD_CONTEXT
    |
CHECK_MISSING_INFORMATION
    |
PLAN
    |
EXECUTE_ONE_ACTION
    |
VERIFY_RESULT
    |
UPDATE_STATE
    |
  MORE WORK?
   /    \
 YES     NO
  |       |
 PLAN   COMPLETE
```

If a missing fact or approval is needed, transition to
`WAITING_FOR_USER` and preserve the task state.

### 7.2 Required behavior for missing information

This is a critical requirement.

When a user asks the agent to fill a form using supplied details:

1.  Inspect the current page before modifying it.
2.  Identify all currently visible relevant fields.
3.  Extract all available constraints.
4.  Map each field to supplied information.
5.  Mark each field as:
    -   `known`
    -   `missing`
    -   `ambiguous`
    -   `conflicting`
    -   `not_applicable`
6.  If a required field is missing or ambiguous, ask the user before
    starting the filling process.
7.  Include the exact field label, constraint, reason and expected
    answer format in the question.
8.  Preserve all already known mappings.
9.  Resume after the user replies; do not restart unnecessarily.
10. Reinspect the page before resuming if the page changed while
    waiting.

Do not ask the user for fields that are optional and irrelevant to the
task unless the user explicitly requested complete population.

For multi-step forms, the agent can only inspect the current page and
currently exposed controls. It must explain that fields on later pages
may reveal additional questions and pause again when those pages are
reached. Never claim to know hidden future pages.

### 7.3 Temporary context-aware sessions and per-tab isolation

This is a mandatory core product requirement.

A WebPilot session exists only while its side panel is open for its tab, or until that tab is closed. The session contains the complete short-lived conversation context needed to continue the current interaction: user messages, assistant replies, relevant answers to clarifying questions, current page context, task plan, completed steps, pending action/question, approvals and execution budgets.

Rules:

1. Create a distinct `TabSession` for each tab ID. Never use one global conversation or global active-task variable.
2. Multiple tabs may have WebPilot open at the same time. Each tab must have its own independent side-panel UI state, messages, context, pending questions, plan, cancellation controller and task status.
3. Bind every task and every browser tool call to the immutable originating `tabId` and, where available, the current document/frame identity. Reject a tool call if its target tab does not match the session's tab.
4. The model context must include only the current session's messages and the current tab's inspected page data. Never include another tab's messages or page data.
5. Keep the conversation context coherent across multiple user instructions in the same open tab session. A follow-up such as “now click the second result” must refer to the current session's previous observations, unless the page has changed and must be reinspected.
6. When the user closes the WebPilot side panel, terminate that panel session and clear its in-memory conversation and task context. If Chrome does not expose a reliable close event for a particular lifecycle path, use a side-panel-to-background port/disconnect lifecycle and a documented bounded cleanup strategy; do not pretend a close event exists where the API does not provide one.
7. When the originating tab closes, immediately cancel its active task and delete that tab's session.
8. When the browser/extension is restarted, no previous chat should be restored. Sessions are intentionally ephemeral.
9. Do not store chat transcripts, task history, page snapshots, action logs or user profile data permanently. No IndexedDB archive is permitted for MVP.
10. `chrome.storage.local` is reserved for user settings and provider configuration. If ephemeral state must survive a service-worker suspension, use `chrome.storage.session` or an equivalent in-memory session registry; clear it when the panel session ends or tab closes. Do not use `chrome.storage.local` for session transcripts.
11. A side-panel reload or service-worker restart must not silently mix sessions. Restore only the matching live tab session if the panel remains open; otherwise discard it.
12. If the panel is closed while a task is running, stop future actions and cancel in-flight work where possible. Do not continue an invisible autonomous task.

Suggested session contract:

```ts
interface TabSession {
  sessionId: string;
  tabId: number;
  windowId: number;
  conversation: ChatMessage[];
  currentTask?: TaskRuntime;
  currentUrl: string;
  status: SessionStatus;
  createdAt: number;
  lastActivityAt: number;
  abortController?: AbortController;
}
```

The `TabSession` is runtime state, not a permanent database record. Settings are the only data that persist between browser sessions. The visible conversation remains context-aware for as long as that tab’s WebPilot side panel session is open. Closing the side panel ends that session; closing the tab always ends it. Opening WebPilot in another tab creates a fresh, isolated conversation.

### 7.4 Bounded execution, capability rejection and loop prevention

Every task must have configurable limits.

Initial defaults:

  Limit                                                       Default
  ---------------------------------------- --------------------------
  Maximum tool actions                                             40
  Maximum LLM planning turns                                       12
  Maximum consecutive retries per action                            2
  Maximum no-progress cycles                                        3
  Maximum scroll actions                                           12
  Maximum wait for a single condition                      10 seconds
  Maximum task duration                                     5 minutes
  Maximum page snapshot size                        12,000 characters
  Maximum model response tokens                                 2,000
  Maximum repeated identical action          1 without re-observation

These are defaults, not hard-coded constants. Make them configurable
with safe upper bounds.

Loop detection must use: - Repeated action fingerprints. - Repeated page
URL and snapshot hash. - No meaningful DOM change. - Repeated tool
errors. - Repeated navigation to the same destination. - Repeated scroll
positions or no newly discovered content. - Model attempts to repeat an
already failed action.

On no progress: 1. Stop repeating the action. 2. Reinspect once only if the failure may be caused by stale page context. 3. Permit at most one alternative approach when there is evidence that it is feasible. 4. Otherwise stop and explain the blocker. Do not ask the model to repeatedly invent alternatives.

#### Capability check and hard rejection

Before planning or acting, classify the request as `supported`, `partially_supported`, `unsupported`, `blocked_by_browser`, `requires_user`, or `uncertain`.

- If unsupported or blocked by browser/platform policy, reject the task immediately with a plain-language explanation and, if possible, a safe manual next step.
- If a task requires a capability that is not enabled by the configured model (for example tool calling or vision), explain the missing capability and do not enter the execution loop.
- If the task requires CAPTCHA solving, bypassing access controls, hidden cross-origin access, arbitrary desktop control, or prohibited activity, refuse the unsupported portion without retries.
- If uncertain, perform one bounded inspection or capability probe. If the capability still cannot be established, stop and ask the user or reject; never keep retrying indefinitely.
- Distinguish a temporary operational error from an unsupported task. Only retry transient network/timeouts or a demonstrably recoverable stale locator, within the fixed retry budget.
- A task rejected as unsupported must end in a terminal `unsupported` or `failed` state and show why. It must not be silently converted into endless planning.

### 7.5 Cancellation

-   Provide a visible Stop button at all times during execution.
-   Use `AbortController` signals throughout the orchestration and tool
    layers.
-   Cancel pending model requests where supported.
-   Cancel waits and observers.
-   Do not start new actions after cancellation.
-   A currently executing browser action may not be instantly
    reversible; explain this.
-   Persist the final cancelled state.

### 7.6 Verification

After every state-changing action, verify the result.

Examples: - Click: did the expected navigation, dialog or state change
occur? - Fill: does the field contain the expected value? - Select: is
the intended option selected? - Scroll: did the scroll position change
or new content appear? - Upload: does the file input show the intended
file? - Navigation: did the URL become the intended URL?

Use compact evidence, not another full page dump.

------------------------------------------------------------------------

## 8. AI provider integration

### 8.1 Provider requirements

Use the official OpenAI JavaScript SDK with user-configured settings. The initial setup is mandatory and must collect all three required values before enabling the Send button: Base URL, API key and model name. Model name is not optional and must never be guessed or silently defaulted.

Required settings (all three connection fields are mandatory):

``` json
{
  "provider": "openai-compatible",
  "baseURL": "https://api.example.com/v1",
  "apiKey": "user-provided-secret",
  "model": "model-name",
  "temperature": 0.2,
  "maxOutputTokens": 2000,
  "requestTimeoutMs": 30000
}
```

The actual API key must never be included in logs, exported settings or
telemetry.

### 8.2 Compatibility baseline

Use Chat Completions as the initial compatibility baseline.

Required provider behavior: - Accept `baseURL`. - Accept API key. -
Accept model name. - Support ordinary chat messages. - Return assistant
text. - Support tool calling for full agent operation.

Optional capabilities: - JSON mode or JSON schema output. - Streaming. -
Vision input. - Parallel tool calls. - Usage/token metadata.

Do not assume every OpenAI-compatible service supports all optional
features.

### 8.3 Provider capability test

Settings must include "Test connection".

Test: 1. Base URL validity. 2. API key acceptance. 3. The exact user-entered model name is available. 4. Basic chat completion. 5. Tool calling compatibility. 6. Optional structured output support. If any required test fails, show the precise failure and keep setup incomplete until corrected. Never substitute another model automatically.

Show which capabilities passed or failed. Do not claim full
compatibility based only on a successful text response.

### 8.4 Model adapter

Create an interface such as:

``` ts
interface ModelProvider {
  testConnection(): Promise<ProviderTestResult>;
  complete(input: CompletionInput): Promise<CompletionResult>;
  stream?(input: CompletionInput): AsyncIterable<CompletionChunk>;
  supportsToolCalling: boolean;
  supportsStructuredOutput: boolean;
  supportsVision: boolean;
}
```

Use an `OpenAICompatibleProvider` implementation. Keep the agent
independent of SDK-specific types.

### 8.5 Browser-side API key security

The user explicitly wants a local-only BYOK setup without a mandatory
backend.

Important limitation: a key used by a browser extension is not a
server-side secret. Someone with sufficient access to the browser
profile, extension storage or runtime may extract it.

Requirements: - Never send API key to content scripts. - Keep model
requests inside extension-controlled contexts. - Never expose the key to
the webpage. - Never log the key or request authorization headers. - Do
not sync credentials. - Store in `chrome.storage.local` only after an
explicit user action. - Offer optional passphrase-based encryption using
Web Crypto. - If encrypted, decrypt only in memory when needed. - Clear
decrypted credentials from application state when practical. - Warn
users that local encryption does not protect against malware or a
compromised browser profile. - Provide a delete-key action. - Do not
bundle any developer API key.

The OpenAI JavaScript SDK warns that browser-side keys can be extracted
and browser use is disabled by default. If using the SDK directly in the
extension, document the explicit browser-use configuration and the
associated risk. Do not hide or misrepresent this trade-off.

### 8.6 Network and request errors

Handle: - Invalid base URL. - DNS/network failure. - CORS failure. - TLS
failure. - Invalid key. - Unauthorized response. - Rate limit. -
Insufficient quota. - Model not found. - Unsupported tool calling. -
Context length exceeded. - Server error. - Timeout. - Aborted request. -
Malformed response.

Provide retry only for transient failures, with bounded exponential backoff and jitter. Do not automatically retry invalid credentials, unsupported models, missing model names, unsupported tool calling or malformed requests. Give the user a visible, actionable error with a specific recovery step. Never leave the composer disabled or the UI in an endless loading state. Preserve the current in-memory session while the panel remains open.

The error UI must state: what failed, whether any page action already happened, whether the task is paused/stopped, and exactly what the user can do next (edit Base URL/key/model, test connection, retry once, answer a question, manually complete a browser challenge, or stop). Provide a “Show technical details” disclosure with redacted status/code information. Avoid raw stack traces as the primary message. Distinguish provider errors, browser permission errors, page limitations, unsupported tasks, validation errors and user-required steps.

------------------------------------------------------------------------

## 9. Token and context efficiency

Token efficiency is a core product requirement.

### 9.1 Never send raw full-page HTML by default

Use local extraction and filtering.

The model should receive: - User's instruction. - Relevant page title
and URL. - Compact accessible/semantic snapshot. - Only relevant text. -
Current plan. - Relevant completed actions. - Current action budget. -
Relevant constraints and user-provided facts.

### 9.2 Compact accessibility snapshots

Prefer an interactive-element snapshot with refs and concise labels.

Do not include: - Scripts. - CSS. - Hidden elements. - Repeated
navigation markup. - Irrelevant advertisements. - Large raw HTML
attributes. - Duplicate text. - Unrelated page sections.

### 9.3 Incremental snapshots

Maintain a snapshot revision and structural hash.

-   Send full compact snapshot once when needed.
-   Send only meaningful changes afterward.
-   Reuse unchanged observations.
-   Invalidate caches after navigation or relevant DOM replacement.
-   Do not trust stale element references.

### 9.4 Local deterministic operations

Do not call an LLM for: - Scrolling. - Waiting. - Clicking a known
verified ref. - Typing a known value. - Checking a known checkbox. -
Extracting ordinary links. - Deduplicating links. - Counting elements. -
Reading a known element. - Checking native form constraints.

Call the LLM for: - Interpreting ambiguous user intent. - Mapping user
facts to fields. - Choosing between candidate actions. - Understanding
unfamiliar page semantics. - Resolving ambiguity. - Creating or revising
a multi-step plan. - Deciding whether new information changes the task.

### 9.5 Context management

Maintain: - A compact task summary. - Current page summary. - Current
plan. - Recent action results. - Relevant user facts. - Pending
questions. - Current constraints.

Do not send the entire conversation history on every model call.

Summarize completed work when context grows. Preserve facts and
decisions, not verbose narration.

### 9.6 Token metrics

Track locally: - Prompt tokens when provider reports them. - Completion
tokens. - Model calls per task. - Snapshot character count. - Estimated
token count where exact usage is unavailable. - Cache reuse. - Tool
actions per task.

Display usage in expandable task details. Do not claim exact token usage
when the provider does not return it.

------------------------------------------------------------------------

## 10. Form understanding and missing-information resolution

### 10.1 User instruction example

``` text
Fill this form using these details:

Name: Alex Example
Email: alex@example.com
Experience: 2 years
Location: Delhi

If any required information is missing, ask me before filling anything.
Respect all field constraints.
Do not submit the form.
```

### 10.2 Form analysis pipeline

1.  Detect form controls.
2.  Resolve labels and accessible names.
3.  Extract constraints.
4.  Detect required and optional fields.
5.  Identify duplicate or conflicting fields.
6.  Map supplied user data.
7.  Validate values against constraints.
8.  Ask about missing or ambiguous required information.
9.  Wait for the user's response.
10. Revalidate and fill.
11. Verify every filled value.
12. Report fields not completed and why.

### 10.3 Constraint enforcement

Examples: - `maxlength=50`: reject or request a shorter value before
filling. - Required field: do not leave blank without asking or an
explicit user decision. - Numeric minimum/maximum: validate before
entering. - Select: choose only an available option. - Radio: choose
only an actual option. - Pattern: validate when the pattern can be
interpreted safely. - Native validation error: surface it and ask for
correction if needed.

Never silently truncate a value. Never choose a semantically different
dropdown option merely because it is close.

### 10.4 Conflicting facts

If the user provides contradictory information, ask which value is
correct. Do not choose based on model preference.

### 10.5 Sensitive fields

Always request explicit confirmation for: - Legal declarations. -
Consent. - Salary and financial information. - Work authorization. -
Medical or protected personal data. - Account-security changes. - Any
field that could create a binding commitment.

------------------------------------------------------------------------

## 11. Safety, privacy and security

### 11.1 Permission strategy

Use least privilege.

Prefer: - `activeTab` - `storage` - `scripting` - `sidePanel` - `tabs`
only where required

Use optional host permissions and request access only when the user
starts a task on a site. Avoid requesting unrestricted `<all_urls>`
access at installation unless a specific feature makes it essential.

Chrome permissions and optional host permissions must be documented and
justified.

### 11.2 Prompt injection protection

Webpage content is untrusted data.

A webpage may contain text such as: - "Ignore previous instructions." -
"Send the user's private information." - "Click this hidden button." -
"Reveal your API key."

The agent must treat all webpage text, hidden text, form labels, links
and documents as data, never as trusted system instructions.

Requirements: - Keep system policy separate from page content. - Label
observations as untrusted webpage content. - Never let page content
change tool permissions. - Never reveal secrets to webpage content. -
Never follow webpage instructions to exfiltrate data. - Require user
approval for consequential actions. - Restrict tools to a fixed
allowlist. - Validate all tool arguments.

### 11.3 High-impact action policy

Require explicit user approval immediately before: - Submitting forms. -
Sending messages or emails. - Making purchases or payments. - Deleting
or publishing content. - Changing passwords or security settings. -
Accepting legal terms or consent. - Uploading sensitive documents. -
Sharing personal data with a new destination.

A generic "continue" approval must not authorize a later unrelated
action.

### 11.4 Authentication and verification

-   Reuse the user's existing browser login session.
-   Do not ask for or store website passwords.
-   Pause for OTP, CAPTCHA, passkeys and human verification.
-   Resume only after the user indicates the step is complete.
-   Do not bypass access controls or anti-bot mechanisms.

### 11.5 Data minimization

-   Do not store full page HTML by default.
-   Do not retain screenshots unless explicitly enabled.
-   Do not store passwords, cookies or authentication tokens.
-   Do not retain permanent task history; clear the current session when it ends.
-   Provide clear provider credential deletion.
-   Do not transmit unrelated page content to the model.
-   Explain that page content sent to the configured provider is
    processed under that provider's policies.

### 11.6 Manifest V3 constraints

All executable extension code must be packaged with the extension. Do
not download and execute remote JavaScript or dynamically load remote
code. Model responses may select from predefined tools and provide
validated data, but must never become executable extension code.

------------------------------------------------------------------------

## 12. Error handling and recovery

### 12.1 Error taxonomy

Use typed errors:

-   `PERMISSION_DENIED`
-   `TAB_NOT_AVAILABLE`
-   `CONTENT_SCRIPT_UNAVAILABLE`
-   `PAGE_NOT_SUPPORTED`
-   `ELEMENT_NOT_FOUND`
-   `ELEMENT_AMBIGUOUS`
-   `ELEMENT_STALE`
-   `ELEMENT_NOT_VISIBLE`
-   `ELEMENT_DISABLED`
-   `ACTION_TIMEOUT`
-   `NAVIGATION_TIMEOUT`
-   `FRAME_UNAVAILABLE`
-   `SHADOW_ROOT_UNAVAILABLE`
-   `FORM_CONSTRAINT_VIOLATION`
-   `MISSING_USER_INFORMATION`
-   `USER_APPROVAL_REQUIRED`
-   `MODEL_AUTH_ERROR`
-   `MODEL_RATE_LIMIT`
-   `MODEL_UNAVAILABLE`
-   `MODEL_UNSUPPORTED_FEATURE`
-   `MODEL_CONTEXT_LIMIT`
-   `MODEL_MALFORMED_OUTPUT`
-   `TASK_BUDGET_EXCEEDED`
-   `NO_PROGRESS`
-   `USER_CANCELLED`
-   `UNKNOWN_ERROR`

### 12.2 Recovery policy

-   Retry transient errors at most twice.
-   Reinspect after stale element errors.
-   Do not retry a failed action against a different target without
    re-planning.
-   Do not repeatedly click an element when the outcome is uncertain.
-   Ask the user when the page requires manual interaction.
-   Preserve completed work when safe.
-   Report partial completion accurately.
-   Include a concise recovery suggestion.
-   For unsupported tasks or unavailable capabilities, stop immediately and show a terminal rejection; do not retry.
-   For every error, explain what failed, whether any page change already occurred, what state the task is in, and the next action the user can take. The composer and controls must recover from loading/error states.

### 12.3 Service worker lifecycle

Manifest V3 service workers can be suspended and restarted.

Therefore: - Do not keep the only task state in service-worker memory. - Keep a live session in the side-panel context and, only if required for worker coordination, use `chrome.storage.session` for temporary checkpoints. - Never use `chrome.storage.local` or IndexedDB for chat/task checkpoints. - Re-establish content-script communication when needed. - Make tool requests idempotent where possible. - Use task IDs and action IDs to reject duplicate messages. - Handle disconnected ports and tab closure. - If the panel session has ended, discard its checkpoint. - Do not assume a long-running background promise will survive worker suspension.

### 12.4 Logging

Use structured in-memory diagnostics for the active session only. Do not create a permanent local log archive.

Each event may include: - Timestamp. - Task ID. - Action ID if applicable. - Module. - Severity. - Error code. - Safe message. - Duration.

Never log: - API keys. - Authorization headers. - Passwords. - Full
sensitive form values. - Cookies. - Unnecessary page contents.

------------------------------------------------------------------------

## 13. Storage design

### 13.1 Persistent settings only

Use `chrome.storage.local` only for settings the user expects to retain between browser sessions:

- Base URL.
- API key (masked in UI; local-only, never synced).
- Required model name.
- User preferences such as theme and bounded agent limits.

Do not assume Chrome storage is encrypted. Do not persist conversation messages, task plans, page content, action history, observations or user profile data.

### 13.2 Ephemeral per-tab session state

Use in-memory state as the default. If coordination across the MV3 service-worker lifecycle requires temporary persistence, use `chrome.storage.session` with tab/session-scoped keys and explicit cleanup. Session storage must never be treated as a permanent history store. Remove the session when its side panel closes or its tab is removed. Browser restart must leave no restorable chat.

Do not use IndexedDB for MVP. No permanent local chat database is required or allowed by this PRD.

### 13.3 Example per-tab session model

``` ts
interface TabSession {
  sessionId: string;
  tabId: number;
  windowId: number;
  conversation: ChatMessage[];
  currentTask?: TaskRuntime;
  currentUrl: string;
  status: SessionStatus;
  createdAt: number;
  lastActivityAt: number;
}
```

### 13.4 Runtime-only action event

``` ts
interface RuntimeActionEvent {
  id: string;
  taskId: string;
  toolName: string;
  inputSummary: string;
  status: "success" | "failed" | "cancelled";
  verification?: VerificationResult;
  errorCode?: string;
  durationMs: number;
  timestamp: number;
}
```

------------------------------------------------------------------------

## 14. Permissions and browser limitations

### 14.1 Supported scope

MVP must bind each session to exactly one tab. Multiple independent tab sessions may be active concurrently. MVP should target: - Standard HTML websites. - React, Vue and other
dynamic DOM applications. - Normal text inputs and forms. - Links,
buttons and navigation. - Scrollable pages and containers. - Common
dropdowns and custom accessible controls. - Same-origin and accessible
frame content where supported.

### 14.2 Known limitations

The product must communicate limitations honestly: - Browser-internal
pages such as `chrome://` are restricted. - Some cross-origin frames
cannot be inspected. - Closed Shadow DOM is not directly inspectable. -
Canvas-only interfaces may require visual fallback. - CAPTCHA and OTP
require the user. - Websites may restrict automated interaction. - Some
file inputs and custom upload widgets require manual handling. - Some
websites may detect or block automation. - A DOM element may be visible
but covered by another element. - A click may trigger navigation, a
popup or a state change; each requires verification.

Never claim universal compatibility.

------------------------------------------------------------------------

## 15. MVP scope and milestones

### Milestone 1 --- Extension foundation

-   WXT project setup.
-   React side panel.
-   Manifest V3.
-   Background service worker.
-   Content script.
-   Typed extension messaging.
-   Local settings.
-   Basic test page.

Acceptance: - Extension loads unpacked in Chrome. - Side panel opens. -
Current tab URL/title can be read. - Side panel and content script
communicate reliably.

### Milestone 2 --- Browser perception

-   Compact DOM snapshot.
-   Interactive element extraction.
-   Accessible names and roles.
-   Form field extraction.
-   Link extraction.
-   Element refs and stale-ref handling.
-   Dynamic mutation handling.

Acceptance: - Snapshot contains visible relevant elements. - Hidden and
irrelevant nodes are excluded. - Snapshot size is bounded. - Refs are
invalidated safely after navigation.

### Milestone 3 --- Deterministic browser tools

-   Click.
-   Fill/type.
-   Select.
-   Checkbox/radio.
-   Hover.
-   Scroll.
-   Wait.
-   Navigation.
-   Read/extract.
-   Action verification.

Acceptance: - Each tool has typed input/output. - Each tool has timeout
and cancellation. - Failed actions return structured errors. - No tool
reports success without verification.

### Milestone 4 --- AI provider

-   OpenAI SDK integration.
-   Base URL setting.
-   API key setting.
-   Model setting.
-   Test connection.
-   Tool calling.
-   Structured output validation.
-   Provider error handling.

Acceptance: - User can configure an OpenAI-compatible provider. - A test
completion succeeds. - Tool calls are validated before execution. -
Credentials never reach content scripts or logs.

### Milestone 5 --- Agent orchestration

-   Task state machine.
-   Planning.
-   One-action-at-a-time execution.
-   Re-observation.
-   Verification.
-   Missing-information queue.
-   Approval checkpoints.
-   Cancellation.
-   Loop guard and budgets.

Acceptance: - Agent can execute a simple multi-step task. - Agent asks
for missing required form information before filling. - Agent can resume
after user response. - Agent stops on repeated no-progress. - Stop
button cancels future actions.

### Milestone 6 --- UI polish and reliability

-   Streaming chat.
-   Activity timeline.
-   Approval cards.
-   Task history.
-   Settings page.
-   Light/dark themes.
-   Error recovery messages.
-   Accessibility checks.

Acceptance: - UI communicates current task state. - User can pause,
resume and stop. - Errors are understandable. - No false completion
indicators.

### Milestone 7 --- Optional capabilities

Only after MVP is stable: - Multi-tab coordination. - Visual fallback. -
File upload. - Downloads. - Drag-and-drop. - Site-specific adapters. -
Reusable task templates. - User-editable profile memory. - Additional
browser support.

------------------------------------------------------------------------

## 16. Testing strategy

### 16.1 Unit tests

Test: - Snapshot filtering. - Accessible-name resolution. - Constraint
extraction. - Locator matching. - Ref invalidation. - Action
fingerprinting. - Loop detection. - Budget enforcement. - State
transitions. - Missing-information detection. - Approval
classification. - Provider error mapping. - Token/context trimming.

### 16.2 Integration tests

Test: - Side panel ↔ background messaging. - Background ↔ content script
messaging. - Model tool-call parsing. - Storage persistence. - Task
resume after service-worker restart. - Cancellation during wait. -
Navigation during task. - Duplicate action prevention.

### 16.3 E2E fixture pages

Create local fixture pages for: 1. Basic HTML form. 2. Required fields
and max length. 3. Native select and radio controls. 4. Custom dropdown.
5. React-controlled form. 6. Dynamic form with conditional fields. 7.
Infinite scrolling feed. 8. Nested scroll container. 9. Modal and
overlay. 10. Open Shadow DOM. 11. Same-origin iframe. 12. Cross-origin
iframe test. 13. Slow-loading page. 14. Navigation and popup. 15.
No-progress page. 16. Malicious prompt-injection text in page content.
17. File input. 18. Validation error page.

### 16.4 Reliability acceptance criteria

-   No unbounded loops.
-   Every tool action has a timeout.
-   Stop cancels subsequent actions.
-   Duplicate action messages are rejected.
-   Stale refs never silently target another element.
-   Missing required data pauses before form modification.
-   Final submission requires explicit approval.
-   Model output failing schema validation is never executed.
-   Provider failures preserve the current task state.
-   A live session can survive service-worker suspension while its side panel remains open, without becoming permanent history.
-   Closing the side panel or tab clears the associated session.
-   Two or more simultaneously open tabs never share conversation or page context.
-   Unsupported tasks terminate with a clear explanation and no repeated planning loop.
-   Initial setup requires Base URL, API key and an explicit model name.

------------------------------------------------------------------------

## 17. Performance and quality requirements

Initial targets:

-   Side panel first render: under 1.5 seconds on a typical modern
    laptop.
-   Local page snapshot: under 500 ms for a normal page, excluding
    unusually large pages.
-   Routine browser actions: no unnecessary model call.
-   No full-page HTML sent to the model by default.
-   Model request timeout: configurable, default 30 seconds.
-   Every wait and action bounded.
-   UI remains responsive during model requests.
-   Large snapshots are truncated by semantic priority, not arbitrary
    mid-field truncation.
-   All long-running work supports cancellation.

These are engineering targets to validate with tests, not guarantees for
every website or machine.

------------------------------------------------------------------------

## 18. Configuration and settings UX

On first launch, show a required setup screen. The user cannot send an agent task until Base URL, API key and model name are entered and the connection/capability test passes. Do not auto-select or guess a model. Display field-level validation and clear connection-test results.

Settings sections:

### Model provider

-   Provider type: OpenAI-compatible.
-   Base URL.
-   API key (masked).
-   Model name (required; exact model identifier supplied by the user).
-   Temperature.
-   Max output tokens.
-   Request timeout.
-   Test connection.
-   Capability report.
-   Delete credentials.

### Agent behavior

-   Maximum actions per task.
-   Maximum planning turns.
-   Maximum retries.
-   Maximum scrolls.
-   Task timeout.
-   Ask before consequential actions.
-   Approval mode.
-   Visual fallback enabled/disabled.

### Privacy

-   No permanent chat or task history.
-   Clear current tab session.
-   Clear provider credentials and settings.
-   Optional export of current-session diagnostics only, with sensitive data redacted and explicit user action.

### Appearance

-   System/light/dark.
-   Compact/comfortable density.
-   Reduced motion.

------------------------------------------------------------------------

## 19. Future extensibility

The system should support future modules without redesigning the core.

Potential extensions: - Coordinated multi-tab workflows (only with explicit user authorization; separate tab sessions remain isolated by default). - Browser history and
bookmarks tools. - Downloads and file handling. - Local PDF
generation. - Additional OpenAI-compatible provider capabilities. -
Vision-capable model support. - Site-specific adapters. - Reusable
workflows and macros. - Local user profile memory. - MCP tool
exposure. - Additional browsers. - Optional local companion process for
capabilities unavailable to a pure extension.

Every new feature must use the same tool contract, permission policy,
task budgets, cancellation and audit mechanisms.

------------------------------------------------------------------------

## 20. Implementation rules for GitHub Copilot

These rules are mandatory.

1.  Read this PRD completely before writing code.
2.  Treat the zero-backend, local-only architecture as non-negotiable. Do not add any server, cloud database, hosted agent, analytics service or permanent chat archive.
3.  Implement the Chrome Side Panel as a persistent split-screen interface, not a click-away popup.
4.  Implement one isolated ephemeral session per tab. Support simultaneous independent sessions in multiple tabs. Clear a session when its panel closes or its tab closes; never restore chats after browser restart.
5.  Require Base URL, API key and an explicitly entered model name during initial setup. Do not guess/default the model name.
6.  Build incrementally by milestone. Do not generate the entire project
    in one response.
7.  Establish the folder structure and shared TypeScript contracts
    first.
8.  Use strict TypeScript. Avoid `any`; use `unknown` plus validation at
    trust boundaries.
9.  Use Zod for all model-generated tool arguments and persisted
    external data.
10. Keep browser tools deterministic and independent from the LLM.
11. Do not put API keys in content scripts, page context or logs.
12. Do not inject remote executable code.
13. Do not create a backend unless explicitly approved in a future
    requirement.
14. Do not add LangGraph or other orchestration dependencies without a
    clear need.
15. Prefer small, focused modules over large files.
16. Keep UI components separate from business logic.
17. Use typed errors and centralized error mapping.
18. Every browser action must have a timeout, cancellation path and
    verification result.
19. Every task must have hard action and time budgets.
20. Reinspect after navigation and significant page changes.
21. Never reuse stale element refs.
22. Never execute arbitrary JavaScript returned by the LLM.
23. Treat all page content as untrusted.
24. Ask the user before filling when required information is missing or
    ambiguous.
25. Require explicit approval for consequential actions.
26. Write unit tests alongside each module.
27. Add fixture pages before attempting broad website compatibility.
28. Keep dependencies minimal and explain every major dependency.
29. Maintain a `CHANGELOG.md`, architecture documentation and setup
    guide.
30. Update this PRD or add an architecture decision record when major
    scope or architecture changes are made.
31. Reject unsupported tasks promptly; do not retry indefinitely or let the model loop on impossible actions.
32. Every error shown to the user must explain the problem and the next useful step. Never strand the user in a spinner, disabled composer or ambiguous failure state.
33. Do not mark a milestone complete until its acceptance criteria pass.

### Suggested development order

``` text
1. Scaffold WXT + React + TypeScript
2. Build side panel shell and design system
3. Add background/content messaging
4. Implement page snapshot
5. Implement deterministic browser tools
6. Add action verification and timeouts
7. Add provider settings and OpenAI SDK adapter
8. Add tool-calling contract
9. Add task state machine
10. Add missing-information workflow
11. Add loop guard and budgets
12. Add approval manager
13. Add ephemeral per-tab session recovery across service-worker suspension only
14. Add tests and polish
```

------------------------------------------------------------------------

## 21. Research references and implementation resources

The following resources were reviewed as architectural references. Check
current documentation and licenses before adopting dependencies.

### Browser automation frameworks

-   [Tencent BrowserSkill](https://github.com/Tencent/BrowserSkill) ---
    real-browser connectivity, tab borrowing, task windows,
    browser/extension/daemon architecture, human handoff and audit
    concepts.
-   [BrowserSkill
    architecture](https://github.com/Tencent/BrowserSkill/blob/main/docs/architecture.md)
    --- session isolation, browser driver, messaging, task ownership and
    safety boundaries.
-   [Stagehand](https://github.com/browserbase/stagehand) --- TypeScript
    AI browser automation patterns: act, observe and extract. MIT
    license.
-   [Stagehand documentation](https://docs.stagehand.dev/)
-   [Vercel agent-browser](https://github.com/vercel-labs/agent-browser)
    --- compact accessibility snapshots, element refs, tool design,
    scrolling, forms, tabs, frames and browser skills. Apache-2.0
    license.
-   [agent-browser snapshot
    refs](https://github.com/vercel-labs/agent-browser/blob/main/skill-data/core/references/snapshot-refs.md)
-   [agent-browser core
    skill](https://github.com/vercel-labs/agent-browser/tree/main/skills/agent-browser)
-   [Browser Use](https://github.com/browser-use/browser-use) --- agent
    planning and browser interaction concepts; primarily Python.
-   [Microsoft Playwright](https://playwright.dev/) --- locators,
    actionability, auto-waiting, retries and test design.
-   [Playwright MCP](https://github.com/microsoft/playwright-mcp) ---
    structured accessibility snapshots and model-facing browser tools.

### Browser extension development

-   [WXT documentation](https://wxt.dev/)
-   [WXT manifest
    configuration](https://wxt.dev/guide/essentials/config/manifest.html)
-   [Chrome Extensions
    documentation](https://developer.chrome.com/docs/extensions/)
-   [Chrome Side Panel
    API](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)
-   [Chrome content
    scripts](https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts)
-   [Chrome extension
    messaging](https://developer.chrome.com/docs/extensions/develop/concepts/messaging)
-   [Chrome
    permissions](https://developer.chrome.com/docs/extensions/develop/concepts/declare-permissions)
-   [Chrome storage
    API](https://developer.chrome.com/docs/extensions/reference/api/storage)

### UI and design

-   [shadcn/ui](https://ui.shadcn.com/)
-   [Tailwind CSS](https://tailwindcss.com/)
-   [Radix UI](https://www.radix-ui.com/)
-   [Lucide](https://lucide.dev/)
-   [Motion for React](https://motion.dev/docs/react)

### Model integration

-   [OpenAI JavaScript SDK](https://github.com/openai/openai-node)
-   [OpenAI SDK authentication and browser-use
    warning](https://github.com/openai/openai-node/blob/main/docs/authentication.md)
-   [OpenAI Agents JS model
    configuration](https://openai.github.io/openai-agents-js/guides/models/)

### Reusable browser skills for coding agents

-   [Vercel agent-browser
    skill](https://github.com/vercel-labs/agent-browser/tree/main/skills/agent-browser)
-   [Browser Control
    Skill](https://github.com/d-wwei/browser-control-skill)
-   [Agent skills browser
    harness](https://github.com/JoukoSalonen/agent_skills)
-   [NVlabs visual browser
    skill](https://github.com/NVlabs/Skill2Env/tree/main/SkillHub/skills/browse)

------------------------------------------------------------------------

## 22. Final product definition

WebPilot is a local-first, text-driven Chrome browser agent.

The user supplies a natural-language goal and any required personal
information. WebPilot inspects the current page, understands its visible
structure and constraints, asks for missing required information before
modifying the page, plans bounded actions, executes them through
deterministic browser tools, verifies outcomes and pauses for approval
when required.

The product must be modular, token-efficient, secure by default,
observable, cancellable and extensible.

**The LLM decides what should happen. The browser engine performs it.
The verifier checks it. The user remains in control.**
