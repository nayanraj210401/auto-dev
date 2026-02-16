# Auto-Dev: Implementation Plan

## Context

The `auto-dev` project directory is empty (greenfield). We're building a local-first AI orchestration layer that augments GitHub's web UI with agent activity visibility. The system maps Issues → Agents → Plans → Code → PRs → Judges with human control at every gate.

**Clarified workflow:**
1. User assigns agent to a GitHub Issue from the issue page
2. Orchestrator sends issue context to a CLI agent (Claude/Cursor) in **plan-only mode** (`--print`)
3. Plan is rendered in a UI panel on the issue page with **Edit** / **Approve** buttons
4. If edited → re-plan with edits. If approved → coding agent executes the plan
5. Status updates stream to the issue page during coding
6. When done → **Create Draft PR** button appears on the issue page
7. (Phase 2) Judges review the PR, exchange feedback with orchestrator/coder (max 2 cycles)
8. (Phase 2) PR page shows per-commit judge conversations; review comment validation button
9. (Phase 3) Backend learns from plan edits to improve future prompts

**CLI support:** Both `claude` and `cursor` CLIs from day one, agent-agnostic spawner.

**Two LLM layers:**
- **Coding agents** = Claude Code CLI / Cursor CLI (spawned as subprocesses for plan + code)
- **Orchestrator LLM** = OpenAI / Anthropic / Ollama (via LangChain.js) — used for orchestrator reasoning, prompt construction, and judge logic (Phase 2). Runs locally, API keys stored in backend `.env`.

**First-time setup:** Extension popup shows an onboarding wizard on first use:
1. GitHub username
2. Local projects directory (where repos are cloned)
3. Orchestrator LLM provider (OpenAI / Anthropic / Ollama) + API key

Settings stored in backend config via REST API. Extension stores a `setup_complete` flag in `chrome.storage.local`.

---

## Project Structure

```
auto-dev/
├── package.json                       # npm workspaces root
├── tsconfig.base.json                 # Shared TS config
├── .gitignore
├── .env.example
├── shared/
│   ├── package.json
│   ├── tsconfig.json
│   └── types.ts                       # Protocol types (WsMessage, Issue, Agent, Plan, etc.)
├── packages/
│   ├── backend/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts               # HTTP + WebSocket server entry
│   │       ├── config.ts              # Env config loader
│   │       ├── types.ts               # Backend-internal types
│   │       ├── db/
│   │       │   ├── schema.sql         # SQLite DDL
│   │       │   └── connection.ts      # better-sqlite3 singleton + migration
│   │       ├── routes/
│   │       │   ├── issues.ts          # Issue CRUD
│   │       │   ├── agents.ts          # Agent list + logs
│   │       │   ├── assignments.ts     # Assign/stop agent
│   │       │   ├── plans.ts           # Plan CRUD + approve/edit
│   │       │   └── config.ts          # GET/PUT setup config (username, projects dir, LLM provider)
│   │       ├── ws/
│   │       │   ├── server.ts          # WebSocket server setup
│   │       │   └── handlers.ts        # Message routing + broadcast
│   │       ├── orchestrator/
│   │       │   ├── llm.ts             # LangChain.js client: init provider from config
│   │       │   ├── tools.ts           # LangChain tool definitions (scan_local_repos, read_repo_files, assign_coding_agent, etc.)
│   │       │   ├── planner.ts         # Orchestrator planning agent: uses tools + LLM to generate plan
│   │       │   ├── coder.ts           # Code execution: spawns CLI with approved plan + cross-repo dirs
│   │       │   └── pr-creator.ts      # Draft PR creation via GitHub API
│   │       ├── agents/
│   │       │   ├── registry.ts        # In-memory agent map + DB sync
│   │       │   ├── spawner.ts         # child_process.spawn wrapper (claude/cursor agnostic)
│   │       │   ├── lifecycle.ts       # Orchestration: branch → plan → approve → code → PR
│   │       │   └── git-ops.ts         # Branch creation, commit parsing, safety guards
│   │       └── github/
│   │           ├── token.ts           # Encrypted PAT storage
│   │           └── api.ts             # GitHub API client (create draft PR, etc.)
│   └── extension/
│       ├── package.json
│       ├── tsconfig.json
│       ├── vite.config.ts             # Vite + CRXJS
│       ├── manifest.json              # Chrome MV3 manifest
│       └── src/
│           ├── background/
│           │   └── service-worker.ts  # WS connection to backend, message relay
│           ├── content/
│           │   ├── detector.ts        # URL parse + DOM extraction
│           │   ├── injector.ts        # Mount panels into GitHub sidebar/body
│           │   └── styles.css         # GitHub Primer-matching styles
│           ├── components/
│           │   ├── AgentPanel.ts      # Agent assignment panel (sidebar)
│           │   ├── PlanViewer.ts      # Plan display with Edit/Approve buttons
│           │   ├── StatusPanel.ts     # Coding progress + Create Draft PR button
│           │   ├── StatusBadge.ts     # Colored status indicator
│           │   ├── OnboardingWizard.ts # First-time setup: username, projects dir, LLM provider
│           │   └── Dashboard.ts       # Issue list with agent states (popup)
│           ├── lib/
│           │   ├── messaging.ts       # chrome.runtime message helpers
│           │   └── api.ts             # Typed REST client for backend
│           └── popup/
│               ├── popup.html         # Extension popup shell
│               └── popup.ts           # Mounts Dashboard
```

