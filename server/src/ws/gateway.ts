import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { WebSocket, WebSocketServer } from 'ws';
import { ClientCommandSchema, type ServerEvent } from '@astra/shared';
import { AcpClient } from '../acp/client.js';
import { logEvent } from '../logger.js';
import { LoopRunner } from '../scheduler/loopRunner.js';

export interface BridgeServerOptions {
  readonly port: number;
  readonly cwd: string;
  readonly dataDir: string;
  readonly webDistDir?: string;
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

  const acp = new AcpClient({
    cwd: options.cwd,
    spawner: options.acpSpawner,
    onEvent: broadcast,
  });

  const loops = new LoopRunner({
    dataDir: options.dataDir,
    executePrompt: (promptText) => acp.runSerializedBackgroundPrompt(promptText),
    onEvent: broadcast,
  });

  await loops.init();

  const emitReadyOrAuth = async (target?: WebSocket): Promise<void> => {
    const send = (ev: ServerEvent) => {
      if (target) {
        if (target.readyState === WebSocket.OPEN) target.send(JSON.stringify(ev));
      } else {
        broadcast(ev);
      }
    };

    if (acp.isMissingBinary()) {
      send({
        kind: 'setup_required',
        reason: 'agy_not_found',
        message:
          'Antigravity CLI (agy) is not installed on this computer. Install it once, then click Check Again.',
        downloadUrl: 'https://antigravity.google/download',
      });
      return;
    }

    if (acp.isAuthRequired()) {
      send({
        kind: 'auth_required',
        authMethods: [...acp.getAuthMethods()],
        message: acp.isAuthenticating()
          ? 'Complete sign-in in the browser window that just opened...'
          : 'Sign in with your own Google account or Gemini API key to start chatting.',
        authenticating: acp.isAuthenticating(),
      });
      return;
    }

    const sessions = await acp.listSessions();
    const snapshot = acp.getReadySnapshot([...loops.getAll()]);
    send({ ...snapshot, sessions });
    send({ kind: 'status', state: 'ready', message: 'Connected to agy acp' });
  };

  const acpStartPromise = acp
    .start()
    .then(async () => {
      await emitReadyOrAuth();
    })
    .catch((err: unknown) => {
      if (acp.isMissingBinary() || acp.isAuthRequired()) return;
      const message = err instanceof Error ? err.message : String(err);
      logEvent('error', 'acp_boot_failed', { message });
      broadcast({ kind: 'status', state: 'error', message });
    });

  const server = createServer(async (req, res) => {
    const urlPath = (req.url ?? '/').split('?')[0] ?? '/';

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
            await acp.prompt(cmd.text);
            break;
          case 'cancel':
            await acp.cancel();
            break;
          case 'permission_response':
            acp.respondToPermission(cmd.requestId, cmd.optionId);
            break;
          case 'set_model': {
            await acp.setModel(cmd.model);
            const sList = await acp.listSessions();
            broadcast({ ...acp.getReadySnapshot([...loops.getAll()]), sessions: sList });
            break;
          }
          case 'set_thought_level': {
            await acp.setThoughtLevel(cmd.thoughtLevel);
            const sList = await acp.listSessions();
            broadcast({ ...acp.getReadySnapshot([...loops.getAll()]), sessions: sList });
            break;
          }
          case 'session_new': {
            await acp.createNewSession();
            const sList = await acp.listSessions();
            broadcast({ ...acp.getReadySnapshot([...loops.getAll()]), sessions: sList });
            break;
          }
          case 'session_load': {
            await acp.loadSession(cmd.sessionId);
            const sList = await acp.listSessions();
            broadcast({ ...acp.getReadySnapshot([...loops.getAll()]), sessions: sList });
            break;
          }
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
            await acp.authenticate(cmd.methodId, cmd.apiKey);
            await emitReadyOrAuth();
            break;
          case 'logout':
            await acp.logout();
            break;
          case 'retry_connect':
            await acp.retryConnect();
            await emitReadyOrAuth();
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

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(options.port, '127.0.0.1', () => resolveListen());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr !== null ? addr.port : options.port;
  const url = `http://127.0.0.1:${actualPort}`;
  logEvent('info', 'bridge_listening', { url });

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
          acp.stop(),
          new Promise<void>((resolveClose) => server.close(() => resolveClose())),
        ]),
        new Promise<void>((resolveTimeout) => {
          const t = setTimeout(resolveTimeout, 1800);
          t.unref();
        }),
      ]);
      acp.forceKillSync();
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
      acp.forceKillSync();
    },
  };
}
