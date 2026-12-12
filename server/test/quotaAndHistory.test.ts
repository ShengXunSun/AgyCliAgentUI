import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '@astra/shared';
import { AcpClient, type AcpProcessLike } from '../src/acp/client.js';
import { parseAgyUsageJson } from '../src/acp/quota.js';

describe('parseAgyUsageJson', () => {
  it('parses official agy -p /usage JSON into structured quota groups and buckets', () => {
    const raw = JSON.stringify({
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          description: 'Shared limits',
          groups: [
            {
              name: 'Gemini Models',
              description: 'Gemini 4 Neon, Gemini 4 Hydrogen',
              buckets: [
                {
                  id: 'gemini-weekly',
                  name: 'Weekly Limit Remaining',
                  window: 'weekly',
                  remaining_fraction: 0.7486,
                  reset_time: '2026-12-13T05:27:31Z',
                },
                {
                  id: 'gemini-5h',
                  name: 'Five Hour Limit Remaining',
                  window: '5h',
                  remaining_fraction: 0.9107,
                  reset_time: '2026-12-12T16:26:33Z',
                },
              ],
            },
          ],
        },
      },
    });

    const parsed = parseAgyUsageJson(raw, '2026-12-12T15:00:00Z');
    expect(parsed.available).toBe(true);
    expect(parsed.groups).toHaveLength(1);
    expect(parsed.groups[0]?.buckets[0]?.remainingFraction).toBeCloseTo(0.7486, 4);
    expect(parsed.groups[0]?.buckets[1]?.window).toBe('5h');
  });

  it('handles unavailable quota cleanly without throwing', () => {
    const parsed = parseAgyUsageJson('no json here');
    expect(parsed.available).toBe(false);
    expect(parsed.groups).toEqual([]);
  });
});

describe('AcpClient session/load history replay', () => {
  it('captures replayed user and assistant messages, strips mood tags, and preserves context usage', async () => {
    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const emitter = new EventEmitter();

    let buf = '';
    stdin.on('data', (chunk: Buffer) => {
      buf += chunk.toString();
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const msg = JSON.parse(line) as { id?: number; method?: string };
        if (msg.method === 'initialize') {
          stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }) + '\n');
        } else if (msg.method === 'session/new') {
          stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's-new' } }) + '\n');
        } else if (msg.method === 'session/load') {
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              method: 'session/update',
              params: {
                sessionId: 's-old',
                update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Check calendar' } },
              },
            }) + '\n',
          );
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              method: 'session/update',
              params: {
                sessionId: 's-old',
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text: '[mood:happy] You have one meeting at 3pm.' },
                },
              },
            }) + '\n',
          );
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              method: 'session/update',
              params: {
                sessionId: 's-old',
                update: { sessionUpdate: 'usage_update', used: 24874, size: 1048576 },
              },
            }) + '\n',
          );
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              method: 'session/update',
              params: {
                sessionId: 's-old',
                update: { sessionUpdate: 'session_info_update', title: 'Calendar Check' },
              },
            }) + '\n',
          );
          stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's-old' } }) + '\n');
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
    const client = new AcpClient({
      cwd: process.cwd(),
      spawner: () => proc,
      onEvent: (ev) => events.push(ev),
    });

    await client.start();
    const loaded = await client.loadSession('s-old');

    expect(loaded.title).toBe('Calendar Check');
    expect(loaded.messages).toEqual([
      { id: 'hist-0-user', role: 'user', text: 'Check calendar' },
      { id: 'hist-1-assistant', role: 'assistant', text: 'You have one meeting at 3pm.' },
    ]);
    expect(loaded.contextUsage.used).toBe(24874);
    expect(loaded.contextUsage.size).toBe(1048576);
    expect(events.some((e) => e.kind === 'speakable_sentence')).toBe(false);

    await client.stop();
  });
});