---

## Key Design Decisions

| Decision | Rationale |
|----------|-----------|
| **npm workspaces** monorepo | Native Node 20 support, no extra tooling |
| **No Express/Fastify** — raw `http.createServer` | ~12 REST endpoints; simple router avoids framework dependency |
| **Vanilla DOM** for extension UI (no React) | ~5 components; uses GitHub's existing Primer CSS vars for visual match |
| **WebSocket primary, REST fallback** | Real-time plan/status streaming needs push; REST serves popup |
| **`better-sqlite3`** (synchronous) | Simple, fast, no async overhead for local-only DB |
| **Vite + CRXJS** for extension build | Best MV3 content script bundling + HMR support |
| **`-p` + `stream-json`** for non-interactive | Both `claude -p` and `agent -p` support `--output-format stream-json` for structured streaming |
| **`--permission-mode plan` / `--mode plan`** | Claude uses `--permission-mode plan`, Cursor uses `--mode plan` — both restrict to read-only |
| **Unified spawner abstraction** | Maps `{ cli, mode, prompt }` → CLI-specific flags; same `stream-json` output parsing for both |
| **LangChain.js** for orchestrator LLM | Supports OpenAI, Anthropic, and Ollama with unified interface; handles streaming, retries |
| **Popup onboarding wizard** | First extension click shows setup flow; stores config in backend DB via REST |
| **Poll git log every 5s** for commits | Simpler and more reliable than fs.watch on .git internals |

---

## Database Schema (SQLite)

**Tables:**

- **`issues`** — `id`, `repo` (composite unique), `title`, `body`, `labels` (JSON), `assignees` (JSON), `status`, `created_at`, `last_viewed`
- **`agents`** — `agent_id` (PK), `display_name`, `cli_command` (e.g. "claude", "cursor"), `agent_type` (planner/coder), `agent_status` (idle/planning/coding/blocked/error), `created_at`
- **`assignments`** — `id`, `agent_id`, `issue_id`, `repo`, `branch`, `status` (planning/awaiting_approval/coding/done/stopped/error), `assigned_at`, `completed_at`
- **`plans`** — `id`, `assignment_id`, `version` (incrementing), `content` (markdown text), `status` (draft/edited/approved/rejected), `user_edits` (text, nullable — stores what the user changed), `created_at`
- **`agent_commits`** — `id`, `assignment_id`, `commit_hash` (unique), `message`, `agent_id`, `issue_id`, `repo`, `files_changed`, `created_at`
- **`agent_logs`** — `id`, `agent_id`, `assignment_id`, `level`, `message`, `created_at`
- **`config`** — `key` (PK), `value` (text) — stores: `github_username`, `projects_dir`, `llm_provider` (openai/anthropic/ollama), `llm_api_key` (encrypted), `ollama_base_url`, `setup_complete`

