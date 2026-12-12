import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '@astra/shared';
import { AcpClient, type AcpProcessLike } from '../src/acp/client.js';

function createAuthMockAcp() {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const emitter = new EventEmitter();
  let authenticated = false;

  let buf = '';
  stdin.on('data', (chunk: Buffer) => {
    buf += chunk.toString();
    const lines = buf.split('\n');
    buf = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.trim()) continue;
      const msg = JSON.parse(line) as { id?: number; method?: string; params?: { methodId?: string } };
      if (msg.method === 'initialize') {
        stdout.write(
          JSON.stringify({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              protocolVersion: 1,
              agentCapabilities: { auth: { logout: {} } },
              authMethods: [
                { id: 'oauth-personal', name: 'Log in with Google', description: 'Google OAuth' },
                { id: 'gemini-api-key', name: 'Gemini API key', description: 'AI Studio key' },
              ],
            },
          }) + '\n',
        );
      } else if (msg.method === 'session/new') {
        if (!authenticated) {
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              id: msg.id,
              error: { code: -32000, message: 'Authentication required' },
            }) + '\n',
          );
        } else {
          stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              id: msg.id,
              result: { sessionId: 'authed-sess-1', configOptions: [] },
            }) + '\n',
          );
        }
      } else if (msg.method === 'authenticate') {
        authenticated = true;
        stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
      } else if (msg.method === 'logout') {
        authenticated = false;
        stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: {} }) + '\n');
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

  return { proc };
}

function createMissingBinaryMockAcp(): AcpProcessLike {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const emitter = new EventEmitter();

  setTimeout(() => {
    const err = Object.assign(new Error('spawn agy.exe ENOENT'), { code: 'ENOENT' });
    emitter.emit('error', err);
  }, 5);

  return {
    stdin,
    stdout,
    stderr,
    kill() {
      return true;
    },
    on(event: 'exit' | 'error', listener: (...args: unknown[]) => void) {
      emitter.on(event, listener);
    },
  };
}

describe('AcpClient authentication and onboarding', () => {
  it('emits auth_required on -32000, completes authenticate, and returns to auth_required on logout', async () => {
    const events: ServerEvent[] = [];
    const mock = createAuthMockAcp();

    const client = new AcpClient({
      cwd: process.cwd(),
      spawner: () => mock.proc,
      onEvent: (ev) => events.push(ev),
    });

    await client.start();
    expect(client.isAuthRequired()).toBe(true);
    expect(client.getAuthMethods().map((m) => m.id)).toEqual(['oauth-personal', 'gemini-api-key']);
    expect(events.some((e) => e.kind === 'auth_required' && !e.authenticating)).toBe(true);

    await client.authenticate('oauth-personal');
    expect(client.isAuthRequired()).toBe(false);
    expect(client.getReadySnapshot([]).sessionId).toBe('authed-sess-1');
    expect(client.getReadySnapshot([]).canLogout).toBe(true);

    await client.logout();
    expect(client.isAuthRequired()).toBe(true);
    expect(events[events.length - 1]?.kind).toBe('auth_required');

    await client.stop();
  });

  it('emits setup_required cleanly when agy.exe is missing (ENOENT)', async () => {
    const events: ServerEvent[] = [];
    const client = new AcpClient({
      cwd: process.cwd(),
      spawner: () => createMissingBinaryMockAcp(),
      onEvent: (ev) => events.push(ev),
    });

    await client.start().catch(() => undefined);
    expect(client.isMissingBinary()).toBe(true);
    expect(events.some((e) => e.kind === 'setup_required' && e.reason === 'agy_not_found')).toBe(
      true,
    );
  });
});
