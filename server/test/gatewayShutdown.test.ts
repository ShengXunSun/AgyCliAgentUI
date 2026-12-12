import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import type { AcpProcessLike } from '../src/acp/client.js';
import { startBridgeServer } from '../src/ws/gateway.js';

function createHangingMockAcp(): { proc: AcpProcessLike; killed: () => boolean } {
  const stdin = new PassThrough();
  const stdout = new PassThrough();
  const stderr = new PassThrough();
  const emitter = new EventEmitter();
  let isKilled = false;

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
        stdout.write(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result: { sessionId: 's-close' } }) + '\n');
      }
    }
  });

  const proc: AcpProcessLike = {
    stdin,
    stdout,
    stderr,
    kill() {
      isKilled = true;
      emitter.emit('exit', 0);
      return true;
    },
    on(event: 'exit' | 'error', listener: (...args: unknown[]) => void) {
      emitter.on(event, listener);
    },
  };

  return { proc, killed: () => isKilled };
}

describe('Bridge server shutdown', () => {
  it('terminates keep-alive HTTP, open WebSocket, and unresponsive ACP child promptly on close', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'astra-shutdown-'));
    const mock = createHangingMockAcp();
    try {
      const bridge = await startBridgeServer({
        port: 0,
        cwd: process.cwd(),
        dataDir: dir,
        acpSpawner: () => mock.proc,
      });

      const healthRes = await fetch(`${bridge.url}/api/health`);
      expect(healthRes.ok).toBe(true);

      const ws = new WebSocket(`ws://127.0.0.1:${bridge.port}/ws`);
      await new Promise<void>((resolveOpen) => ws.once('open', () => resolveOpen()));

      const wsClosed = new Promise<void>((resolveClosed) => ws.once('close', () => resolveClosed()));

      const t0 = performance.now();
      await bridge.close();
      const elapsedMs = performance.now() - t0;

      await wsClosed;
      expect(mock.killed()).toBe(true);
      expect(elapsedMs).toBeLessThan(1000);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
