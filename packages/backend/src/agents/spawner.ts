import { spawn, type ChildProcessByStdio } from "node:child_process";
import type { Readable } from "node:stream";
import readline from "node:readline";
import { log, truncateForLog } from "../log.js";

export interface SpawnConfig {
  assignment_id?: number;
  agent_id: string;
  cli: "claude" | "agent";
  mode: "plan" | "code";
  prompt: string;
  cwd: string;
  sessionId?: string;
  maxTurns?: number;
  systemPromptAppend?: string;
  tools?: string[];
  addDirs?: string[];
  timeoutMs?: number;
}

export interface SpawnEvent {
  kind: "json" | "text" | "stderr";
  raw: string;
  data?: Record<string, unknown>;
}

export interface SpawnResult {
  exitCode: number;
  sessionId: string | null;
  textOutput: string;
  rawEvents: SpawnEvent[];
}

interface ActiveRun {
  child: ChildProcessByStdio<null, Readable, Readable>;
  assignmentId: number;
  agentId: string;
  mode: "plan" | "code";
  stoppedByUser: boolean;
}

const activeRunsByAssignment = new Map<number, ActiveRun>();

function registerActiveRun(run: ActiveRun): void {
  activeRunsByAssignment.set(run.assignmentId, run);
}

function unregisterActiveRun(assignmentId: number): void {
  activeRunsByAssignment.delete(assignmentId);
}

export function stopAgentRunByAssignment(assignmentId: number): boolean {
  const run = activeRunsByAssignment.get(assignmentId);
  if (!run) {
    return false;
  }

  run.stoppedByUser = true;
  const killed = run.child.kill("SIGTERM");
  log("info", "Stop requested for active agent process", {
    assignment_id: assignmentId,
    agent_id: run.agentId,
    mode: run.mode,
    sent_signal: "SIGTERM",
    kill_result: killed
  });

  setTimeout(() => {
    if (activeRunsByAssignment.has(assignmentId)) {
      const stillRunning = activeRunsByAssignment.get(assignmentId);
      if (stillRunning) {
        stillRunning.child.kill("SIGKILL");
        log("warn", "Escalated stop to SIGKILL", {
          assignment_id: assignmentId,
          agent_id: stillRunning.agentId,
          mode: stillRunning.mode
        });
      }
    }
  }, 2500).unref();

  return true;
}

function buildArgs(config: SpawnConfig): string[] {
  const args: string[] = ["-p", "--output-format", "stream-json"];

  if (config.cli === "claude") {
    if (config.sessionId) {
      args.push("--resume", config.sessionId);
    }

    if (config.mode === "plan") {
      args.push("--permission-mode", "plan");
      args.push("--tools", config.tools?.join(",") ?? "Read,Grep,Glob");
    } else {
      if (config.systemPromptAppend) {
        args.push("--append-system-prompt", config.systemPromptAppend);
      }

      for (const extraDir of config.addDirs ?? []) {
        args.push("--add-dir", extraDir);
      }
    }

    if (config.maxTurns) {
      args.push("--max-turns", String(config.maxTurns));
    }

    args.push(config.prompt);
    return args;
  }

  if (config.sessionId) {
    args.push(`--resume=${config.sessionId}`);
  }

  args.push("--mode", config.mode === "plan" ? "plan" : "agent");

  if (config.maxTurns) {
    args.push("--max-turns", String(config.maxTurns));
  }

  args.push(config.prompt);
  return args;
}

function extractText(parsed: Record<string, unknown>): string | null {
  const candidates = [parsed.text, parsed.delta, parsed.message, parsed.output];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate;
    }
  }

  return null;
}

function extractSessionId(parsed: Record<string, unknown>): string | null {
  const candidates = [parsed.session_id, parsed.sessionId, parsed.session];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim().length > 0) {
      return candidate;
    }
  }

  return null;
}

