import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { LoopCreateInputSchema } from '@astra/shared';
import type { LoopRunner } from '../scheduler/loopRunner.js';

export const ASTRA_LOOPS_MCP_SERVER_NAME = 'astra-loops';
export const ASTRA_LOOPS_MCP_TOOLS = [
  'list_loops',
  'create_loop',
  'toggle_loop',
  'delete_loop',
] as const;

export interface LoopsMcpHandlerOptions {
  readonly loops: LoopRunner;
  readonly authToken?: string;
  readonly version?: string;
}

const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0').optional(),
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
});

const ToggleLoopArgsSchema = z.object({
  id: z.string().trim().min(1),
  enabled: z.boolean(),
});

const DeleteLoopArgsSchema = z.object({
  id: z.string().trim().min(1),
});

const TIMEZONE_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\b(hong\s*kong|hkt)\b/i, 'Asia/Hong_Kong'],
  [/\b(taipei|taiwan)\b/i, 'Asia/Taipei'],
  [/\b(shanghai|beijing|china|cst|utc\+?8|gmt\+?8)\b/i, 'Asia/Shanghai'],
  [/\b(singapore|sgt)\b/i, 'Asia/Singapore'],
  [/\b(tokyo|japan|jst)\b/i, 'Asia/Tokyo'],
  [/\b(seoul|korea|kst)\b/i, 'Asia/Seoul'],
  [/\b(new\s*york|eastern|est|edt)\b/i, 'America/New_York'],
  [/\b(los\s*angeles|pacific|pst|pdt|san\s*francisco)\b/i, 'America/Los_Angeles'],
  [/\b(chicago|central|cdt)\b/i, 'America/Chicago'],
  [/\b(london|uk|bst|gmt)\b/i, 'Europe/London'],
  [/\b(paris|berlin|cet|cest)\b/i, 'Europe/Paris'],
  [/\b(sydney|aest|aedt)\b/i, 'Australia/Sydney'],
  [/\b(utc)\b/i, 'UTC'],
];

export function isValidIanaTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat(undefined, { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function getHostTimezone(): string {
  const host = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return host && isValidIanaTimezone(host) ? host : 'UTC';
}

export function normalizeTimezone(raw?: string, fallbackText?: string): string {
  if (raw && raw.trim().length > 0) {
    const trimmed = raw.trim();
    if (isValidIanaTimezone(trimmed)) return trimmed;
    for (const [pattern, iana] of TIMEZONE_ALIASES) {
      if (pattern.test(trimmed)) return iana;
    }
  }
  if (fallbackText) {
    for (const [pattern, iana] of TIMEZONE_ALIASES) {
      if (pattern.test(fallbackText)) return iana;
    }
  }
  return getHostTimezone();
}

const TOOL_DEFINITIONS = [
  {
    name: 'list_loops',
    description:
      'List all persistent Astra Companion loop tasks currently saved on disk and shown in the user Loops panel.',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'create_loop',
    description:
      'Create and arm a persistent recurring loop task in Astra Companion. The loop survives app restarts and immediately appears in the user Loops panel.',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Short human-friendly name, e.g. "Daily Morning Greeting".',
        },
        cron: {
          type: 'string',
          description:
            'Standard 5-field cron expression (minute hour day-of-month month day-of-week), e.g. "0 9 * * *" for daily at 9:00 AM.',
        },
        timezone: {
          type: 'string',
          description:
            'IANA timezone name such as "Asia/Hong_Kong", "America/New_York", or "UTC".',
        },
        prompt: {
          type: 'string',
          description: 'Self-contained instruction Astra should run every time the loop fires.',
        },
        announceAudio: {
          type: 'boolean',
          description: 'Whether Astra should speak the loop result aloud (default true).',
        },
      },
      required: ['name', 'cron', 'timezone', 'prompt'],
      additionalProperties: false,
    },
  },
  {
    name: 'toggle_loop',
    description:
      'Enable or pause an existing persistent loop task in the user Loops panel by loop id or exact name.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The loop id (or exact loop name) to enable or pause.',
        },
        enabled: {
          type: 'boolean',
          description: 'True to enable/arm the loop, false to pause it.',
        },
      },
      required: ['id', 'enabled'],
      additionalProperties: false,
    },
  },
  {
    name: 'delete_loop',
    description:
      'Permanently delete a persistent loop task from disk and remove it from the user Loops panel.',
    inputSchema: {
      type: 'object',
      properties: {
        id: {
          type: 'string',
          description: 'The loop id (or exact loop name) to delete.',
        },
      },
      required: ['id'],
      additionalProperties: false,
    },
  },
] as const;

