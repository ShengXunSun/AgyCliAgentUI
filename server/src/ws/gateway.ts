import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import {
  ClientCommandSchema,
  type CliPluginSummary,
  type PlanQuota,
  type ServerEvent,
  type SessionSummary,
} from '@astra/shared';
import { AcpClient, type DetectedScheduleCall } from '../acp/client.js';
import {
  installAgyPlugin,
  listAgyPlugins,
  setAgyPluginEnabled,
} from '../acp/plugins.js';
import { deleteAgyConversation, fetchAgyPlanQuota } from '../acp/quota.js';
import { SessionTitleStore } from '../acp/sessionTitles.js';
import { logEvent } from '../logger.js';
import {
  ASTRA_LOOPS_MCP_SERVER_NAME,
  createLoopsMcpHandler,
  normalizeTimezone,
} from '../mcp/loopsMcp.js';
import {
  ASTRA_WORKSPACE_MCP_SERVER_NAME,
  createWorkspaceMcpHandler,
} from '../mcp/workspaceMcp.js';
import { LoopRunner } from '../scheduler/loopRunner.js';
import { GoogleWorkspaceApis } from '../workspace/googleApis.js';
import { GoogleWorkspaceAuth } from '../workspace/googleAuth.js';
import type { SecretBox } from '../workspace/secretBox.js';

export interface BridgeServerOptions {
  readonly port: number;
  readonly cwd: string;
  readonly dataDir: string;
  readonly webDistDir?: string;
  readonly secretBox?: SecretBox;
  readonly acpSpawner?: import('../acp/client.js').AcpSpawner;
}

export interface RunningBridge {
  readonly port: number;
  readonly url: string;
  close(): Promise<void>;
  forceStopSync(): void;
}

const MIME_BY_EXT: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024;

function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        rejectBody(new Error('Upload exceeds 15 MB limit'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks)));
    req.on('error', rejectBody);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(body));
}