---

## Communication Protocol

**WebSocket messages** (extension ↔ backend):

| Direction | Type | Purpose |
|-----------|------|---------|
| ext → be | `issue_detected` | User navigated to a GitHub issue |
| ext → be | `assign_agent` | User clicked Assign in sidebar panel |
| ext → be | `stop_agent` | User clicked Stop |
| ext → be | `edit_plan` | User edited the plan and submitted changes |
| ext → be | `approve_plan` | User clicked Approve on the plan |
| ext → be | `create_draft_pr` | User clicked Create Draft PR |
| ext → be | `get_agent_logs` | Request log lines |
| be → ext | `agent_status_changed` | Status transition (planning/coding/done/etc.) |
| be → ext | `plan_ready` | Plan generated, includes markdown content |
| be → ext | `plan_updated` | Re-planned after user edits |
| be → ext | `coding_progress` | Streaming status during code execution |
| be → ext | `new_commit` | Agent made a commit |
| be → ext | `coding_complete` | Agent finished coding, ready for Draft PR |
| be → ext | `draft_pr_created` | PR URL + details |
| be → ext | `agent_logs` | Log lines response |
| be → ext | `error` | Error with code + message |

**REST endpoints** (~12 total):

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/issues` | List tracked issues |
| GET | `/api/issues/:repo/:id` | Single issue with assignment/plan state |
| POST | `/api/issues` | Upsert from extension |
| GET | `/api/agents` | List registered agents |
| GET | `/api/agents/:id/logs` | Recent log lines |
| POST | `/api/assignments` | Create assignment (triggers planning) |
| DELETE | `/api/assignments/:id` | Stop assignment |
| GET | `/api/plans/:assignment_id` | Get current plan for assignment |
| POST | `/api/plans/:assignment_id/edit` | Submit edited plan |
| POST | `/api/plans/:assignment_id/approve` | Approve plan (triggers coding) |
| POST | `/api/assignments/:id/create-pr` | Create draft PR |
| GET | `/api/config` | Get current config (setup state, provider, etc.) |
| PUT | `/api/config` | Save setup config (username, projects dir, LLM provider, API key) |
| GET | `/api/health` | Health check |

---

## Orchestrator Agent Tools

The orchestrator is an LLM agent (via LangChain.js) with access to these tools:

| Tool | Phase | Description |
|------|-------|-------------|
| `scan_local_repos` | Plan | Lists all repos in `projects_dir`, returns repo names + brief description (from README or package.json) |
| `read_repo_files` | Plan | Reads files from any local repo in `projects_dir` — for cross-repo research |
| `parse_issue_context` | Plan | Extracts structured data from issue: title, body, labels, mentioned repos, code snippets |
| `assign_coding_agent` | Code | Spawns a coding CLI (Claude/Cursor) with the approved plan, target repo, and optional `--add-dir` for cross-repo access |
| `monitor_coding_progress` | Code | Checks agent process status, recent commits, log output |
| `stop_coding_agent` | Code | Kills the coding agent subprocess |
| `create_draft_pr` | PR | Creates a GitHub draft PR via API, links to issue |
| `submit_to_judge` | Judge (Phase 2) | Sends PR/commits to judge agent for review |

### Cross-Repo Research

The orchestrator can research across multiple local repos during planning:

1. **Repo discovery**: Orchestrator scans `projects_dir` to list available repos
2. **Issue hints**: User can mention repo names in the issue body (e.g., "Reference the auth patterns in `backend-api` repo"). Orchestrator parses these.
3. **Planning phase**: Orchestrator uses `read_repo_files` to explore relevant repos and include findings in the plan
4. **Coding phase**: Orchestrator passes additional repo paths to the coding CLI:
   - Claude: `--add-dir /path/to/other/repo` (gives read access to other repos)
   - Cursor: equivalent directory inclusion
5. **Coding agent** only writes to the target issue's repo — other repos are read-only context

---

## CLI Integration Detail (verified from docs)

### Claude Code CLI (`claude`)
```bash
# Plan generation (non-interactive, stdout output):
claude -p \
  --output-format stream-json \
  --permission-mode plan \
  --append-system-prompt "Create an implementation plan for this issue. Do not write code." \
  --max-turns 10 \
  --tools "Read,Grep,Glob" \
  "Issue #{id}: {title}\n\n{body}"

