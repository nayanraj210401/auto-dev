# Auto-Dev Build Status

Last updated: 2026-02-16

## 1) Project Snapshot

`auto-dev` is a local-first AI orchestration system that augments GitHub Issues with:
- agent assignment
- plan generation and human approval
- coding progress streaming
- draft PR creation

Current state: **Phase 1 mostly implemented and running**, with reliability hardening still in progress.

---

## 2) What Is Built

## 2.1 Monorepo + Shared Contracts
- npm workspaces monorepo is set up.
- Shared protocol types are implemented in `shared/types.ts`.
- TypeScript build/typecheck scripts are wired and working.

## 2.2 Backend Foundation
- Raw `http.createServer` API implemented.
- SQLite schema + init/migration implemented.
- Core routes implemented:
  - `/api/health`
  - `/api/config` (GET/PUT)
  - `/api/issues` (GET/POST/PATCH + detail)
  - `/api/agents` (+ logs)
  - `/api/assignments` (POST/DELETE + create-pr)
  - `/api/plans` (GET/edit/approve)
- WebSocket server implemented on `/ws`.
- WS message routing implemented for assign/edit/approve/stop/progress/pr/logs.

## 2.3 Agent + Orchestration
- Agent registry seeded with 2 coding agents:
  - `claude`
  - `cursor` (CLI command `agent`)
- Unified CLI spawner abstraction implemented.
- Planning lifecycle implemented:
  - assign -> plan mode -> store plan -> await approval
- Replan flow implemented using user edits.
- Coding lifecycle implemented:
  - approved plan -> code mode -> progress stream -> completion
- Draft PR creation implemented via GitHub API client.
- Cross-repo discovery/helpers implemented (`scan_local_repos`, path/context helpers).

## 2.4 Extension (MV3)
- Background service worker implemented with:
  - backend REST proxy messaging
  - backend WS bridge + reconnect
- GitHub issue page detection implemented (content script).
- Sidebar + timeline injection implemented.
- Core UI components implemented:
  - `AgentPanel`
  - `PlanViewer`
  - `StatusPanel`
  - `StatusBadge`
  - `Dashboard`
  - `OnboardingWizard`
- Popup implemented with tabs:
  - Issues
  - Settings
- Onboarding/config flow implemented with provider support:
  - OpenAI
  - Anthropic
  - Ollama (with base URL + model select)
  - OpenRouter (with model select)

## 2.5 UI/Styling Work Completed
- Popup layout width and readability improved.
- Timeline injection moved to issue activity timeline.
- Auto-Dev timeline row has avatar lane and comment-style structure.
- Styling updated to use GitHub/Primer tokens for better native blending.

## 2.6 Logging/Observability
- Backend structured logging added (`debug/info/warn/error`) via `BACKEND_LOG_LEVEL`.
- WS lifecycle logging added (connect/disconnect/send/broadcast).
- HTTP request logging added.
- Agent process logs added (spawn/stderr/exit).
- Agent DB logs improved with assignment-scoped entries.
- Agent logs endpoint supports `assignment_id` filtering.

---

## 3) In Progress / Recently Added Hardening

These reliability upgrades were added:
- cancellable agent run tracking by `assignment_id`
- stop flow sends kill signals to active agent process
- planner/coder timeout config (`PLANNER_TIMEOUT_MS`, `CODER_TIMEOUT_MS`)
- coding-time commit polling every 5s with live `new_commit` events
- extension keepalive + reconnect + REST polling fallback during active runs
- timestamp normalization for SQLite datetime strings in UI

---

## 4) Known Issues / Current Gaps

## 4.1 Environment-dependent CLI path issue
- Some runs show `Planner failed: spawn claude ENOENT`.
- Meaning: backend process cannot resolve `claude` binary in its PATH.
- Git binary path issue was already addressed earlier; CLI binary resolution hardening is still pending finalization.

## 4.2 Startup reconciliation
- Full crash-recovery reconciliation (active assignments vs running subprocesses/PIDs) is not complete yet.

## 4.3 Tests
- Unit/integration/E2E automated test coverage is not yet established.

## 4.4 Phase 2 and 3 not started
- Judge engine and PR-page judge UX not implemented yet.
- Memory/learning from plan edits not implemented yet.

---

## 5) Milestone Coverage (Phase 1)

Legend:
- ✅ Implemented
- 🟡 Partially implemented / needs hardening
- ❌ Not started

## Milestone 1: Scaffold + DB
- ✅ Implemented

## Milestone 2: REST + Config
- ✅ Implemented

## Milestone 3: WebSocket layer
- ✅ Implemented

## Milestone 4: Agent integration (Spawner + Git)
- 🟡 Implemented; remaining CLI PATH robustness and reconciliation hardening

## Milestone 5: Orchestrator plan/code/pr
- 🟡 Implemented core flow; still needs stronger failure/recovery guards

## Milestone 6: Extension core
- ✅ Implemented

## Milestone 7: Onboarding + UI components
- ✅ Implemented (with provider/model updates)

## Milestone 8: Dashboard + polish
- 🟡 Implemented; additional UX diagnostics polish still pending

---

## 6) What Is Left To Build

## Phase 1 (remaining)
1. Finalize CLI binary resolution fallback for `claude`/`agent` PATH portability.
2. Complete orphan process/assignment reconciliation at backend startup.
3. Add watchdog/heartbeat status updates for long-running assignments.
4. Add integration tests for assign -> plan -> approve -> code -> stop -> create-pr.
5. Add UI diagnostics surface (live WS/agent log panel in popup or issue panel).

## Phase 2 (planned)
1. Judge engine:
   - static checks (lint/test)
   - LLM judge pass/fail reasoning
2. Judge loop:
   - orchestrator <-> coder feedback cycles (max 2)
3. PR UI:
   - per-commit judge thread rendering
   - review comment validation action

## Phase 3 (planned)
1. Capture and persist user plan edits as learning signals.
2. Prompt adaptation layer based on recurring edit patterns.
3. Optional semantic memory store.

---

## 7) Recommended Next Build Order

1. **Finish Phase 1 reliability**
   - CLI path resolution hardening for agent binaries
   - startup reconciliation + timeout/watchdog consistency
2. **Add integration tests**
   - especially assignment lifecycle and ws message contracts
3. **Add logs UX**
   - visible live diagnostics in extension popup/issue panel
4. **Start Phase 2 judge engine**

---

## 8) Quick Run/Debug Commands

Run backend with verbose logs:

```bash
cd /Users/nayanraj/Project/Aut-Dev
BACKEND_LOG_LEVEL=debug npm run dev:backend
```

Inspect agent logs:

```bash
curl -sS "http://127.0.0.1:8787/api/agents/claude/logs?limit=100" | jq
curl -sS "http://127.0.0.1:8787/api/agents/claude/logs?assignment_id=<id>&limit=200" | jq
```

Build all:

```bash
npm run typecheck
npm run build
```
