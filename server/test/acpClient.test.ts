import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '@astra/shared';
import { AcpClient, type AcpProcessLike } from '../src/acp/client.js';

function createMockAcpProcess() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const emitter = new EventEmitter();
  const received: unknown[] = [];

  let buffer = '';
  stdin.on('data', (chunk: Buffer) => {
    buffer += chunk.toString();
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line) as { id?: number; method?: string; params?: unknown; result?: unknown };
      received.push(msg);

      if (msg.method === 'initialize') {
        stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: 1 } }) + '\n');
      } else if (msg.method === 'session/new') {
        stdout.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              sessionId: 'sess-1',
              configOptions: [
                {
                  id: 'model',
                  currentValue: 'gemini-4-hydrogen',
                  options: [{ value: 'gemini-4-hydrogen', name: 'Gemini 4 Hydrogen' }],
                },
                {
                  id: 'thought_level',
                  currentValue: 'low',
                  options: [{ value: 'low', name: 'Low' }],
                },
              ],
            },
          }) + '\n',
        );
      } else if (msg.method === 'session/prompt') {
        stdout.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: 900,
            method: 'session/request_permission',
            params: {
              toolCall: { title: 'Create Calendar Event', kind: 'gcalendar' },
              options: [
                { optionId: 'allow_once', name: 'Allow once' },
                { optionId: 'reject_once', name: 'Deny' },
              ],
            },
          }) + '\n',
        );
        const promptId = msg.id;
        emitter.once('perm_answered', () => {
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              method: 'session/update',
              params: {
                sessionId: 'sess-1',
                update: {
                  sessionUpdate: 'agent_message_chunk',
                  content: { type: 'text', text: '[mood:happy] All set! Meeting added.' },
                },
              },
            }) + '\n',
          );
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              id: promptId,
              result: { stopReason: 'end_turn' },
            }) + '\n',
          );
        });
      } else if (msg.id === 900 && msg.result) {
        emitter.emit('perm_answered', msg.result);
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

  return { proc, received };
}

describe('AcpClient', () => {
  it('relays permission requests, mood cues, and dual-channel speakable sentences', async () => {
    const events: ServerEvent[] = [];
    const mock = createMockAcpProcess();

    const client = new AcpClient({
      cwd: process.cwd(),
      spawner: () => mock.proc,
      onEvent: (ev) => {
        events.push(ev);
        if (ev.kind === 'permission_request') {
          client.respondToPermission(ev.request.requestId, 'allow_once');
        }
      },
    });

    await client.start();
    await client.prompt('Book a meeting');

    expect(events.some((e) => e.kind === 'permission_request')).toBe(true);
    expect(events.some((e) => e.kind === 'mood_change' && e.mood === 'happy')).toBe(true);
    expect(
      events.filter((e) => e.kind === 'speakable_sentence').map((e) => e.sentence),
    ).toEqual(['All set!', 'Meeting added.']);
    expect(events.some((e) => e.kind === 'turn_complete' && e.stopReason === 'end_turn')).toBe(
      true,
    );

    await client.stop();
  });
});
