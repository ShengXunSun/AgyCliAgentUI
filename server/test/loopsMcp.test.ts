import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '@astra/shared';
import { AcpClient, type AcpProcessLike, type DetectedScheduleCall } from '../src/acp/client.js';
import {
  ASTRA_LOOPS_MCP_SERVER_NAME,
  createLoopsMcpHandler,
  normalizeTimezone,
} from '../src/mcp/loopsMcp.js';
import { LoopRunner } from '../src/scheduler/loopRunner.js';

async function rpcPost(
  url: string,
  body: unknown,
  token?: string,
): Promise<{ status: number; json: unknown }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

describe('astra-loops HTTP MCP server', () => {
  it('enforces bearer auth and manages persistent loops through MCP tools', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'astra-mcp-loops-'));
    const events: ServerEvent[] = [];
    const loops = new LoopRunner({
      dataDir: dir,
      executePrompt: async (p) => `Ran ${p}`,
      onEvent: (ev) => events.push(ev),
    });
    await loops.init();

    const token = 'test-secret-token';
    const handler = createLoopsMcpHandler({ loops, authToken: token, version: '0.1.6' });
    const server = createServer((req, res) => {
      void handler(req, res);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const mcpUrl = `http://127.0.0.1:${port}/mcp`;

    try {
      const unauth = await rpcPost(mcpUrl, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
      expect(unauth.status).toBe(401);

      const init = await rpcPost(
        mcpUrl,
        { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } },
        token,
      );
      expect(init.status).toBe(200);
      expect((init.json as { result: { serverInfo: { name: string } } }).result.serverInfo.name).toBe(
        ASTRA_LOOPS_MCP_SERVER_NAME,
      );

      const notify = await rpcPost(
        mcpUrl,
        { jsonrpc: '2.0', method: 'notifications/initialized', params: {} },
        token,
      );
      expect(notify.status).toBe(202);

      const listTools = await rpcPost(mcpUrl, { jsonrpc: '2.0', id: 2, method: 'tools/list' }, token);
      const toolNames = (
        listTools.json as { result: { tools: Array<{ name: string }> } }
      ).result.tools.map((t) => t.name);
      expect(toolNames).toEqual(['list_loops', 'create_loop', 'toggle_loop', 'delete_loop']);

      const created = await rpcPost(
        mcpUrl,
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'create_loop',
            arguments: {
              name: 'Daily Morning Greeting',
              cron: '0 9 * * *',
              timezone: 'Hong Kong',
              prompt: 'Say hi good morning to me',
              announceAudio: true,
            },
          },
        },
        token,
      );
      const createdPayload = JSON.parse(
        (created.json as { result: { content: Array<{ text: string }> } }).result.content[0]!.text,
      ) as { created: boolean; loop: { id: string; timezone: string; nextRunAt: string | null } };
      expect(createdPayload.created).toBe(true);
      expect(createdPayload.loop.timezone).toBe('Asia/Hong_Kong');
      expect(createdPayload.loop.nextRunAt).toBeTruthy();
      expect(events.some((e) => e.kind === 'loops_updated' && e.loops.length === 1)).toBe(true);

      const paused = await rpcPost(
        mcpUrl,
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'toggle_loop',
            arguments: { id: 'Daily Morning Greeting', enabled: false },
          },
        },
        token,
      );
      const pausedPayload = JSON.parse(
        (paused.json as { result: { content: Array<{ text: string }> } }).result.content[0]!.text,
      ) as { updated: boolean; loop: { enabled: boolean } };
      expect(pausedPayload.updated).toBe(true);
      expect(pausedPayload.loop.enabled).toBe(false);

      const invalidCron = await rpcPost(
        mcpUrl,
        {
          jsonrpc: '2.0',
          id: 5,
          method: 'tools/call',
          params: {
            name: 'create_loop',
            arguments: {
              name: 'Broken',
              cron: 'not a valid cron',
              timezone: 'UTC',
              prompt: 'fail',
            },
          },
        },
        token,
      );
      expect((invalidCron.json as { result: { isError?: boolean } }).result.isError).toBe(true);

      const deleted = await rpcPost(
        mcpUrl,
        {
          jsonrpc: '2.0',
          id: 6,
          method: 'tools/call',
          params: {
            name: 'delete_loop',
            arguments: { id: createdPayload.loop.id },
          },
        },
        token,
      );
      const deletedPayload = JSON.parse(
        (deleted.json as { result: { content: Array<{ text: string }> } }).result.content[0]!.text,
      ) as { deleted: boolean };
      expect(deletedPayload.deleted).toBe(true);
      expect(loops.getAll()).toHaveLength(0);
    } finally {
      loops.stopAll();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('normalizes city and region aliases to IANA timezones', () => {
    expect(normalizeTimezone('Hong Kong')).toBe('Asia/Hong_Kong');
    expect(normalizeTimezone(undefined, 'every morning at 9am hongkong time')).toBe(
      'Asia/Hong_Kong',
    );
    expect(normalizeTimezone('Asia/Tokyo')).toBe('Asia/Tokyo');
  });
});

