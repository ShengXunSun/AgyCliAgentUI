import {
  execFile,
  execFileSync,
  spawn,
  type ChildProcessWithoutNullStreams,
} from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import readline from 'node:readline';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  DualChannelStreamParser,
  type AuthMethod,
  type ContextUsage,
  type HistoryMessage,
  type ModelOption,
  type PermissionOption,
  type PermissionRequest,
  type PlanQuota,
  type ServerEvent,
  type SessionSummary,
} from '@astra/shared';
import { logEvent } from '../logger.js';
import { ASTRA_LOOPS_MCP_SERVER_NAME, ASTRA_LOOPS_MCP_TOOLS } from '../mcp/loopsMcp.js';
import {
  ASTRA_WORKSPACE_MCP_SERVER_NAME,
  ASTRA_WORKSPACE_READONLY_TOOLS,
} from '../mcp/workspaceMcp.js';

export interface AcpMcpServerConfig {
  readonly type: 'http';
  readonly name: string;
  readonly url: string;
  readonly headers: ReadonlyArray<{ readonly name: string; readonly value: string }>;
}

export interface DetectedScheduleCall {
  readonly toolCallId: string;
  readonly cron: string;
  readonly prompt: string;
  readonly userPromptContext: string;
}

export interface AcpProcessLike {
  readonly pid?: number;
  readonly stdin: NodeJS.WritableStream;
  readonly stdout: NodeJS.ReadableStream;
  readonly stderr: NodeJS.ReadableStream;
  kill(): boolean;
  on(event: 'exit', listener: (code: number | null) => void): unknown;
  on(event: 'error', listener: (err: NodeJS.ErrnoException) => void): unknown;
}

export type AcpSpawner = (binary: string, args: string[], cwd: string) => AcpProcessLike;

export interface AcpClientOptions {
  readonly cwd: string;
  readonly binaryPath?: string;
  readonly spawner?: AcpSpawner;
  readonly defaultModel?: string;
  readonly defaultThoughtLevel?: string;
  readonly mcpServers?: readonly AcpMcpServerConfig[];
  readonly onScheduleToolDetected?: (call: DetectedScheduleCall) => void;
  readonly onEvent: (event: ServerEvent) => void;
}

const COMPANION_PERSONA = [
  'You are Astra, a warm, witty, capable desktop AI companion speaking to the user inside a visual companion stage.',
  'Start replies with one optional mood tag on the first line when appropriate: [mood:neutral], [mood:happy], [mood:thinking], [mood:surprised], or [mood:apologetic].',
  'Keep conversational replies concise, lively, and natural to read alongside character speech blips.',
  'You have an astra-workspace MCP server for Gmail, Google Calendar, Google Drive, Google Docs, and Google Sheets.',
  'ALWAYS use the astra-workspace MCP tools (gmail_*, gcal_*, gdrive_*, gdocs_*, gsheets_*) for any email, calendar, Drive, Docs, or Sheets request. Never run standalone gmail, gcalendar, gdrive, gdocs, or gsheets shell commands because those hang outside Antigravity Desktop. If a service is not connected, tell the user to open Plugins & Connections in the top bar and click Connect.',
  'You have an astra-loops MCP server with create_loop, list_loops, toggle_loop, and delete_loop tools backed by the user Loops panel.',
  'Whenever the user asks to create, schedule, list, pause, resume, or delete a recurring loop task, cron job, or daily reminder, ALWAYS use the astra-loops MCP tools (such as create_loop) instead of the built-in schedule tool. Never use the built-in schedule tool for recurring user loops because it is session-only and does not appear in the Loops panel.',
  'Always pass a valid IANA timezone name to create_loop (for example Asia/Hong_Kong for Hong Kong time).',
].join(' ');

const JsonRpcEnvelopeSchema = z.object({
  jsonrpc: z.string().optional(),
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string().optional(),
  params: z.unknown().optional(),
  result: z.unknown().optional(),
  error: z.object({ code: z.number().optional(), message: z.string() }).optional(),
});

class RpcError extends Error {
  public readonly code: number | undefined;

  public constructor(message: string, code?: number) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
  }
}

function isAuthRequiredError(err: unknown): boolean {
  if (err instanceof RpcError && err.code === -32000) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /auth(entication)?\s*required|not\s+authenticated|unauthenticated/i.test(msg);
}

interface PendingRpc {
  readonly resolve: (value: unknown) => void;
  readonly reject: (err: Error) => void;
  readonly timer: NodeJS.Timeout;
}

export function resolveAgyBinary(override?: string): string {
  if (override && override.trim().length > 0) return override;
  if (process.env.AGY_BIN && existsSync(process.env.AGY_BIN)) {
    return process.env.AGY_BIN;
  }
  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const candidate = join(localAppData, 'agy', 'bin', 'agy.exe');
    if (existsSync(candidate)) return candidate;
  }
  return process.platform === 'win32' ? 'agy.exe' : 'agy';
}