export function runAgent(
  config: SpawnConfig,
  onEvent?: (event: SpawnEvent) => void
): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    const args = buildArgs(config);
    const command = config.cli === "claude" ? "claude" : "agent";

    const child = spawn(command, args, {
      cwd: config.cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env
    });
    if (config.assignment_id != null) {
      registerActiveRun({
        child,
        assignmentId: config.assignment_id,
        agentId: config.agent_id,
        mode: config.mode,
        stoppedByUser: false
      });
    }
    log("info", "Agent process spawned", {
      assignment_id: config.assignment_id ?? null,
      agent_id: config.agent_id,
      cli: config.cli,
      mode: config.mode,
      command,
      cwd: config.cwd
    });

    const rawEvents: SpawnEvent[] = [];
    const textChunks: string[] = [];
    let sessionId: string | null = null;
    let settled = false;
    let timeoutHandle: NodeJS.Timeout | null = null;

    if (config.timeoutMs && config.timeoutMs > 0) {
      timeoutHandle = setTimeout(() => {
        if (settled) {
          return;
        }
        child.kill("SIGTERM");
        log("error", "Agent process timed out", {
          assignment_id: config.assignment_id ?? null,
          agent_id: config.agent_id,
          mode: config.mode,
          timeout_ms: config.timeoutMs
        });
      }, config.timeoutMs);
    }

    const stdoutReader = readline.createInterface({ input: child.stdout });
    const stderrReader = readline.createInterface({ input: child.stderr });

    stdoutReader.on("line", (line) => {
      const trimmed = line.trim();
      if (trimmed.length === 0) {
        return;
      }

      try {
        const parsed = JSON.parse(trimmed) as Record<string, unknown>;
        const event: SpawnEvent = { kind: "json", raw: line, data: parsed };
        rawEvents.push(event);
        onEvent?.(event);

        const text = extractText(parsed);
        if (text) {
          textChunks.push(text);
        }

        const maybeSessionId = extractSessionId(parsed);
        if (maybeSessionId) {
          sessionId = maybeSessionId;
        }
      } catch {
        const event: SpawnEvent = { kind: "text", raw: line };
        rawEvents.push(event);
        onEvent?.(event);
        textChunks.push(line);
      }
    });

    stderrReader.on("line", (line) => {
      const event: SpawnEvent = { kind: "stderr", raw: line };
      rawEvents.push(event);
      onEvent?.(event);
      log("warn", "Agent stderr", {
        agent_id: config.agent_id,
        cli: config.cli,
        mode: config.mode,
        line: truncateForLog(line, 260)
      });
    });

    child.on("error", (error) => {
      settled = true;
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
      if (config.assignment_id != null) {
        unregisterActiveRun(config.assignment_id);
      }
      log("error", "Agent process error", {
        assignment_id: config.assignment_id ?? null,
        agent_id: config.agent_id,
        cli: config.cli,
        mode: config.mode,
        message: error.message
      });
      reject(error);
    });

    child.on("close", (code) => {
      settled = true;
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
      let stoppedByUser = false;
      if (config.assignment_id != null) {
        const run = activeRunsByAssignment.get(config.assignment_id);
        stoppedByUser = Boolean(run?.stoppedByUser);
        unregisterActiveRun(config.assignment_id);
      }

      if (stoppedByUser) {
        log("warn", "Agent process stopped by user", {
          assignment_id: config.assignment_id ?? null,
          agent_id: config.agent_id,
          cli: config.cli,
          mode: config.mode
        });
        reject(new Error("Agent process stopped by user"));
        return;
      }

      log("info", "Agent process exited", {
        assignment_id: config.assignment_id ?? null,
        agent_id: config.agent_id,
        cli: config.cli,
        mode: config.mode,
        exit_code: code ?? 1,
        session_id: sessionId
      });
      resolve({
        exitCode: code ?? 1,
        sessionId,
        textOutput: textChunks.join("\n").trim(),
        rawEvents
      });
    });
  });
}