# Code execution (non-interactive, full tools):
claude -p \
  --output-format stream-json \
  --append-system-prompt "Execute this approved plan. Make commits with trailers." \
  --allowedTools "Bash(git add *)" "Bash(git commit *)" "Read" "Edit" "Write" "Grep" "Glob" \
  --max-turns 50 \
  "Execute plan:\n{approved_plan_content}"

# Resume a session for edit-replan:
claude -p --resume {session_id} \
  --output-format stream-json \
  "The user has edited the plan. Here are their changes: {user_edits}. Create a revised plan."
```
Key flags: `-p` (print/non-interactive), `--output-format stream-json` (streaming structured output), `--permission-mode plan` (read-only exploration), `--append-system-prompt`, `--tools` (restrict tools), `--allowedTools`, `--max-turns`, `--session-id`, `--resume/-r`

### Cursor CLI (`agent`)
```bash
# Plan generation (non-interactive, stdout output):
agent -p \
  --output-format stream-json \
  --mode plan \
  "Issue #{id}: {title}\n\n{body}"

# Code execution (non-interactive, full agent mode):
agent -p \
  --output-format stream-json \
  --mode agent \
  "Execute plan:\n{approved_plan_content}"

# Resume for edit-replan:
agent --resume={session_id} -p \
  --output-format stream-json \
  --mode plan \
  "The user has edited the plan. Here are their changes: {user_edits}. Create a revised plan."
```
Key flags: `-p` (print/non-interactive), `--output-format stream-json|json|text`, `--mode plan|agent|ask`, `--model`, `--resume`

### Spawner Abstraction

Both CLIs share the same `-p` + `--output-format stream-json` pattern. The spawner maps a unified config to CLI-specific flags:

```typescript
// In spawner.ts — unified interface
interface SpawnConfig {
  agent_id: string;
  cli: 'claude' | 'agent';      // claude = Claude Code, agent = Cursor
  mode: 'plan' | 'code';
  prompt: string;
  cwd: string;                    // repo working directory
  sessionId?: string;             // for resume/replan
  maxTurns?: number;
  systemPromptAppend?: string;
  tools?: string[];               // tool restrictions
}