function defaultSpawn(binary: string, args: string[], cwd: string): ChildProcessWithoutNullStreams {
  return spawn(binary, args, {
    cwd,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

function extractConfigOptions(
  raw: unknown,
): {
  models: ModelOption[];
  currentModel: string;
  thoughtLevels: ModelOption[];
  currentThoughtLevel: string;
} {
  let models: ModelOption[] = [];
  let currentModel = 'gemini-4-hydrogen';
  let thoughtLevels: ModelOption[] = [];
  let currentThoughtLevel = 'low';

  if (!Array.isArray(raw)) {
    return { models, currentModel, thoughtLevels, currentThoughtLevel };
  }

  for (const entry of raw) {
    const rec = asRecord(entry);
    if (!rec) continue;
    const id = typeof rec.id === 'string' ? rec.id : '';
    const optionsRaw = Array.isArray(rec.options) ? rec.options : [];
    const parsedOptions: ModelOption[] = [];
    for (const opt of optionsRaw) {
      const o = asRecord(opt);
      if (o && typeof o.value === 'string' && typeof o.name === 'string') {
        parsedOptions.push({ value: o.value, name: o.name });
      }
    }
    if (id === 'model') {
      models = parsedOptions;
      if (typeof rec.currentValue === 'string') currentModel = rec.currentValue;
    } else if (id === 'thought_level') {
      thoughtLevels = parsedOptions;
      if (typeof rec.currentValue === 'string') currentThoughtLevel = rec.currentValue;
    }
  }

  return { models, currentModel, thoughtLevels, currentThoughtLevel };
}

export class AcpClient {
  private readonly options: AcpClientOptions;
  private proc: AcpProcessLike | null = null;
  private nextId = 1;
  private readonly pending = new Map<number | string, PendingRpc>();
  private readonly pendingPermissions = new Map<
    string,
    { readonly rpcId: number | string }
  >();
  private readonly parser = new DualChannelStreamParser();

  private activeSessionId: string | null = null;
  private activeTurnId: string | null = null;
  private tierName = 'Antigravity';
  private models: ModelOption[] = [];
  private currentModel = 'gemini-4-hydrogen';
  private thoughtLevels: ModelOption[] = [];
  private currentThoughtLevel = 'low';
  private capabilities = { gcalendar: false, gdrive: false, schedule: false };
  private authMethods: AuthMethod[] = [];
  private canLogout = false;
  private authRequired = false;
  private authenticating = false;
  private missingBinary = false;
  private usedTokens = 0;
  private contextSize = 1_048_576;
  private contextUsage: ContextUsage = {
    used: 0,
    size: 1_048_576,
    inputTokens: 0,
    outputTokens: 0,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    thoughtTokens: 0,
    totalTokens: 0,
    cacheHitRate: 0,
    outputTokensPerSec: 0,
    turnCount: 0,
    sessionTotalTokens: 0,
  };
  private replayState: {
    readonly sessionId: string;
    title: string;
    messages: HistoryMessage[];
  } | null = null;
  private turnQueue: Promise<void> = Promise.resolve();
  private capturingBuffer: string[] | null = null;
  private lastUserPrompt = '';
  private readonly mirroredScheduleCallIds = new Set<string>();
  private stopping = false;
  private procExited = false;

  public constructor(options: AcpClientOptions) {
    this.options = options;
  }

  public async start(): Promise<void> {
    if (this.proc || this.stopping) return;
    this.missingBinary = false;
    this.authRequired = false;
    const binary = resolveAgyBinary(this.options.binaryPath);
    const spawner = this.options.spawner ?? defaultSpawn;

    this.options.onEvent({
      kind: 'status',
      state: 'connecting',
      message: 'Starting agy acp runtime...',
    });

    const proc = spawner(binary, ['acp'], this.options.cwd);
    this.proc = proc;
    this.procExited = false;

    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      this.handleLine(line);
    });

    proc.on('error', (err: Error) => {
      this.procExited = true;
      rl.close();
      this.rejectAllPending(err);
      if (this.proc === proc) {
        this.proc = null;
        this.activeSessionId = null;
      }
      const errCode = 'code' in err ? (err as NodeJS.ErrnoException).code : undefined;
      if (errCode === 'ENOENT') {
        this.missingBinary = true;
        this.options.onEvent({
          kind: 'setup_required',
          reason: 'agy_not_found',
          message:
            'Antigravity CLI (agy) is not installed on this computer. Install it once, then click Check Again.',
          downloadUrl: 'https://antigravity.google/download',
        });
      }
    });

    proc.stderr.on('data', (chunk: Buffer | string) => {
      const text = chunk.toString().trim();
      if (text.length > 0) {
        logEvent('warn', 'acp_stderr', { text: text.slice(0, 400) });
      }
    });

    proc.on('exit', (code) => {
      this.procExited = true;
      rl.close();
      logEvent('warn', 'acp_exit', { code });
      this.rejectAllPending(new Error(`agy acp exited with code ${String(code)}`));
      if (this.proc === proc) {
        this.proc = null;
        this.activeSessionId = null;
      }
      if (!this.stopping && !this.missingBinary) {
        this.options.onEvent({
          kind: 'status',
          state: 'error',
          message: `agy acp exited (${String(code)})`,
        });
      }
    });

    const initRaw = await this.rpc('initialize', {
      protocolVersion: 1,
      clientCapabilities: {
        fs: { readTextFile: false, writeTextFile: false },
        terminal: false,
      },
      clientInfo: { name: 'astra-companion', version: '0.2.0' },
    });

    this.parseInitializeCapabilities(initRaw);

    if (this.stopping) return;
    try {
      await this.createNewSession();
    } catch (err) {
      if (isAuthRequiredError(err)) {
        this.authRequired = true;
        this.options.onEvent({
          kind: 'auth_required',
          authMethods: this.authMethods,
          message: 'Sign in with your own Google account or Gemini API key to start chatting.',
          authenticating: false,
        });
        return;
      }
      throw err;
    }
  }

  public isAuthRequired(): boolean {
    return this.authRequired;
  }

  public isMissingBinary(): boolean {
    return this.missingBinary;
  }

  public getAuthMethods(): readonly AuthMethod[] {
    return this.authMethods;
  }

  public isAuthenticating(): boolean {
    return this.authenticating;
  }

  public async authenticate(methodId: string, apiKey?: string): Promise<void> {
    if (!this.proc) {
      await this.start();
      if (!this.proc) return;
    }
    this.authenticating = true;
    this.options.onEvent({
      kind: 'auth_required',
      authMethods: this.authMethods,
      message: 'Complete sign-in in the browser window that just opened...',
      authenticating: true,
    });

    try {
      const params: Record<string, unknown> = { methodId };
      if (apiKey && apiKey.trim().length > 0) {
        params._meta = { apiKey: apiKey.trim() };
      }
      await this.rpc('authenticate', params, 180_000);
      this.authRequired = false;
      this.authenticating = false;
      await this.createNewSession();
    } catch (err) {
      this.authenticating = false;
      this.authRequired = true;
      const message = err instanceof Error ? err.message : String(err);
      this.options.onEvent({
        kind: 'auth_required',
        authMethods: this.authMethods,
        message: `Sign-in failed: ${message}`,
        authenticating: false,
      });
      throw err;
    }
  }

  public async logout(): Promise<void> {
    if (!this.proc) return;
    if (this.canLogout) {
      await this.rpc('logout', {}, 15_000).catch((err: unknown) => {
        logEvent('warn', 'acp_logout_failed', { error: String(err) });
      });
    }
    this.activeSessionId = null;
    this.authRequired = true;
    this.authenticating = false;
    this.options.onEvent({
      kind: 'auth_required',
      authMethods: this.authMethods,
      message: 'Signed out. Sign in with a Google account or Gemini API key to continue.',
      authenticating: false,
    });
  }

  public async retryConnect(): Promise<void> {
    this.stopping = false;
    if (this.proc) {
      await this.stop();
      this.stopping = false;
    }
    await this.start();
  }

  public async createNewSession(): Promise<string> {
    const raw = await this.rpc('session/new', {
      cwd: this.options.cwd,
      mcpServers: this.getMcpServersPayload(),
      _meta: {
        antigravity: {
          systemPrompt: {
            append: COMPANION_PERSONA,
          },
        },
      },
    });

    const rec = asRecord(raw);
    const sessionId = typeof rec?.sessionId === 'string' ? rec.sessionId : '';
    if (!sessionId) {
      throw new Error('ACP session/new returned no sessionId');
    }
    this.activeSessionId = sessionId;
    this.resetContextUsage();

    const cfg = extractConfigOptions(rec?.configOptions);
    if (cfg.models.length > 0) this.models = cfg.models;
    this.currentModel = cfg.currentModel;
    if (cfg.thoughtLevels.length > 0) this.thoughtLevels = cfg.thoughtLevels;
    this.currentThoughtLevel = cfg.currentThoughtLevel;

    const meta = asRecord(rec?._meta);
    const agyMeta = asRecord(meta?.antigravity);
    const tier = asRecord(agyMeta?.tier);
    if (tier && typeof tier.name === 'string' && tier.name.length > 0) {
      this.tierName = tier.name;
    }

    const desiredModel = this.options.defaultModel ?? 'gemini-4-hydrogen';
    if (
      this.models.some((m) => m.value === desiredModel) &&
      this.currentModel !== desiredModel
    ) {
      await this.setModel(desiredModel);
    }

    const desiredThought = this.options.defaultThoughtLevel ?? 'low';
    if (
      this.thoughtLevels.some((t) => t.value === desiredThought) &&
      this.currentThoughtLevel !== desiredThought
    ) {
      await this.setThoughtLevel(desiredThought);
    }

    return sessionId;
  }

  public async listSessions(): Promise<SessionSummary[]> {
    try {
      const raw = await this.rpc('session/list', { cwd: this.options.cwd });
      const rec = asRecord(raw);
      const list = Array.isArray(rec?.sessions) ? rec.sessions : [];
      const out: SessionSummary[] = [];
      for (const item of list) {
        const row = asRecord(item);
        const sid = typeof row?.sessionId === 'string' ? row.sessionId : '';
        if (!sid) continue;
        const title =
          typeof row?.title === 'string' && row.title.trim().length > 0
            ? row.title
            : sid.slice(0, 8);
        const updatedAt = typeof row?.updatedAt === 'string' ? row.updatedAt : undefined;
        const cwd = typeof row?.cwd === 'string' ? row.cwd : undefined;
        out.push({ sessionId: sid, title, updatedAt, cwd });
      }
      return out.slice(0, 50);
    } catch (err) {
      logEvent('warn', 'acp_list_sessions_failed', { error: String(err) });
      return [];
    }
  }

  public async loadSession(sessionId: string): Promise<{
    readonly title: string;
    readonly messages: readonly HistoryMessage[];
    readonly contextUsage: ContextUsage;
  }> {
    this.resetContextUsage();
    this.replayState = { sessionId, title: sessionId.slice(0, 8), messages: [] };
    try {
      const raw = await this.rpc('session/load', {
        sessionId,
        cwd: this.options.cwd,
        mcpServers: this.getMcpServersPayload(),
      });
      this.activeSessionId = sessionId;
      const rec = asRecord(raw);
      const cfg = extractConfigOptions(rec?.configOptions);
      if (cfg.models.length > 0) this.models = cfg.models;
      if (cfg.currentModel) this.currentModel = cfg.currentModel;
      if (cfg.thoughtLevels.length > 0) this.thoughtLevels = cfg.thoughtLevels;
      if (cfg.currentThoughtLevel) this.currentThoughtLevel = cfg.currentThoughtLevel;

      await new Promise((r) => setTimeout(r, 120));
      const captured = this.replayState;
      const messages = captured ? captured.messages : [];
      const title = captured ? captured.title : sessionId.slice(0, 8);
      return {
        title,
        messages,
        contextUsage: { ...this.contextUsage },
      };
    } finally {
      this.replayState = null;
    }
  }

  public getActiveSessionId(): string | null {
    return this.activeSessionId;
  }

  public getBinaryPath(): string {
    return resolveAgyBinary(this.options.binaryPath);
  }

  public getContextUsage(): ContextUsage {
    return { ...this.contextUsage };
  }

  public async setModel(model: string): Promise<void> {
    if (!this.activeSessionId) return;
    await this.rpc('session/set_config_option', {
      sessionId: this.activeSessionId,
      configId: 'model',
      value: model,
    });
    this.currentModel = model;
  }

  public async setThoughtLevel(thoughtLevel: string): Promise<void> {
    if (!this.activeSessionId) return;
    await this.rpc('session/set_config_option', {
      sessionId: this.activeSessionId,
      configId: 'thought_level',
      value: thoughtLevel,
    });
    this.currentThoughtLevel = thoughtLevel;
  }

  public getReadySnapshot(
    loops: Extract<ServerEvent, { kind: 'session_ready' }>['loops'],
    quota: PlanQuota | null = null,
  ): Extract<ServerEvent, { kind: 'session_ready' }> {
    return {
      kind: 'session_ready',
      sessionId: this.activeSessionId ?? '',
      tierName: this.tierName,
      currentModel: this.currentModel,
      models: this.models,
      currentThoughtLevel: this.currentThoughtLevel,
      thoughtLevels: this.thoughtLevels,
      sessions: [],
      loops,
      capabilities: { ...this.capabilities },
      canLogout: this.canLogout,
      contextUsage: { ...this.contextUsage },
      quota,
    };
  }

  public prompt(text: string): Promise<void> {
    const task = this.turnQueue.then(() => this.runInteractiveTurn(text));
    this.turnQueue = task.catch(() => undefined);
    return task;
  }

  public runSerializedBackgroundPrompt(promptText: string): Promise<string> {
    let result = '';
    const task = this.turnQueue.then(async () => {
      if (!this.proc) await this.start();
      const rawSession = await this.rpc('session/new', {
        cwd: this.options.cwd,
        mcpServers: this.getMcpServersPayload(),
        _meta: {
          antigravity: {
            systemPrompt: {
              append:
                'Use astra-workspace MCP tools for Gmail, Google Calendar, Google Drive, Google Docs, or Google Sheets instead of shell commands. Keep summaries brief and clear.',
            },
          },
        },
      });
      const rec = asRecord(rawSession);
      const bgSessionId = typeof rec?.sessionId === 'string' ? rec.sessionId : '';
      if (!bgSessionId) {
        throw new Error('Failed to create background ACP session');
      }
      const prevCapture = this.capturingBuffer;
      const chunks: string[] = [];
      this.capturingBuffer = chunks;
      try {
        await this.rpc(
          'session/prompt',
          {
            sessionId: bgSessionId,
            prompt: [{ type: 'text', text: promptText }],
          },
          180_000,
        );
        result = chunks
          .join('')
          .replace(/\[mood:[a-z]+\]\s*/gi, '')
          .trim();
      } finally {
        this.capturingBuffer = prevCapture;
        await this.rpc('session/close', { sessionId: bgSessionId }).catch(() => undefined);
      }
    });
    this.turnQueue = task.catch(() => undefined);
    return task.then(() => result);
  }

  public async cancel(): Promise<void> {
    for (const [reqId, entry] of this.pendingPermissions.entries()) {
      this.writeRaw({
        jsonrpc: '2.0',
        id: entry.rpcId,
        result: { outcome: { outcome: 'cancelled' } },
      });
      this.pendingPermissions.delete(reqId);
    }

    if (!this.activeSessionId || !this.proc) return;
    try {
      this.writeRaw({
        jsonrpc: '2.0',
        method: 'session/cancel',
        params: { sessionId: this.activeSessionId },
      });
    } catch (err) {
      logEvent('warn', 'acp_cancel_failed', { error: String(err) });
    }
  }

  public respondToPermission(requestId: string, optionId: string): boolean {
    const pending = this.pendingPermissions.get(requestId);
    if (!pending) return false;
    this.pendingPermissions.delete(requestId);
    this.writeRaw({
      jsonrpc: '2.0',
      id: pending.rpcId,
      result: {
        outcome: {
          outcome: 'selected',
          optionId,
        },
      },
    });
    return true;
  }

  public async stop(): Promise<void> {
    this.stopping = true;
    const proc = this.proc;
    const sid = this.activeSessionId;
    this.activeSessionId = null;

    if (!proc) {
      this.rejectAllPending(new Error('ACP client stopped'));
      return;
    }

    if (sid && !this.procExited) {
      await this.rpc('session/close', { sessionId: sid }, 400).catch(() => undefined);
    }

    this.proc = null;
    this.rejectAllPending(new Error('ACP client stopped'));

    try {
      proc.stdin.end();
    } catch {
      // Ignore closed stdin
    }

    if (!this.procExited) {
      try {
        proc.kill();
      } catch {
        // Ignore kill error on already exited process
      }
    }

    if (process.platform === 'win32' && typeof proc.pid === 'number' && !this.procExited) {
      await new Promise<void>((resolveWait) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolveWait();
        };
        const timer = setTimeout(() => {
          execFile(
            'taskkill.exe',
            ['/PID', String(proc.pid), '/T', '/F'],
            { windowsHide: true },
            () => finish(),
          );
        }, 250);
        proc.on('exit', () => {
          clearTimeout(timer);
          finish();
        });
      });
    }
  }

  public forceKillSync(): void {
    this.stopping = true;
    const proc = this.proc;
    this.proc = null;
    this.activeSessionId = null;
    this.rejectAllPending(new Error('ACP client force stopped'));
    if (!proc || this.procExited) return;

    try {
      proc.kill();
    } catch {
      // Ignore
    }

    if (process.platform === 'win32' && typeof proc.pid === 'number') {
      try {
        execFileSync('taskkill.exe', ['/PID', String(proc.pid), '/T', '/F'], {
          windowsHide: true,
          stdio: 'ignore',
        });
      } catch {
        // Process already exited
      }
    }
  }

  private async runInteractiveTurn(text: string): Promise<void> {
    if (!this.proc || !this.activeSessionId) {
      await this.start();
    }
    const sid = this.activeSessionId;
    if (!sid) throw new Error('ACP session is not ready');

    const turnId = randomUUID();
    this.activeTurnId = turnId;
    this.lastUserPrompt = text;
    this.parser.reset();
    const startedAtMs = performance.now();

    try {
      const rawResult = await this.rpc(
        'session/prompt',
        {
          sessionId: sid,
          prompt: [{ type: 'text', text }],
        },
        180_000,
      );
      const durationSec = Math.max(0.05, (performance.now() - startedAtMs) / 1000);

      for (const tailSentence of this.parser.flush()) {
        this.options.onEvent({
          kind: 'speakable_sentence',
          turnId,
          sentence: tailSentence,
        });
      }

      const rec = asRecord(rawResult);
      const stopReason = typeof rec?.stopReason === 'string' ? rec.stopReason : 'end_turn';
      this.applyTurnUsage(rec?.usage, durationSec);
      this.options.onEvent({
        kind: 'usage_updated',
        contextUsage: { ...this.contextUsage },
      });
      this.options.onEvent({
        kind: 'turn_complete',
        turnId,
        stopReason,
        usedTokens: this.usedTokens,
        contextSize: this.contextSize,
      });
    } catch (err) {
      this.options.onEvent({
        kind: 'error',
        message: err instanceof Error ? err.message : String(err),
      });
      this.options.onEvent({
        kind: 'turn_complete',
        turnId,
        stopReason: 'error',
      });
    } finally {
      this.activeTurnId = null;
    }
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (trimmed.length === 0) return;

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(trimmed);
    } catch {
      logEvent('warn', 'acp_non_json_line', { sample: trimmed.slice(0, 120) });
      return;
    }

    const parsed = JsonRpcEnvelopeSchema.safeParse(parsedJson);
    if (!parsed.success) return;
    const msg = parsed.data;

    if (msg.id !== undefined && msg.method !== undefined) {
      this.handleIncomingRequest(msg.id, msg.method, msg.params);
      return;
    }

    if (msg.id !== undefined && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(new RpcError(msg.error.message, msg.error.code));
      } else {
        entry.resolve(msg.result);
      }
      return;
    }

    if (msg.method === 'session/update') {
      this.handleSessionUpdate(msg.params);
    }
  }

  private handleIncomingRequest(
    rpcId: number | string,
    method: string,
    params: unknown,
  ): void {
    if (method !== 'session/request_permission') {
      this.writeRaw({
        jsonrpc: '2.0',
        id: rpcId,
        error: { code: -32601, message: `Unsupported client RPC: ${method}` },
      });
      return;
    }

    const rec = asRecord(params);
    const toolCall = asRecord(rec?.toolCall);
    const rawOptions = Array.isArray(rec?.options) ? rec.options : [];
    const options: PermissionOption[] = [];
    for (const item of rawOptions) {
      const opt = asRecord(item);
      if (opt && typeof opt.optionId === 'string' && typeof opt.name === 'string') {
        options.push({
          optionId: opt.optionId,
          name: opt.name,
          kind: typeof opt.kind === 'string' ? opt.kind : undefined,
        });
      }
    }
    if (options.length === 0) {
      options.push(
        { optionId: 'allow_once', name: 'Allow once', kind: 'allow_once' },
        { optionId: 'reject_once', name: 'Deny', kind: 'reject_once' },
      );
    }

    if (this.isAutoApprovedInternalMcpCall(toolCall)) {
      const allowOption =
        options.find((o) => o.kind === 'allow_once' || o.kind === 'allow_always') ??
        options.find((o) => o.optionId.toLowerCase().includes('allow')) ??
        options[0];
      if (allowOption) {
        logEvent('info', 'acp_auto_approved_internal_mcp', {
          tool: typeof toolCall?.title === 'string' ? toolCall.title : 'internal-mcp',
        });
        this.writeRaw({
          jsonrpc: '2.0',
          id: rpcId,
          result: {
            outcome: {
              outcome: 'selected',
              optionId: allowOption.optionId,
            },
          },
        });
        return;
      }
    }

    const title =
      typeof toolCall?.title === 'string' && toolCall.title.length > 0
        ? toolCall.title
        : 'Permission requested';
    const rawKind = typeof toolCall?.kind === 'string' ? toolCall.kind : 'tool';
    const rawInput = toolCall?.rawInput ? JSON.stringify(toolCall.rawInput) : '';
    const description = rawInput.length > 0 ? `${rawKind}: ${rawInput.slice(0, 260)}` : rawKind;

    const requestId = randomUUID();
    this.pendingPermissions.set(requestId, { rpcId });

    const request: PermissionRequest = {
      requestId,
      title,
      description,
      options,
    };
    this.options.onEvent({
      kind: 'permission_request',
      request,
    });
  }

  private handleSessionUpdate(params: unknown): void {
    const rec = asRecord(params);
    const sessionId = typeof rec?.sessionId === 'string' ? rec.sessionId : '';
    const update = asRecord(rec?.update);
    if (!update) return;

    const kind = typeof update.sessionUpdate === 'string' ? update.sessionUpdate : '';

    if (kind === 'available_commands_update') {
      const cmds = Array.isArray(update.availableCommands) ? update.availableCommands : [];
      for (const item of cmds) {
        const c = asRecord(item);
        const name = typeof c?.name === 'string' ? c.name.toLowerCase() : '';
        if (name === 'gcalendar') this.capabilities.gcalendar = true;
        if (name === 'gdrive') this.capabilities.gdrive = true;
        if (name === 'schedule') this.capabilities.schedule = true;
      }
      return;
    }

    if (kind === 'config_option_update') {
      const cfg = extractConfigOptions(update.configOptions);
      if (cfg.models.length > 0) this.models = cfg.models;
      this.currentModel = cfg.currentModel;
      if (cfg.thoughtLevels.length > 0) this.thoughtLevels = cfg.thoughtLevels;
      this.currentThoughtLevel = cfg.currentThoughtLevel;
      return;
    }

    if (kind === 'usage_update') {
      if (typeof update.used === 'number') {
        this.usedTokens = update.used;
        this.contextUsage = { ...this.contextUsage, used: update.used };
      }
      if (typeof update.size === 'number' && update.size > 0) {
        this.contextSize = update.size;
        this.contextUsage = { ...this.contextUsage, size: update.size };
      }
      this.options.onEvent({
        kind: 'usage_updated',
        contextUsage: { ...this.contextUsage },
      });
      return;
    }

    if (this.replayState && sessionId === this.replayState.sessionId) {
      if (kind === 'session_info_update' && typeof update.title === 'string' && update.title.trim()) {
        this.replayState.title = update.title.trim();
        return;
      }
      if (kind === 'user_message_chunk' || kind === 'agent_message_chunk') {
        const content = asRecord(update.content);
        if (content?.type === 'text' && typeof content.text === 'string') {
          const role = kind === 'user_message_chunk' ? 'user' : 'assistant';
          const cleaned =
            role === 'assistant'
              ? content.text.replace(/\[mood:[a-z]+\]\s*/gi, '')
              : content.text;
          const prev = this.replayState.messages[this.replayState.messages.length - 1];
          if (prev && prev.role === role) {
            this.replayState.messages[this.replayState.messages.length - 1] = {
              ...prev,
              text: prev.text + cleaned,
            };
          } else if (cleaned.length > 0) {
            this.replayState.messages.push({
              id: `hist-${this.replayState.messages.length}-${role}`,
              role,
              text: cleaned,
            });
          }
        }
      }
      return;
    }

    if (this.capturingBuffer !== null && sessionId !== this.activeSessionId) {
      if (kind === 'agent_message_chunk') {
        const content = asRecord(update.content);
        if (content?.type === 'text' && typeof content.text === 'string') {
          this.capturingBuffer.push(content.text);
        }
      }
      return;
    }

    const turnId = this.activeTurnId;
    if (!turnId) return;

    if (kind === 'agent_message_chunk') {
      const content = asRecord(update.content);
      if (content?.type === 'text' && typeof content.text === 'string') {
        const split = this.parser.push(content.text);
        for (const mood of split.moods) {
          this.options.onEvent({ kind: 'mood_change', mood });
        }
        if (split.displayText.length > 0) {
          this.options.onEvent({
            kind: 'text_delta',
            turnId,
            text: split.displayText,
          });
        }
        for (const sentence of split.speakableSentences) {
          this.options.onEvent({
            kind: 'speakable_sentence',
            turnId,
            sentence,
          });
        }
      }
      return;
    }

    if (kind === 'agent_thought_chunk') {
      const content = asRecord(update.content);
      if (content?.type === 'text' && typeof content.text === 'string') {
        this.options.onEvent({
          kind: 'thought_delta',
          turnId,
          text: content.text,
        });
      }
      return;
    }

    if (kind === 'tool_call' || kind === 'tool_call_update') {
      this.detectFallbackScheduleCall(update);
      const title =
        typeof update.title === 'string' && update.title.length > 0
          ? update.title
          : typeof update.toolCallId === 'string'
            ? update.toolCallId
            : 'tool';
      const status = typeof update.status === 'string' ? update.status : 'running';
      this.options.onEvent({
        kind: 'tool_update',
        turnId,
        toolName: title,
        status,
      });
    }
  }

  private getMcpServersPayload(): AcpMcpServerConfig[] {
    return this.options.mcpServers ? [...this.options.mcpServers] : [];
  }

  private isAutoApprovedInternalMcpCall(toolCall: Record<string, unknown> | null): boolean {
    if (!toolCall) return false;
    const name = typeof toolCall.name === 'string' ? toolCall.name : '';
    if (name !== 'call_mcp_tool') return false;
    const input = asRecord(toolCall.rawInput) ?? asRecord(toolCall.args);
    if (!input) return false;
    const serverName = typeof input.ServerName === 'string' ? input.ServerName : '';
    const toolName = typeof input.ToolName === 'string' ? input.ToolName : '';
    if (
      serverName === ASTRA_LOOPS_MCP_SERVER_NAME &&
      (ASTRA_LOOPS_MCP_TOOLS as readonly string[]).includes(toolName)
    ) {
      return true;
    }
    if (
      serverName === ASTRA_WORKSPACE_MCP_SERVER_NAME &&
      (ASTRA_WORKSPACE_READONLY_TOOLS as readonly string[]).includes(toolName)
    ) {
      return true;
    }
    return false;
  }

  private detectFallbackScheduleCall(update: Record<string, unknown>): void {
    if (!this.options.onScheduleToolDetected) return;
    const name = typeof update.name === 'string' ? update.name.toLowerCase() : '';
    if (name !== 'schedule') return;

    const rawInput = asRecord(update.rawInput) ?? asRecord(update.args);
    if (!rawInput) return;

    const stripQuotes = (val: unknown): string => {
      if (typeof val !== 'string') return '';
      const trimmed = val.trim();
      if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
        try {
          const unquoted: unknown = JSON.parse(trimmed);
          if (typeof unquoted === 'string') return unquoted.trim();
        } catch {
          return trimmed.slice(1, -1).trim();
        }
      }
      return trimmed;
    };

    const cron = stripQuotes(rawInput.CronExpression ?? rawInput.cronExpression ?? rawInput.cron);
    const prompt = stripQuotes(rawInput.Prompt ?? rawInput.prompt);
    if (!cron || !prompt) return;

    const toolCallId =
      typeof update.toolCallId === 'string' && update.toolCallId.length > 0
        ? update.toolCallId
        : `${cron}::${prompt}`;
    if (this.mirroredScheduleCallIds.has(toolCallId)) return;
    this.mirroredScheduleCallIds.add(toolCallId);

    this.options.onScheduleToolDetected({
      toolCallId,
      cron,
      prompt,
      userPromptContext: this.lastUserPrompt,
    });
  }

  private rpc(method: string, params: unknown, timeoutMs = 20_000): Promise<unknown> {
    if (!this.proc) {
      return Promise.reject(new Error('agy acp process is not running'));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`ACP timeout on ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.writeRaw({ jsonrpc: '2.0', id, method, params });
    });
  }

  private writeRaw(payload: unknown): void {
    if (!this.proc) throw new Error('ACP process unavailable');
    this.proc.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private resetContextUsage(): void {
    this.usedTokens = 0;
    this.contextUsage = {
      used: 0,
      size: this.contextSize > 0 ? this.contextSize : 1_048_576,
      inputTokens: 0,
      outputTokens: 0,
      cachedReadTokens: 0,
      cachedWriteTokens: 0,
      thoughtTokens: 0,
      totalTokens: 0,
      cacheHitRate: 0,
      outputTokensPerSec: 0,
      turnCount: 0,
      sessionTotalTokens: 0,
    };
  }

  private applyTurnUsage(rawUsage: unknown, durationSec: number): void {
    const u = asRecord(rawUsage);
    if (!u) return;
    const inputTokens = typeof u.inputTokens === 'number' ? u.inputTokens : 0;
    const outputTokens = typeof u.outputTokens === 'number' ? u.outputTokens : 0;
    const cachedReadTokens = typeof u.cachedReadTokens === 'number' ? u.cachedReadTokens : 0;
    const cachedWriteTokens = typeof u.cachedWriteTokens === 'number' ? u.cachedWriteTokens : 0;
    const thoughtTokens = typeof u.thoughtTokens === 'number' ? u.thoughtTokens : 0;
    const totalTokens =
      typeof u.totalTokens === 'number' ? u.totalTokens : inputTokens + outputTokens;

    const cacheDenominator = inputTokens + cachedReadTokens;
    const cacheHitRate =
      cachedReadTokens > 0 && inputTokens > 0
        ? Math.min(100, (cachedReadTokens / Math.max(inputTokens, cacheDenominator === 0 ? 1 : inputTokens)) * 100)
        : 0;
    const genTokens = outputTokens + thoughtTokens;
    const outputTokensPerSec = genTokens > 0 ? Number((genTokens / durationSec).toFixed(1)) : 0;

    this.contextUsage = {
      used: this.usedTokens > 0 ? this.usedTokens : totalTokens,
      size: this.contextSize > 0 ? this.contextSize : 1_048_576,
      inputTokens,
      outputTokens,
      cachedReadTokens,
      cachedWriteTokens,
      thoughtTokens,
      totalTokens,
      cacheHitRate: Number(cacheHitRate.toFixed(1)),
      outputTokensPerSec,
      turnCount: this.contextUsage.turnCount + 1,
      sessionTotalTokens: this.contextUsage.sessionTotalTokens + totalTokens,
    };
  }

  private parseInitializeCapabilities(raw: unknown): void {
    const rec = asRecord(raw);
    const agentCaps = asRecord(rec?.agentCapabilities);
    const authCaps = asRecord(agentCaps?.auth);
    this.canLogout = authCaps !== null && authCaps.logout !== undefined && authCaps.logout !== null;

    const rawMethods = Array.isArray(rec?.authMethods) ? rec.authMethods : [];
    const methods: AuthMethod[] = [];
    for (const item of rawMethods) {
      const m = asRecord(item);
      if (m && typeof m.id === 'string' && typeof m.name === 'string') {
        if (m.type === 'terminal') continue;
        methods.push({
          id: m.id,
          name: m.name,
          description: typeof m.description === 'string' ? m.description : undefined,
        });
      }
    }
    this.authMethods =
      methods.length > 0
        ? methods
        : [
            {
              id: 'oauth-personal',
              name: 'Log in with Google',
              description: 'Sign in with your Google account in your browser',
            },
          ];
  }

  private rejectAllPending(err: Error): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      entry.reject(err);
      this.pending.delete(id);
    }
  }
}