const MCP_INSTRUCTIONS = [
  'Use the astra-loops tools to create, list, pause/resume, or delete recurring loop tasks and daily reminders.',
  'Always prefer astra-loops/create_loop over the built-in schedule tool so loops persist across app restarts and appear immediately in the Astra Companion Loops panel.',
].join(' ');

function readJsonBody(req: IncomingMessage, maxBytes = 256 * 1024): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        rejectBody(new Error('MCP request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rejectBody);
  });
}

function sendRpcJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  sessionId = 'astra-loops-1',
): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Mcp-Session-Id': sessionId,
  });
  res.end(JSON.stringify(body));
}

function toolResult(payload: unknown, isError = false): {
  content: Array<{ type: 'text'; text: string }>;
  isError?: boolean;
} {
  return {
    content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

export function createLoopsMcpHandler(
  options: LoopsMcpHandlerOptions,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const version = options.version ?? '0.1.6';

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (options.authToken) {
      const authHeader = req.headers.authorization ?? '';
      if (authHeader !== `Bearer ${options.authToken}`) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
    }

    if (req.method === 'GET') {
      res.writeHead(405, { Allow: 'POST, DELETE' });
      res.end();
      return;
    }

    if (req.method === 'DELETE') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST, DELETE' });
      res.end();
      return;
    }

    let rawBody = '';
    try {
      rawBody = await readJsonBody(req);
    } catch (err) {
      sendRpcJson(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: err instanceof Error ? err.message : 'Invalid body' },
      });
      return;
    }

    if (!rawBody.trim()) {
      res.writeHead(202);
      res.end();
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      sendRpcJson(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
      return;
    }

    const parsed = JsonRpcRequestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      sendRpcJson(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC request' },
      });
      return;
    }

    const msg = parsed.data;
    if (msg.id === undefined || msg.method.startsWith('notifications/')) {
      res.writeHead(202);
      res.end();
      return;
    }

    if (msg.method === 'initialize') {
      const params =
        typeof msg.params === 'object' && msg.params !== null
          ? (msg.params as Record<string, unknown>)
          : {};
      const protocolVersion =
        typeof params.protocolVersion === 'string' && params.protocolVersion.length > 0
          ? params.protocolVersion
          : '2025-03-26';
      sendRpcJson(res, 200, {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: ASTRA_LOOPS_MCP_SERVER_NAME, version },
          instructions: MCP_INSTRUCTIONS,
        },
      });
      return;
    }

    if (msg.method === 'ping') {
      sendRpcJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: {} });
      return;
    }

    if (msg.method === 'tools/list') {
      sendRpcJson(res, 200, {
        jsonrpc: '2.0',
        id: msg.id,
        result: { tools: TOOL_DEFINITIONS },
      });
      return;
    }

    if (msg.method === 'tools/call') {
      const params =
        typeof msg.params === 'object' && msg.params !== null
          ? (msg.params as Record<string, unknown>)
          : {};
      const toolName = typeof params.name === 'string' ? params.name : '';
      const rawArgs =
        typeof params.arguments === 'object' && params.arguments !== null
          ? (params.arguments as Record<string, unknown>)
          : {};

      try {
        switch (toolName) {
          case 'list_loops': {
            sendRpcJson(res, 200, {
              jsonrpc: '2.0',
              id: msg.id,
              result: toolResult({ loops: options.loops.getAll() }),
            });
            return;
          }

          case 'create_loop': {
            const rawTz = typeof rawArgs.timezone === 'string' ? rawArgs.timezone : undefined;
            const rawPrompt = typeof rawArgs.prompt === 'string' ? rawArgs.prompt : '';
            const normalizedTz = normalizeTimezone(rawTz, rawPrompt);
            const validated = LoopCreateInputSchema.safeParse({
              name: rawArgs.name,
              cron: rawArgs.cron,
              timezone: normalizedTz,
              prompt: rawArgs.prompt,
              announceAudio:
                typeof rawArgs.announceAudio === 'boolean' ? rawArgs.announceAudio : true,
            });
            if (!validated.success) {
              sendRpcJson(res, 200, {
                jsonrpc: '2.0',
                id: msg.id,
                result: toolResult(
                  { error: validated.error.issues[0]?.message ?? 'Invalid loop parameters' },
                  true,
                ),
              });
              return;
            }
            const existing = options.loops.findMatching(validated.data.cron, validated.data.prompt);
            if (existing) {
              sendRpcJson(res, 200, {
                jsonrpc: '2.0',
                id: msg.id,
                result: toolResult({ alreadyExists: true, loop: existing }),
              });
              return;
            }
            const created = await options.loops.create(validated.data);
            sendRpcJson(res, 200, {
              jsonrpc: '2.0',
              id: msg.id,
              result: toolResult({ created: true, loop: created }),
            });
            return;
          }

          case 'toggle_loop': {
            const validated = ToggleLoopArgsSchema.safeParse(rawArgs);
            if (!validated.success) {
              sendRpcJson(res, 200, {
                jsonrpc: '2.0',
                id: msg.id,
                result: toolResult(
                  { error: validated.error.issues[0]?.message ?? 'Invalid toggle arguments' },
                  true,
                ),
              });
              return;
            }
            const updated = await options.loops.toggle(validated.data.id, validated.data.enabled);
            if (!updated) {
              sendRpcJson(res, 200, {
                jsonrpc: '2.0',
                id: msg.id,
                result: toolResult({ error: `No loop found matching "${validated.data.id}"` }, true),
              });
              return;
            }
            sendRpcJson(res, 200, {
              jsonrpc: '2.0',
              id: msg.id,
              result: toolResult({ updated: true, loop: updated }),
            });
            return;
          }

          case 'delete_loop': {
            const validated = DeleteLoopArgsSchema.safeParse(rawArgs);
            if (!validated.success) {
              sendRpcJson(res, 200, {
                jsonrpc: '2.0',
                id: msg.id,
                result: toolResult(
                  { error: validated.error.issues[0]?.message ?? 'Invalid delete arguments' },
                  true,
                ),
              });
              return;
            }
            const removed = await options.loops.remove(validated.data.id);
            if (!removed) {
              sendRpcJson(res, 200, {
                jsonrpc: '2.0',
                id: msg.id,
                result: toolResult({ error: `No loop found matching "${validated.data.id}"` }, true),
              });
              return;
            }
            sendRpcJson(res, 200, {
              jsonrpc: '2.0',
              id: msg.id,
              result: toolResult({ deleted: true, id: removed.id, name: removed.name }),
            });
            return;
          }

          default:
            sendRpcJson(res, 200, {
              jsonrpc: '2.0',
              id: msg.id,
              result: toolResult({ error: `Unknown tool: ${toolName}` }, true),
            });
            return;
        }
      } catch (err) {
        sendRpcJson(res, 200, {
          jsonrpc: '2.0',
          id: msg.id,
          result: toolResult(
            { error: err instanceof Error ? err.message : String(err) },
            true,
          ),
        });
        return;
      }
    }

    sendRpcJson(res, 200, {
      jsonrpc: '2.0',
      id: msg.id,
      error: { code: -32601, message: `Method not found: ${msg.method}` },
    });
  };
}