// Builds CLI args per tool:
// Claude plan: ["claude", "-p", "--output-format", "stream-json", "--permission-mode", "plan", ...]
// Cursor plan: ["agent", "-p", "--output-format", "stream-json", "--mode", "plan", ...]
// Claude code: ["claude", "-p", "--output-format", "stream-json", "--append-system-prompt", ..., ...]
// Cursor code: ["agent", "-p", "--output-format", "stream-json", "--mode", "agent", ...]
```

Output parsing: Both emit `stream-json` which gives structured events. The spawner reads stdout line-by-line, parses JSON events, and emits normalized events to the orchestrator.

---

## Workflow Detail

### Step 1: Issue Detection + Agent Assignment
- User opens GitHub issue page → extension detects issue from URL
- Extension injects **AgentPanel** in sidebar (after Development section)
- User selects CLI (Claude/Cursor) from dropdown, clicks **Assign**
- Backend creates branch `feature/issue-{id}`, records assignment, updates status to `planning`

### Step 2: Plan Generation
- Backend orchestrator spawns CLI in **plan mode**:
  - Claude: `claude -p --permission-mode plan --output-format stream-json --tools "Read,Grep,Glob" ...`
  - Cursor: `agent -p --mode plan --output-format stream-json ...`
- Streams stdout `stream-json` events to capture:
  - What files the agent reads/explores (shown in UI as "researching...")
  - Final plan output (markdown)
- Stores plan in `plans` table (version 1, status: draft)
- Stores `session_id` from CLI output for potential resume
- Sends `plan_ready` via WebSocket → extension renders PlanViewer

### Step 3: Plan Review UI
- Extension renders **PlanViewer** component below the issue body area
- Shows: plan markdown (rendered), what the agent explored
- Two buttons: **Edit** and **Approve**
- **Edit**: opens inline textarea, user modifies text, submits → backend re-invokes CLI with `--resume {session_id}` + user edits as new prompt → new plan version stored → `plan_updated` sent to extension
- **Approve**: backend updates plan status to `approved`, triggers coding phase
- Max 5 plan versions per assignment (prevents infinite edit loops)

### Step 4: Code Execution
- Backend orchestrator spawns CLI in **full agent mode**:
  - Claude: `claude -p --output-format stream-json --append-system-prompt "Execute this plan..." ...`
  - Cursor: `agent -p --mode agent --output-format stream-json ...`
- Streams `stream-json` events → backend parses and broadcasts:
  - `coding_progress`: what the agent is doing (reading, writing, testing)
  - `new_commit`: detected via git log polling (every 5s)
- **StatusPanel** shows real-time on the issue page:
  - Current activity status
  - Commits made so far with messages
  - Files changed count
- Agent commits include git trailers: `Agent: <agent-id>`, `Issue: #<id>`

### Step 5: Draft PR Creation
- When coding completes (CLI exits 0), `coding_complete` sent to extension
- **StatusPanel** shows **Create Draft PR** button
- User clicks → backend calls GitHub API (`POST /repos/{owner}/{repo}/pulls` with `draft: true`)
- Links PR to issue via body text (`Closes #{id}`)
- Sends `draft_pr_created` with PR URL → shown in StatusPanel

---

## GitHub DOM Selectors (verified Feb 2026)

These selectors were captured from a live GitHub issue page.

**Issue data extraction:**
| Data | Selector | Notes |
|------|----------|-------|
| Title | `[data-testid="issue-title"]` | `<bdi>` element inside `h1` |
| Issue body | `[data-testid="issue-body-viewer"] .markdown-body` | First comment body |
| Labels | `[data-testid="issue-labels"] a` | Each `<a>` contains label text |
| Assignees | `[data-testid="sidebar-assignees-section"] a[href]` | Profile links |

**Sidebar injection:**
| Element | Selector |
|---------|----------|
| Sticky sidebar | `[data-testid="sticky-sidebar"]` |
| Sidebar content | `.IssueSidebar-module__sidebarContent__*` (CSS module — use fallback) |
| Development section | `[data-testid="sidebar-development-section"]` |
| All section containers | `data-testid="sidebar-*-section"` pattern |

**Injection strategy:**
1. **AgentPanel** (sidebar): Insert after `[data-testid="sidebar-development-section"]`
2. **PlanViewer** (main content area): Insert after `[data-testid="issue-body"]` or before the timeline
3. **StatusPanel** (main content area): Same location as PlanViewer, replaces it during coding
4. Fallback: Find `[data-testid="sticky-sidebar"]` → first child with 5+ children → append

**SPA navigation:** `turbo-frame#repo-content-turbo-frame` exists. Use `MutationObserver` + URL change detection.

---

## Phase 1 Implementation Order (8 Milestones)

