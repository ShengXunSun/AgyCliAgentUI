import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '@astra/shared';
import { AcpClient, type AcpProcessLike } from '../src/acp/client.js';
import { parseAgyPluginListJson } from '../src/acp/plugins.js';
import {
  ASTRA_WORKSPACE_MCP_SERVER_NAME,
  createWorkspaceMcpHandler,
} from '../src/mcp/workspaceMcp.js';
import { GoogleWorkspaceApis } from '../src/workspace/googleApis.js';
import {
  GoogleWorkspaceAuth,
  parseGoogleClientSecretJson,
} from '../src/workspace/googleAuth.js';
import type { SecretBox } from '../src/workspace/secretBox.js';

function createMockSecretBox(): SecretBox {
  return {
    kind: 'dpapi',
    encrypt: (plain) => `dpapi:ENC:${Buffer.from(plain, 'utf8').toString('base64')}`,
    decrypt: (cipher) =>
      Buffer.from(cipher.replace(/^dpapi:ENC:/, ''), 'base64').toString('utf8'),
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('GoogleWorkspaceAuth & OAuth client JSON parsing', () => {
  it('parses Google Cloud Desktop client_secret JSON and encrypts tokens at rest', async () => {
    const parsed = parseGoogleClientSecretJson(
      JSON.stringify({
        installed: {
          client_id: '1234567890-abc.apps.googleusercontent.com',
          client_secret: 'GOCSPX-testsecret',
        },
      }),
    );
    expect(parsed.clientId).toBe('1234567890-abc.apps.googleusercontent.com');
    expect(parsed.clientSecret).toBe('GOCSPX-testsecret');

    const dir = await mkdtemp(join(tmpdir(), 'astra-ws-auth-'));
    try {
      const mockFetch: typeof fetch = async (input) => {
        const url = String(input);
        if (url.includes('oauth2.googleapis.com/token')) {
          return jsonResponse({
            access_token: 'ya29.initial-token',
            refresh_token: '1//refresh-token-123',
            expires_in: 3600,
            scope: [
              'https://www.googleapis.com/auth/userinfo.email',
              'https://www.googleapis.com/auth/gmail.modify',
              'https://www.googleapis.com/auth/gmail.compose',
              'https://www.googleapis.com/auth/gmail.send',
              'https://www.googleapis.com/auth/calendar',
              'https://www.googleapis.com/auth/drive',
              'https://www.googleapis.com/auth/documents',
              'https://www.googleapis.com/auth/spreadsheets',
            ].join(' '),
          });
        }
        if (url.includes('oauth2/v2/userinfo')) {
          return jsonResponse({ email: 'alice@example.com' });
        }
        return jsonResponse({ ok: true });
      };

      const auth = new GoogleWorkspaceAuth({
        dataDir: dir,
        secretBox: createMockSecretBox(),
        fetchImpl: mockFetch,
      });
      await auth.init();
      await auth.saveOAuthClient(parsed.clientId, parsed.clientSecret);

      const { authUrl } = auth.startAuthorization(
        ['gmail', 'gcalendar', 'gdrive', 'gdocs', 'gsheets'],
        'http://127.0.0.1:4177',
      );
      const parsedAuthUrl = new URL(authUrl);
      expect(parsedAuthUrl.searchParams.get('code_challenge_method')).toBe('S256');
      const state = parsedAuthUrl.searchParams.get('state')!;

      const badCsrf = await auth.handleOAuthCallback(
        new URLSearchParams({ code: 'abc', state: 'wrong-state' }),
      );
      expect(badCsrf.ok).toBe(false);

      // Re-start and complete valid callback
      const second = auth.startAuthorization(
        ['gmail', 'gcalendar', 'gdrive', 'gdocs', 'gsheets'],
        'http://127.0.0.1:4177',
      );
      const validState = new URL(second.authUrl).searchParams.get('state')!;
      const cb = await auth.handleOAuthCallback(
        new URLSearchParams({ code: 'auth-code-1', state: validState }),
      );
      expect(cb.ok).toBe(true);
      expect(state).not.toBe(validState);

      const status = auth.getStatus();
      expect(status.accountEmail).toBe('alice@example.com');
      expect(status.services.every((s) => s.connected)).toBe(true);

      // Stored file is encrypted (never contains plaintext refresh token or secret)
      const rawFile = await readFile(join(dir, 'workspace-auth.json'), 'utf8');
      expect(rawFile).toContain('"kind": "dpapi"');
      expect(rawFile).not.toContain('1//refresh-token-123');
      expect(rawFile).not.toContain('GOCSPX-testsecret');

      // Reload from disk with same SecretBox
      const reloaded = new GoogleWorkspaceAuth({
        dataDir: dir,
        secretBox: createMockSecretBox(),
        fetchImpl: mockFetch,
      });
      await reloaded.init();
      expect(reloaded.getStatus().accountEmail).toBe('alice@example.com');
      expect(await reloaded.getAccessToken('gmail')).toBe('ya29.initial-token');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('astra-workspace HTTP MCP server across all 5 Google services', () => {
  it('enforces auth and executes Gmail, Calendar, Drive, Docs, and Sheets tools cleanly', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'astra-ws-mcp-'));
    const calls: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${url}`);

      if (url.includes('oauth2.googleapis.com/token')) {
        return jsonResponse({
          access_token: 'ya29.live',
          refresh_token: '1//rt',
          expires_in: 3600,
          scope: [
            'https://www.googleapis.com/auth/userinfo.email',
            'https://www.googleapis.com/auth/gmail.modify',
            'https://www.googleapis.com/auth/calendar',
            'https://www.googleapis.com/auth/drive',
            'https://www.googleapis.com/auth/documents',
            'https://www.googleapis.com/auth/spreadsheets',
          ].join(' '),
        });
      }
      if (url.includes('userinfo')) return jsonResponse({ email: 'tester@example.com' });
      if (url.includes('gmail/v1/users/me/messages?')) {
        return jsonResponse({ messages: [{ id: 'm1', threadId: 't1' }] });
      }
      if (url.includes('gmail/v1/users/me/messages/m1')) {
        return jsonResponse({
          id: 'm1',
          threadId: 't1',
          snippet: 'Hello from Gmail',
          labelIds: ['INBOX'],
          payload: {
            headers: [
              { name: 'Subject', value: 'Weekly Sync' },
              { name: 'From', value: 'bob@example.com' },
            ],
          },
        });
      }
      if (url.includes('calendar/v3/calendars/primary/events') && method === 'POST') {
        return jsonResponse({
          id: 'ev-1',
          summary: 'Design Review',
          start: { dateTime: '2026-12-14T10:00:00+08:00' },
          end: { dateTime: '2026-12-14T11:00:00+08:00' },
          htmlLink: 'https://calendar.google.com/event?eid=ev-1',
        });
      }
      if (url.includes('upload/drive/v3/files') && method === 'POST') {
        return jsonResponse({
          id: 'file-1',
          name: 'notes.md',
          mimeType: 'text/markdown',
          webViewLink: 'https://drive.google.com/file/d/file-1/view',
        });
      }
      if (url.includes('docs.googleapis.com/v1/documents/doc-1:batchUpdate')) {
        return jsonResponse({ replies: [{}] });
      }
      if (url.includes('docs.googleapis.com/v1/documents/doc-1')) {
        return jsonResponse({
          documentId: 'doc-1',
          title: 'Project Plan',
          body: { content: [{ endIndex: 12 }] },
        });
      }
      if (url.includes('sheets.googleapis.com/v4/spreadsheets/sh-1/values/')) {
        return jsonResponse({ updatedRange: 'Sheet1!A1:B1', updatedCells: 2 });
      }
      return jsonResponse({});
    };

    const auth = new GoogleWorkspaceAuth({ dataDir: dir, fetchImpl: mockFetch });
    await auth.init();
    await auth.saveOAuthClient('cid.apps.googleusercontent.com', 'csec');
    const started = auth.startAuthorization(
      ['gmail', 'gcalendar', 'gdrive', 'gdocs', 'gsheets'],
      'http://127.0.0.1:4177',
    );
    const st = new URL(started.authUrl).searchParams.get('state')!;
    await auth.handleOAuthCallback(new URLSearchParams({ code: 'ok', state: st }));

    const apis = new GoogleWorkspaceApis(auth, mockFetch);
    const token = 'ws-secret';
    const handler = createWorkspaceMcpHandler({ auth, apis, authToken: token, version: '0.2.0' });
    const server = createServer((req, res) => void handler(req, res));
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
    const port = (server.address() as { port: number }).port;
    const mcpUrl = `http://127.0.0.1:${port}/mcp/workspace`;

    const postMcp = async (body: unknown, authHeader?: string) => {
      const res = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(authHeader ? { Authorization: authHeader } : {}),
        },
        body: JSON.stringify(body),
      });
      return { status: res.status, json: (await res.json()) as Record<string, unknown> };
    };

    try {
      const denied = await postMcp({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect(denied.status).toBe(401);

      const init = await postMcp(
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
        `Bearer ${token}`,
      );
      expect((init.json.result as { serverInfo: { name: string } }).serverInfo.name).toBe(
        ASTRA_WORKSPACE_MCP_SERVER_NAME,
      );

      const toolsList = await postMcp(
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
        `Bearer ${token}`,
      );
      const names = (
        toolsList.json.result as { tools: Array<{ name: string }> }
      ).tools.map((t) => t.name);
      expect(names).toContain('gmail_search');
      expect(names).toContain('gcal_create_event');
      expect(names).toContain('gdrive_upload_file');
      expect(names).toContain('gdocs_append_text');
      expect(names).toContain('gsheets_update_range');

      const runTool = async (id: number, name: string, args: Record<string, unknown>) => {
        const r = await postMcp(
          { jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } },
          `Bearer ${token}`,
        );
        const content = (r.json.result as { content: Array<{ text: string }> }).content[0]!.text;
        return JSON.parse(content) as Record<string, unknown>;
      };

      const gmail = await runTool(3, 'gmail_search', { query: 'is:unread', maxResults: 5 });
      expect((gmail.messages as Array<{ subject: string }>)[0]?.subject).toBe('Weekly Sync');

      const cal = await runTool(4, 'gcal_create_event', {
        summary: 'Design Review',
        start: '2026-12-14T10:00:00+08:00',
        end: '2026-12-14T11:00:00+08:00',
      });
      expect(cal.id).toBe('ev-1');

      const drive = await runTool(5, 'gdrive_upload_file', {
        name: 'notes.md',
        content: '# Hello Drive',
      });
      expect(drive.id).toBe('file-1');

      const doc = await runTool(6, 'gdocs_append_text', {
        documentId: 'doc-1',
        text: '\nAdded line.',
      });
      expect(doc.appendedChars).toBe(12);

      const sheet = await runTool(7, 'gsheets_update_range', {
        spreadsheetId: 'sh-1',
        range: 'Sheet1!A1:B1',
        values: [['Task', 'Done']],
      });
      expect(sheet.updatedCells).toBe(2);
      expect(calls.length).toBeGreaterThanOrEqual(6);
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('AcpClient read-only auto-approval vs write gating for astra-workspace', () => {
  it('auto-approves read-only workspace tools and prompts user approval for write tools', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const emitter = new EventEmitter();
    const received: Array<{ id?: number; method?: string; result?: unknown }> = [];

    let buffer = '';
    stdin.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as { id?: number; method?: string; result?: unknown };
        received.push(msg);

        if (msg.method === 'initialize') {
          stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }) + '\n');
        } else if (msg.method === 'session/new') {
          stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's-ws' } }) + '\n');
        } else if (msg.method === 'session/prompt') {
          const promptId = msg.id;
          // Read-only gmail_search -> MUST auto-approve
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 801,
              method: 'session/request_permission',
              params: {
                toolCall: {
                  name: 'call_mcp_tool',
                  title: 'MCP Tool gmail_search',
                  rawInput: { ServerName: 'astra-workspace', ToolName: 'gmail_search', Arguments: {} },
                },
                options: [
                  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
                  { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
                ],
              },
            }) + '\n',
          );
          // Write gcal_create_event -> MUST ask user permission card!
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 802,
              method: 'session/request_permission',
              params: {
                toolCall: {
                  name: 'call_mcp_tool',
                  title: 'MCP Tool gcal_create_event',
                  rawInput: {
                    ServerName: 'astra-workspace',
                    ToolName: 'gcal_create_event',
                    Arguments: { summary: 'Lunch' },
                  },
                },
                options: [
                  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
                  { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
                ],
              },
            }) + '\n',
          );

          emitter.once('write_answered', () => {
            stdout.write(
              JSON.stringify({ jsonrpc: '2.0', id: promptId, result: { stopReason: 'end_turn' } }) + '\n',
            );
          });
        } else if (msg.id === 802 && msg.result) {
          emitter.emit('write_answered');
        } else if (msg.method === 'session/close') {
          stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
        }
      }
    });

    const proc: AcpProcessLike = {
      stdin,
      stdout,
      stderr,
      kill: () => {
        emitter.emit('exit', 0);
        return true;
      },
      on: (ev: 'exit' | 'error', fn: (...args: unknown[]) => void) => emitter.on(ev, fn),
    };

    const permEvents: ServerEvent[] = [];
    const client = new AcpClient({
      cwd: process.cwd(),
      spawner: () => proc,
      onEvent: (ev) => {
        if (ev.kind === 'permission_request') {
          permEvents.push(ev);
          client.respondToPermission(ev.request.requestId, 'allow');
        }
      },
    });

    await client.start();
    await client.prompt('Check mail and schedule lunch');

    expect(received.find((m) => m.id === 801)?.result).toEqual({
      outcome: { outcome: 'selected', optionId: 'allow' },
    });
    expect(permEvents).toHaveLength(1);
    expect(
      permEvents[0]?.kind === 'permission_request' ? permEvents[0].request.title : '',
    ).toContain('gcal_create_event');

    await client.stop();
  });
});

describe('parseAgyPluginListJson', () => {
  it('parses agy plugin list JSON cleanly', () => {
    const out = parseAgyPluginListJson(
      JSON.stringify([
        {
          name: 'gmail',
          enabled: true,
          version: '0.0.8',
          source: 'antigravity-plugins-official',
          skills: ['gmail'],
        },
        {
          name: 'whale-pet',
          enabled: false,
          version: '1.0.0',
          skills: [],
          mcpServers: ['pet-mcp'],
        },
      ]),
    );
    expect(out).toEqual([
      {
        name: 'gmail',
        enabled: true,
        version: '0.0.8',
        source: 'antigravity-plugins-official',
        skillCount: 1,
        mcpCount: 0,
      },
      {
        name: 'whale-pet',
        enabled: false,
        version: '1.0.0',
        source: undefined,
        skillCount: 0,
        mcpCount: 1,
      },
    ]);
  });
});
