import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ServerEvent } from '@astra/shared';
import { LoopRunner } from '../src/scheduler/loopRunner.js';

describe('LoopRunner persistence and execution', () => {
  it('persists loop jobs across restarts and executes runNow cleanly', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'astra-loops-'));
    try {
      const events: ServerEvent[] = [];
      const runnerA = new LoopRunner({
        dataDir: dir,
        executePrompt: async (prompt) => `Ran: ${prompt}`,
        onEvent: (ev) => events.push(ev),
      });
      await runnerA.init();

      const job = await runnerA.create({
        name: 'Morning calendar check',
        cron: '0 9 * * *',
        timezone: 'Asia/Shanghai',
        prompt: 'List today calendar events',
        announceAudio: true,
      });

      await runnerA.runNow(job.id);
      runnerA.stopAll();

      expect(events.some((e) => e.kind === 'loop_fired' && e.summary.includes('List today'))).toBe(
        true,
      );

      const runnerB = new LoopRunner({
        dataDir: dir,
        executePrompt: async () => 'ok',
        onEvent: () => undefined,
      });
      await runnerB.init();

      const loaded = runnerB.getAll();
      expect(loaded).toHaveLength(1);
      expect(loaded[0]?.name).toBe('Morning calendar check');
      expect(loaded[0]?.lastStatus).toBe('ok');
      runnerB.stopAll();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