### Milestone 1: Project Scaffold + Database
1. Root `package.json` (workspaces), `tsconfig.base.json`, `.gitignore`, `.env.example`
2. `shared/` — package.json, tsconfig.json, `types.ts` (all shared interfaces including Plan, Config types)
3. `packages/backend/` — package.json, tsconfig.json (deps: `better-sqlite3`, `ws`, `dotenv`, `langchain`, `@langchain/openai`, `@langchain/anthropic`, `@langchain/ollama`)
4. `packages/backend/src/config.ts` — env config loader
5. `packages/backend/src/db/schema.sql` — full DDL (issues, agents, assignments, plans, commits, logs, **config**)
6. `packages/backend/src/db/connection.ts` — DB init + migration
7. **Verify:** `npm install && npx tsx packages/backend/src/index.ts` creates DB with correct tables

### Milestone 2: REST API + Config
8. `packages/backend/src/index.ts` — HTTP server with router
9. `packages/backend/src/routes/config.ts` — GET/PUT config (setup state, username, projects dir, LLM provider, encrypted API key)
10. `packages/backend/src/routes/issues.ts` — GET/POST/PATCH
11. `packages/backend/src/routes/agents.ts` — GET agents, GET logs
12. `packages/backend/src/routes/assignments.ts` — POST/DELETE
13. `packages/backend/src/routes/plans.ts` — GET plan, POST edit, POST approve
14. **Verify:** curl PUT config, GET it back; POST an issue, GET it back; confirm DB round-trips

### Milestone 3: WebSocket Layer
14. `packages/backend/src/ws/server.ts` — WS server on same HTTP server
15. `packages/backend/src/ws/handlers.ts` — message routing, broadcasts
16. **Verify:** wscat connect, send `issue_detected`, verify DB update + broadcast

### Milestone 4: Agent Integration (Spawner + Git)
17. `packages/backend/src/agents/registry.ts` — in-memory map + DB sync
18. `packages/backend/src/agents/git-ops.ts` — branch ops, commit parsing, safety guards
19. `packages/backend/src/agents/spawner.ts` — child_process.spawn wrapper (claude + cursor)
20. `packages/backend/src/agents/lifecycle.ts` — full lifecycle orchestration
21. `packages/backend/src/github/token.ts` — encrypted PAT storage
22. **Verify:** register test agent, create branch, spawn + capture output

### Milestone 5: Orchestrator (Plan + Code + PR)
23. `packages/backend/src/orchestrator/llm.ts` — LangChain.js client: init OpenAI/Anthropic/Ollama based on config DB
24. `packages/backend/src/orchestrator/tools.ts` — LangChain tool definitions:
    - `scan_local_repos`: lists repos in `projects_dir` with metadata
    - `read_repo_files`: reads files from any local repo (for cross-repo research)
    - `parse_issue_context`: extracts structured issue data + mentioned repo hints
    - `assign_coding_agent`: spawns CLI subprocess
    - `monitor_coding_progress`: checks process + recent commits
    - `stop_coding_agent`: kills subprocess
    - `create_draft_pr`: GitHub API call
25. `packages/backend/src/orchestrator/planner.ts` — LangChain agent with tools: analyzes issue, scans repos, spawns CLI in plan mode (`-p --mode plan`), captures `stream-json`, stores plan
26. `packages/backend/src/orchestrator/coder.ts` — spawns CLI in code mode (`-p --mode agent`), passes `--add-dir` for cross-repo refs, streams status, tracks commits
27. `packages/backend/src/orchestrator/pr-creator.ts` — create draft PR via GitHub API, link to issue
28. `packages/backend/src/github/api.ts` — GitHub API client (create PR, etc.)
29. Wire orchestrator into lifecycle.ts, routes, and WS handlers
30. **Verify:** full backend flow: assign → orchestrator scans repos → plan generated → approve → coding with cross-repo context → PR created