export async function startBridgeServer(options: BridgeServerOptions): Promise<RunningBridge> {
  const uploadsDir = join(options.dataDir, 'uploads');
  await mkdir(uploadsDir, { recursive: true });

  const clients = new Set<WebSocket>();
  const broadcast = (event: ServerEvent): void => {
    const serialized = JSON.stringify(event);
    for (const ws of clients) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(serialized);
      }
    }
  };

  let acp: AcpClient | null = null;

  const loops = new LoopRunner({
    dataDir: options.dataDir,
    executePrompt: (promptText) => {
      if (!acp) return Promise.reject(new Error('ACP client not initialized'));
      return acp.runSerializedBackgroundPrompt(promptText);
    },
    onEvent: broadcast,
  });

  const titleStore = new SessionTitleStore(options.dataDir);
  await titleStore.load();
  await loops.init();

  const workspaceAuth = new GoogleWorkspaceAuth({
    dataDir: options.dataDir,
    secretBox: options.secretBox,
    onChange: (workspace) => {
      broadcast({ kind: 'workspace_updated', workspace });
    },
  });
  await workspaceAuth.init();
  const workspaceApis = new GoogleWorkspaceApis(workspaceAuth);

  const mcpToken = randomBytes(24).toString('hex');
  const handleLoopsMcp = createLoopsMcpHandler({
    loops,
    authToken: mcpToken,
    version: '0.2.0',
  });
  const handleWorkspaceMcp = createWorkspaceMcpHandler({
    auth: workspaceAuth,
    apis: workspaceApis,
    authToken: mcpToken,
    version: '0.2.0',
  });

  const mirrorFallbackSchedule = async (call: DetectedScheduleCall): Promise<void> => {
    const existing = loops.findMatching(call.cron, call.prompt);
    if (existing) return;
    const timezone = normalizeTimezone(undefined, `${call.userPromptContext} ${call.prompt}`);
    const compactName = call.prompt.replace(/\s+/g, ' ').trim().slice(0, 48) || 'Scheduled Loop';
    try {
      await loops.create({
        name: compactName,
        cron: call.cron,
        timezone,
        prompt: call.prompt,
        announceAudio: true,
      });
      logEvent('info', 'loop_mirrored_from_schedule_tool', {
        cron: call.cron,
        timezone,
        name: compactName,
      });
    } catch (err) {
      logEvent('warn', 'loop_mirror_failed', { cron: call.cron, error: String(err) });
    }
  };

  let cachedQuota: PlanQuota | null = null;
  let quotaFetchInFlight: Promise<PlanQuota> | null = null;
  let cachedPlugins: CliPluginSummary[] = [];

  const server = createServer(async (req, res) => {
    const rawUrl = req.url ?? '/';
    const urlPath = rawUrl.split('?')[0] ?? '/';

    if (urlPath === '/mcp') {
      await handleLoopsMcp(req, res);
      return;
    }

    if (urlPath === '/mcp/workspace') {
      await handleWorkspaceMcp(req, res);
      return;
    }

    if (urlPath === '/api/oauth/google/callback' && req.method === 'GET') {
      const parsedUrl = new URL(rawUrl, 'http://127.0.0.1');
      const result = await workspaceAuth.handleOAuthCallback(parsedUrl.searchParams);
      res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'text/html; charset=utf-8' });
      const safeTitle = result.ok ? 'Connected to Astra Companion' : 'Google Sign-In Issue';
      const safeMsg = result.message
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      res.end(
        `<!doctype html><html><head><meta charset="utf-8"><title>${safeTitle}</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#090c1b;color:#eef2ff;font-family:system-ui,-apple-system,sans-serif}.card{max-width:440px;padding:28px;border-radius:16px;background:#141a35;border:1px solid rgba(167,139,250,.35);text-align:center}h1{font-size:20px;margin:0 0 10px}p{font-size:14px;color:#c7d2fe;line-height:1.5;margin:0}</style></head><body><div class="card"><h1>${safeTitle}</h1><p>${safeMsg}</p><p style="margin-top:12px;opacity:.75">You can close this browser tab and return to Astra Companion.</p></div></body></html>`,
      );
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type',
      });
      res.end();
      return;
    }

    if (urlPath === '/api/health') {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (urlPath === '/api/upload/wallpaper' && req.method === 'POST') {
      try {
        const body = await readBody(req, MAX_UPLOAD_BYTES);
        const contentType = req.headers['content-type'] ?? 'image/png';
        const ext = contentType.includes('jpeg')
          ? '.jpg'
          : contentType.includes('webp')
            ? '.webp'
            : '.png';
        const fileName = `wallpaper${ext}`;
        await writeFile(join(uploadsDir, fileName), body);
        sendJson(res, 200, { url: `/uploads/${fileName}?v=${Date.now()}` });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (urlPath === '/api/upload/avatar' && req.method === 'POST') {
      try {
        const body = await readBody(req, MAX_UPLOAD_BYTES);
        const fileName = 'avatar-custom.png';
        await writeFile(join(uploadsDir, fileName), body);
        sendJson(res, 200, { url: `/uploads/${fileName}?v=${Date.now()}` });
      } catch (err) {
        sendJson(res, 400, { error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (urlPath.startsWith('/uploads/') && req.method === 'GET') {
      const cleanName = urlPath.slice('/uploads/'.length).replace(/[^a-zA-Z0-9._-]/g, '');
      const fullPath = join(uploadsDir, cleanName);
      if (!existsSync(fullPath)) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const data = await readFile(fullPath);
      const mime = MIME_BY_EXT[extname(fullPath).toLowerCase()] ?? 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': mime,
        'Cache-Control': 'no-cache',
        'Access-Control-Allow-Origin': '*',
      });
      res.end(data);
      return;
    }

    if (options.webDistDir && req.method === 'GET') {
      const rootDir = resolve(options.webDistDir);
      const targetRel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      let candidate = resolve(rootDir, targetRel);
      if (!candidate.startsWith(rootDir) || !existsSync(candidate)) {
        candidate = join(rootDir, 'index.html');
      }
      if (existsSync(candidate)) {
        const content = await readFile(candidate);
        const mime = MIME_BY_EXT[extname(candidate).toLowerCase()] ?? 'application/octet-stream';
        res.writeHead(200, { 'Content-Type': mime });
        res.end(content);
        return;
      }
    }

    res.writeHead(404);
    res.end('Not found');
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(options.port, '127.0.0.1', () => resolveListen());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr !== null ? addr.port : options.port;
  const url = `http://127.0.0.1:${actualPort}`;
  logEvent('info', 'bridge_listening', { url });

  const acpClient = new AcpClient({
    cwd: options.cwd,
    spawner: options.acpSpawner,
    mcpServers: options.acpSpawner
      ? []
      : [
          {
            type: 'http',
            name: ASTRA_LOOPS_MCP_SERVER_NAME,
            url: `${url}/mcp`,
            headers: [{ name: 'Authorization', value: `Bearer ${mcpToken}` }],
          },
          {
            type: 'http',
            name: ASTRA_WORKSPACE_MCP_SERVER_NAME,
            url: `${url}/mcp/workspace`,
            headers: [{ name: 'Authorization', value: `Bearer ${mcpToken}` }],
          },
        ],
    onScheduleToolDetected: (call) => {
      void mirrorFallbackSchedule(call);
    },
    onEvent: broadcast,
  });
  acp = acpClient;

  const refreshPlugins = async (): Promise<CliPluginSummary[]> => {
    if (options.acpSpawner) return cachedPlugins;
    const list = await listAgyPlugins(acpClient.getBinaryPath(), options.cwd);
    cachedPlugins = list;
    broadcast({ kind: 'plugins_updated', plugins: list });
    return list;
  };

  const refreshQuota = async (): Promise<PlanQuota> => {
    if (quotaFetchInFlight) return quotaFetchInFlight;
    quotaFetchInFlight = fetchAgyPlanQuota(acpClient.getBinaryPath(), options.cwd)
      .then((q) => {
        cachedQuota = q;
        broadcast({ kind: 'quota_updated', quota: q });
        return q;
      })
      .finally(() => {
        quotaFetchInFlight = null;
      });
    return quotaFetchInFlight;
  };

  const listTitledSessions = async (): Promise<SessionSummary[]> => {
    const list = await acpClient.listSessions();
    return list.map((s) => ({
      ...s,
      title: titleStore.get(s.sessionId) ?? s.title,
    }));
  };

  const emitReadyOrAuth = async (target?: WebSocket): Promise<void> => {
    const send = (ev: ServerEvent) => {
      if (target) {
        if (target.readyState === WebSocket.OPEN) target.send(JSON.stringify(ev));
      } else {
        broadcast(ev);
      }
    };

    if (acpClient.isMissingBinary()) {
      send({
        kind: 'setup_required',
        reason: 'agy_not_found',
        message:
          'Antigravity CLI (agy) is not installed on this computer. Install it once, then click Check Again.',
        downloadUrl: 'https://antigravity.google/download',
      });
      return;
    }

    if (acpClient.isAuthRequired()) {
      send({
        kind: 'auth_required',
        authMethods: [...acpClient.getAuthMethods()],
        message: acpClient.isAuthenticating()
          ? 'Complete sign-in in the browser window that just opened...'
          : 'Sign in with your own Google account or Gemini API key to start chatting.',
        authenticating: acpClient.isAuthenticating(),
      });
      return;
    }

    const sessions = await listTitledSessions();
    const snapshot = acpClient.getReadySnapshot([...loops.getAll()], cachedQuota);
    send({
      ...snapshot,
      sessions,
      workspace: workspaceAuth.getStatus(),
      cliPlugins: cachedPlugins,
    });
    send({ kind: 'status', state: 'ready', message: 'Connected to agy acp' });
    if (!cachedQuota && !options.acpSpawner) {
      void refreshQuota();
    }
    if (cachedPlugins.length === 0 && !options.acpSpawner) {
      void refreshPlugins();
    }
  };

  const acpStartPromise = acpClient
    .start()
    .then(async () => {
      await emitReadyOrAuth();
    })
    .catch((err: unknown) => {
      if (acpClient.isMissingBinary() || acpClient.isAuthRequired()) return;
      const message = err instanceof Error ? err.message : String(err);
      logEvent('error', 'acp_boot_failed', { message });
      broadcast({ kind: 'status', state: 'error', message });
    });

  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', async (ws) => {
    clients.add(ws);
    ws.on('close', () => {
      clients.delete(ws);
    });

    await acpStartPromise;
    await emitReadyOrAuth(ws);

    ws.on('message', async (raw) => {
      let json: unknown;
      try {
        json = JSON.parse(raw.toString());
      } catch {
        ws.send(JSON.stringify({ kind: 'error', message: 'Invalid JSON payload' }));
        return;
      }

      const parsed = ClientCommandSchema.safeParse(json);
      if (!parsed.success) {
        ws.send(
          JSON.stringify({
            kind: 'error',
            message: `Invalid command: ${parsed.error.issues[0]?.message ?? 'unknown'}`,
          }),
        );
        return;
      }

      const cmd = parsed.data;
      try {
        switch (cmd.kind) {
          case 'prompt':
            await acpClient.prompt(cmd.text);
            broadcast({
              kind: 'sessions_updated',
              sessionId: acpClient.getActiveSessionId() ?? '',
              sessions: await listTitledSessions(),
            });
            if (!options.acpSpawner) {
              void refreshQuota();
            }
            break;
          case 'cancel':
            await acpClient.cancel();
            break;
          case 'permission_response':
            acpClient.respondToPermission(cmd.requestId, cmd.optionId);
            break;
          case 'set_model': {
            await acpClient.setModel(cmd.model);
            const sList = await listTitledSessions();
            broadcast({ ...acpClient.getReadySnapshot([...loops.getAll()], cachedQuota), sessions: sList });
            break;
          }
          case 'set_thought_level': {
            await acpClient.setThoughtLevel(cmd.thoughtLevel);
            const sList = await listTitledSessions();
            broadcast({ ...acpClient.getReadySnapshot([...loops.getAll()], cachedQuota), sessions: sList });
            break;
          }
          case 'session_new': {
            await acpClient.createNewSession();
            const sList = await listTitledSessions();
            broadcast({ ...acpClient.getReadySnapshot([...loops.getAll()], cachedQuota), sessions: sList });
            break;
          }
          case 'session_load': {
            const loaded = await acpClient.loadSession(cmd.sessionId);
            const sList = await listTitledSessions();
            const displayTitle = titleStore.get(cmd.sessionId) ?? loaded.title;
            broadcast({ ...acpClient.getReadySnapshot([...loops.getAll()], cachedQuota), sessions: sList });
            broadcast({
              kind: 'session_history',
              sessionId: cmd.sessionId,
              title: displayTitle,
              messages: [...loaded.messages],
              contextUsage: loaded.contextUsage,
            });
            break;
          }
          case 'session_rename': {
            await titleStore.set(cmd.sessionId, cmd.title);
            const sList = await listTitledSessions();
            broadcast({
              kind: 'sessions_updated',
              sessionId: acpClient.getActiveSessionId() ?? '',
              sessions: sList,
            });
            break;
          }
          case 'session_delete': {
            const isDeletingActive = acpClient.getActiveSessionId() === cmd.sessionId;
            if (isDeletingActive) {
              await acpClient.createNewSession();
            }
            await deleteAgyConversation(acpClient.getBinaryPath(), cmd.sessionId, options.cwd);
            await titleStore.remove(cmd.sessionId);
            const sList = await listTitledSessions();
            if (isDeletingActive) {
              broadcast({ ...acpClient.getReadySnapshot([...loops.getAll()], cachedQuota), sessions: sList });
              broadcast({
                kind: 'session_history',
                sessionId: acpClient.getActiveSessionId() ?? '',
                title: 'New conversation',
                messages: [],
                contextUsage: acpClient.getContextUsage(),
              });
            } else {
              broadcast({
                kind: 'sessions_updated',
                sessionId: acpClient.getActiveSessionId() ?? '',
                sessions: sList,
              });
            }
            break;
          }
          case 'refresh_quota':
            await refreshQuota();
            break;
          case 'loop_create':
            await loops.create(cmd.job);
            break;
          case 'loop_toggle':
            await loops.toggle(cmd.id, cmd.enabled);
            break;
          case 'loop_run_now':
            await loops.runNow(cmd.id);
            break;
          case 'loop_delete':
            await loops.remove(cmd.id);
            break;
          case 'authenticate':
            await acpClient.authenticate(cmd.methodId, cmd.apiKey);
            await emitReadyOrAuth();
            break;
          case 'logout':
            await acpClient.logout();
            break;
          case 'retry_connect':
            await acpClient.retryConnect();
            await emitReadyOrAuth();
            break;
          case 'workspace_save_oauth_client':
            await workspaceAuth.saveOAuthClient(cmd.clientId, cmd.clientSecret);
            break;
          case 'workspace_import_oauth_json':
            await workspaceAuth.importOAuthClientJson(cmd.rawJson);
            break;
          case 'workspace_clear_oauth_client':
            await workspaceAuth.clearOAuthClient();
            break;
          case 'workspace_connect': {
            const { authUrl } = workspaceAuth.startAuthorization(cmd.services, url);
            ws.send(JSON.stringify({ kind: 'workspace_oauth_open', url: authUrl }));
            break;
          }
          case 'workspace_disconnect':
            await workspaceAuth.disconnect(cmd.service);
            break;
          case 'workspace_test':
            await workspaceApis.testService(cmd.service);
            break;
          case 'plugins_refresh':
            await refreshPlugins();
            break;
          case 'plugin_toggle':
            broadcast({
              kind: 'plugins_updated',
              plugins: cachedPlugins,
              busyMessage: `${cmd.enabled ? 'Enabling' : 'Disabling'} ${cmd.name}...`,
            });
            await setAgyPluginEnabled(acpClient.getBinaryPath(), cmd.name, cmd.enabled, options.cwd);
            await refreshPlugins();
            break;
          case 'plugin_install':
            broadcast({
              kind: 'plugins_updated',
              plugins: cachedPlugins,
              busyMessage: `Installing ${cmd.target}...`,
            });
            await installAgyPlugin(acpClient.getBinaryPath(), cmd.target, options.cwd);
            await refreshPlugins();
            break;
          default: {
            const _exhaustive: never = cmd;
            return _exhaustive;
          }
        }
      } catch (err) {
        ws.send(
          JSON.stringify({
            kind: 'error',
            message: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    });
  });

  let closed = false;

  return {
    port: actualPort,
    url,
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      loops.stopAll();
      for (const ws of clients) {
        try {
          ws.terminate();
        } catch {
          // Ignore already closed socket
        }
      }
      clients.clear();
      wss.close();
      server.closeAllConnections();

      await Promise.race([
        Promise.allSettled([
          acpClient.stop(),
          new Promise<void>((resolveClose) => server.close(() => resolveClose())),
        ]),
        new Promise<void>((resolveTimeout) => {
          const t = setTimeout(resolveTimeout, 1800);
          t.unref();
        }),
      ]);
      acpClient.forceKillSync();
    },
    forceStopSync(): void {
      closed = true;
      loops.stopAll();
      for (const ws of clients) {
        try {
          ws.terminate();
        } catch {
          // Ignore
        }
      }
      clients.clear();
      server.closeAllConnections();
      acpClient.forceKillSync();
    },
  };
}