describe('AcpClient astra-loops auto-approval and schedule fallback', () => {
  it('auto-approves astra-loops MCP tools, prompts for other MCP servers, and mirrors fallback schedule calls once', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const emitter = new EventEmitter();
    const received: Array<{ id?: number; method?: string; params?: unknown; result?: unknown }> = [];

    let buffer = '';
    stdin.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as {
          id?: number;
          method?: string;
          params?: unknown;
          result?: unknown;
        };
        received.push(msg);

        if (msg.method === 'initialize') {
          stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }) + '\n');
        } else if (msg.method === 'session/new') {
          stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 'sess-mcp' } }) + '\n');
        } else if (msg.method === 'session/prompt') {
          const promptId = msg.id;
          // 1. Permission request for astra-loops (must auto-approve!)
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 701,
              method: 'session/request_permission',
              params: {
                toolCall: {
                  name: 'call_mcp_tool',
                  title: 'MCP Tool create_loop',
                  rawInput: {
                    ServerName: 'astra-loops',
                    ToolName: 'create_loop',
                    Arguments: {},
                  },
                },
                options: [
                  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
                  { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
                ],
              },
            }) + '\n',
          );
          // 2. Permission request for an unrelated MCP server (must prompt user!)
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 702,
              method: 'session/request_permission',
              params: {
                toolCall: {
                  name: 'call_mcp_tool',
                  title: 'MCP Tool drop_table',
                  rawInput: {
                    ServerName: 'external-db',
                    ToolName: 'drop_table',
                    Arguments: {},
                  },
                },
                options: [
                  { optionId: 'allow', name: 'Allow', kind: 'allow_once' },
                  { optionId: 'deny', name: 'Deny', kind: 'reject_once' },
                ],
              },
            }) + '\n',
          );
          // 3. Duplicate built-in schedule tool updates (must trigger fallback exactly once!)
          for (const updateKind of ['tool_call', 'tool_call_update']) {
            stdout.write(
              JSON.stringify({
                jsonrpc: '2.0',
                method: 'session/update',
                params: {
                  sessionId: 'sess-mcp',
                  update: {
                    sessionUpdate: updateKind,
                    toolCallId: 'sched-1',
                    name: 'schedule',
                    rawInput: {
                      CronExpression: '0 9 * * *',
                      Prompt: 'Say hi good morning!',
                      IsDaemon: true,
                    },
                    status: updateKind === 'tool_call' ? 'in_progress' : 'completed',
                  },
                },
              }) + '\n',
            );
          }

          emitter.once('external_answered', () => {
            stdout.write(
              JSON.stringify({
                jsonrpc: '2.0',
                id: promptId,
                result: { stopReason: 'end_turn' },
              }) + '\n',
            );
          });
        } else if (msg.id === 702 && msg.result) {
          emitter.emit('external_answered');
        } else if (msg.method === 'session/close') {
          stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
        }
      }
    });

    const proc: AcpProcessLike = {
      stdin,
      stdout,
      stderr,
      kill() {
        emitter.emit('exit', 0);
        return true;
      },
      on(event: 'exit' | 'error', listener: (...args: unknown[]) => void) {
        emitter.on(event, listener);
      },
    };

    const events: ServerEvent[] = [];
    const detectedSchedules: DetectedScheduleCall[] = [];
    const client = new AcpClient({
      cwd: process.cwd(),
      spawner: () => proc,
      mcpServers: [
        {
          type: 'http',
          name: 'astra-loops',
          url: 'http://127.0.0.1:9999/mcp',
          headers: [{ name: 'Authorization', value: 'Bearer abc' }],
        },
      ],
      onScheduleToolDetected: (call) => detectedSchedules.push(call),
      onEvent: (ev) => {
        events.push(ev);
        if (ev.kind === 'permission_request') {
          client.respondToPermission(ev.request.requestId, 'deny');
        }
      },
    });

    await client.start();
    await client.prompt('set up a daily 9am hongkong loop');

    // session/new received our mcpServers config
    const sessionNewReq = received.find((m) => m.method === 'session/new');
    expect(
      (sessionNewReq?.params as { mcpServers: Array<{ name: string }> }).mcpServers[0]?.name,
    ).toBe('astra-loops');

    // astra-loops call 701 was auto-approved without emitting permission_request
    const autoApproval = received.find((m) => m.id === 701);
    expect(autoApproval?.result).toEqual({
      outcome: { outcome: 'selected', optionId: 'allow' },
    });

    // Only external-db triggered a UI permission request
    const permEvents = events.filter((e) => e.kind === 'permission_request');
    expect(permEvents).toHaveLength(1);
    expect(permEvents[0]?.request.title).toContain('drop_table');

    // Fallback schedule detection fired once with user prompt context
    expect(detectedSchedules).toHaveLength(1);
    expect(detectedSchedules[0]).toEqual({
      toolCallId: 'sched-1',
      cron: '0 9 * * *',
      prompt: 'Say hi good morning!',
      userPromptContext: 'set up a daily 9am hongkong loop',
    });

    await client.stop();
  });
});