### Milestone 6: Extension Core
29. `packages/extension/` — package.json, tsconfig.json, manifest.json, vite.config.ts
30. `packages/extension/src/lib/messaging.ts` — chrome.runtime helpers
31. `packages/extension/src/lib/api.ts` — typed REST client
32. `packages/extension/src/background/service-worker.ts` — WS bridge (reconnect + chrome.alarms keepalive)
33. `packages/extension/src/content/detector.ts` — URL parse + DOM extraction (MutationObserver for Turbo)
34. `packages/extension/src/content/styles.css` — Primer-based styles
35. `packages/extension/src/content/injector.ts` — sidebar + main content injection
36. **Verify:** load unpacked in Chrome, navigate to GitHub issue, confirm detection

### Milestone 7: Onboarding + UI Components
37. `packages/extension/src/components/OnboardingWizard.ts` — 3-step setup: GitHub username, projects directory, LLM provider (OpenAI/Anthropic/Ollama) + API key. Saves via `PUT /api/config`. Sets `chrome.storage.local` flag.
38. `packages/extension/src/components/StatusBadge.ts` — colored status indicator
39. `packages/extension/src/components/AgentPanel.ts` — sidebar: agent dropdown, assign/stop buttons, status
40. `packages/extension/src/components/PlanViewer.ts` — plan markdown display, Edit/Approve buttons, inline editor
41. `packages/extension/src/components/StatusPanel.ts` — coding progress, commits list, Create Draft PR button
42. **Verify:** first click shows onboarding → complete setup → navigate to issue → assign → see plan → edit/approve → coding status

### Milestone 8: Dashboard + Polish
43. `packages/extension/src/components/Dashboard.ts` — popup issue list with states
44. `packages/extension/src/popup/popup.html` + `popup.ts` — check `setup_complete` on load; if not set, show OnboardingWizard; otherwise show Dashboard
45. Extension icons (placeholder PNGs)
46. **Verify:** full E2E: first open → onboarding → issue → assign → plan → approve → code → create PR → see PR link

---

## Phase 2 Scope (PR + Judges) — build after Phase 1

- Judge engine: static checks (lint/test) + LLM judge
- Per-commit judge run records in DB
- Judge ↔ orchestrator ↔ coder feedback loop (max 2 cycles, then "Human Required")
- PR page extension: per-commit expandable judge panels
- Review comment validation button ("Does this review comment make sense?")
- PR overview panel (linked issue, agent, judge pass rate)

## Phase 3 Scope (Memory) — build after Phase 2

- Store plan edit history (what users change in plans)
- Track patterns in user edits to improve orchestrator prompts over time
- Key-value preference store + optional vector store for semantic recall

---

## Safety Guards

- Git operations in `git-ops.ts` block: `push --force`, `push -f`, `merge`, `rebase`, `reset --hard`, `clean -f`
- One agent per repo enforced in `lifecycle.ts`
- Token encrypted at rest with machine-derived AES-256-GCM key
- No automatic merges — human must approve PR merge
- Plan requires explicit human approval before coding starts
- Draft PR (not ready-for-review) — human controls PR state

## Key Risks & Mitigations

| Risk | Mitigation |
|------|-----------|
| GitHub DOM changes break selectors | Use `data-testid` attrs (stable); fallback chain in injector |
| MV3 service worker killed (5min idle) | `chrome.alarms` keepalive; graceful WS reconnect; "reconnecting..." UI |
| Orphan agent processes on backend crash | On startup, reconcile DB active assignments against running PIDs |
| Agent CLI interface varies | `agents` table stores `cli_command`; spawner is command-agnostic |
| `--print` output format differs between CLIs | Planner normalizes output; store raw + parsed versions |
| Plan edit loop could go forever | Max 5 plan versions per assignment; after that, require fresh assignment |

---

## Verification Plan

1. **Unit:** DB operations, route handlers, message parsing, plan version management
2. **Integration:** curl/wscat against running backend for: assign → plan → edit → approve → code → PR
3. **E2E:** Load extension → GitHub issue → assign agent → see plan → edit → approve → coding status → create draft PR
4. **Safety:** Attempt blocked git commands, verify rejection; verify plan approval gate blocks coding
