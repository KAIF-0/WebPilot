<div align="center">

# WebPilot

**A local-first, text-driven browser agent for Chrome & Brave**

Describe a task in plain language. WebPilot inspects the current page, plans bounded actions, and executes them with your approval.

</div>

---

## Overview

WebPilot is a Manifest V3 browser extension that runs as a persistent side panel beside your active tab. It uses your own OpenAI-compatible model endpoint to understand instructions, then interacts with the page through deterministic browser tools.

There is no WebPilot backend, no hosted account, and no permanent chat history. The only external requests are the model calls you configure.

## Features

- **Side panel workflow** — Persistent split-screen chat that stays open while you use the page.
- **Per-tab isolation** — Each tab gets its own temporary session, context, and task state.
- **Bring your own model** — Configure any OpenAI-compatible Base URL, API key, and exact model name.
- **DOM-first page understanding** — Compact semantic snapshots (roles, labels, form fields, links) instead of raw HTML dumps.
- **Deterministic browser tools** — Click, fill, type, select, scroll, press keys, extract links, read elements, wait, and navigate.
- **Bounded agent loop** — Step/time/retry/no-progress limits prevent runaway execution.
- **Human control** — Pause, resume, stop, answer follow-up questions, and approve consequential actions.
- **Missing-info handling** — Asks before filling when required/ambiguous information is missing; can interpret natural-language answers.
- **Local-only settings** — Provider config is stored in `chrome.storage.local`; session context is ephemeral.

## How It Works

```text
Side Panel (React)
      |
      v
Background Service Worker / Session Manager
      |
      v
Agent Orchestrator (plan -> act -> verify)
      |                         |
      v                         v
OpenAI-Compatible API      Content Script / DOM Tools
(your configured model)          |
                                 v
                           Current Browser Tab
```

1. You enter a task in the side panel.
2. WebPilot captures a compact snapshot of the current page.
3. The model chooses the next tool call.
4. The extension executes the tool, verifies the result, and continues within safety budgets.
5. If input is missing or an action is consequential, WebPilot pauses and asks you.

## Quick Start

### Prerequisites

- Node.js 18+ and npm
- Chrome or Brave (Manifest V3)

### Install & Build

```powershell
npm install
npm run build
```

### Load the Extension

1. Open `chrome://extensions` or `brave://extensions`.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select:

   ```text
   .output/chrome-mv3
   ```

### Configure Provider (Required)

1. Open a normal website tab.
2. Click the **WebPilot** extension icon to open the side panel.
3. Go to **Settings**.
4. Enter:
   - **Base URL** (e.g. `https://integrate.api.nvidia.com/v1` or your OpenAI-compatible endpoint)
   - **API key**
   - **Model name** (exact model ID)
5. Click **Test connection**.

> WebPilot will not start tasks until Base URL, API key, and model name are set and connection/tool-calling checks pass.

## Usage

Try prompts like:

```text
Fill this form using the details below. Ask me about anything missing before you start.
```

```text
Find the pricing section on this page and summarize the plans.
```

```text
Extract all visible internship links from this feed.
```

```text
Resume is uploaded manually now. Reinspect the page and click Submit.
```

### Controls

| Control | Behavior |
|---|---|
| **Send** | Start a task (or continue a finished/failed task with context) |
| **Stop** | Cancel the current task |
| **Pause / Resume** | Temporarily pause execution |
| **Clear session** | Clear the current tab's ephemeral session |
| **Approval prompt** | Approve or reject consequential actions |
| **Question prompt** | Provide missing/ambiguous information |

## Settings

| Setting | Description |
|---|---|
| Base URL | OpenAI-compatible API base URL |
| API key | Stored locally in extension storage |
| Model name | Exact model ID (required; never guessed) |
| Temperature / max tokens / timeout | Model request controls |
| Agent limits | Max actions, planning turns, retries, scrolls, task timeout, snapshot size |
| Ask before consequential actions | Approval gate for risky actions |
| Theme | Light / dark / system |

## Privacy & Safety

- **Local-first:** no WebPilot server or cloud agent runtime.
- **Ephemeral sessions:** tab chat/task state is cleared when the side panel closes or the tab closes.
- **No permanent chat archive:** settings are persisted; task conversations are not.
- **Scoped execution:** actions target the active tab session only.
- **Safety checks:** bounded budgets, no-progress detection, approval prompts for consequential actions.
- **Sensitive handling:** API keys are not sent to content scripts or page context.

> **Important:** Browser-side API keys are convenient for local BYOK use, but they are not as secure as server-side secrets. A compromised browser profile or malicious extension environment may expose locally stored credentials.

## Supported Scope (MVP)

- Standard web pages (`http`/`https`)
- Common forms, buttons, links, inputs, selects, checkboxes/radios
- Dynamic pages with visible DOM content
- Chrome and Brave (Chromium MV3)

## Limitations

- Browser internal pages (`chrome://`, extension pages, web store) are not controllable.
- CAPTCHA/OTP/login challenges require manual user action.
- Some cross-origin iframes/closed shadow DOM/custom widgets may be inaccessible.
- File uploads may require manual user handling depending on the site.
- Tool-calling quality depends on the selected model/provider.
- This is an MVP foundation; streaming, richer visual fallback, and full automated test coverage are still in progress.

## Development

```powershell
npm run dev      # Start WXT dev mode
npm run build    # Production build
npm run compile  # TypeScript typecheck
```

### Agent checks (no browser needed)

```powershell
npx -y tsx scripts/check-intent.ts
npx -y tsx scripts/check-routing.ts
npx -y tsx scripts/check-policy.ts
npx -y tsx scripts/check-findings.ts
npx -y tsx scripts/check-general-chat.ts
```

Build output:

```text
.output/chrome-mv3
```

## Project Structure

```text
entrypoints/
  sidepanel/        # React side panel UI
  background.ts     # MV3 service worker entry
  content.ts        # Content script entry

src/
  agent/            # Orchestrator, loop, budgets, decisions
  ai/               # OpenAI-compatible provider adapter
  background/       # Session manager, messaging, task wiring
  content/          # DOM snapshot and page tools
  storage/          # Settings/session persistence
  shared/           # Types, constants, utilities
```

## Troubleshooting

- **Connection test fails:** verify Base URL, API key, and exact model ID; ensure the model supports chat + tool calling.
- **"Tab not available" / restricted page:** switch to a normal `https://` page.
- **Task stops or gets stuck:** use a more specific instruction, reload the page, or increase limits in Settings.
- **Model loops or gives poor actions:** try a model with stronger tool-calling reliability.

---

<div align="center">

Built with WXT, React, TypeScript, and the OpenAI JavaScript SDK.

</div>
