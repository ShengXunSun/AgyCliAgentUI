import { randomUUID } from 'node:crypto';
import { Cron } from 'croner';
import type { LoopCreateInput, LoopJob, ServerEvent } from '@astra/shared';
import { logEvent } from '../logger.js';
import { LoopStore } from './loopStore.js';

export interface LoopRunnerOptions {
  readonly dataDir: string;
  readonly executePrompt: (prompt: string) => Promise<string>;
  readonly onEvent: (event: ServerEvent) => void;
}

export class LoopRunner {
  private readonly store: LoopStore;
  private readonly executePrompt: (prompt: string) => Promise<string>;
  private readonly onEvent: (event: ServerEvent) => void;
  private jobs: LoopJob[] = [];
  private readonly timers = new Map<string, Cron>();

  public constructor(options: LoopRunnerOptions) {
    this.store = new LoopStore(options.dataDir);
    this.executePrompt = options.executePrompt;
    this.onEvent = options.onEvent;
  }

  public async init(): Promise<void> {
    this.jobs = await this.store.load();
    for (const job of this.jobs) {
      if (job.enabled) {
        this.armCron(job);
      }
    }
  }

  public getAll(): readonly LoopJob[] {
    return this.jobs;
  }

  public async create(input: LoopCreateInput): Promise<LoopJob> {
    const probe = new Cron(input.cron, { timezone: input.timezone, paused: true });
    probe.stop();

    const job: LoopJob = {
      id: randomUUID(),
      name: input.name,
      cron: input.cron,
      timezone: input.timezone,
      prompt: input.prompt,
      enabled: true,
      announceAudio: input.announceAudio,
      lastRunAt: null,
      lastStatus: 'never',
      lastSummary: '',
    };

    this.jobs = [...this.jobs, job];
    await this.store.save(this.jobs);
    this.armCron(job);
    this.emitList();
    return job;
  }

  public async toggle(id: string, enabled: boolean): Promise<void> {
    const next = this.jobs.map((job) => (job.id === id ? { ...job, enabled } : job));
    this.jobs = next;
    await this.store.save(this.jobs);

    this.disarmCron(id);
    const updated = this.jobs.find((j) => j.id === id);
    if (updated && updated.enabled) {
      this.armCron(updated);
    }
    this.emitList();
  }

  public async remove(id: string): Promise<void> {
    this.disarmCron(id);
    this.jobs = this.jobs.filter((job) => job.id !== id);
    await this.store.save(this.jobs);
    this.emitList();
  }

  public async runNow(id: string): Promise<void> {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) return;
    await this.executeJob(job.id);
  }

  public stopAll(): void {
    for (const timer of this.timers.values()) {
      timer.stop();
    }
    this.timers.clear();
  }

  private armCron(job: LoopJob): void {
    this.disarmCron(job.id);
    try {
      const timer = new Cron(
        job.cron,
        { timezone: job.timezone, protect: true },
        () => {
          void this.executeJob(job.id);
        },
      );
      this.timers.set(job.id, timer);
    } catch (err) {
      logEvent('error', 'loop_cron_invalid', { jobId: job.id, cron: job.cron, error: String(err) });
    }
  }

  private disarmCron(id: string): void {
    const existing = this.timers.get(id);
    if (existing) {
      existing.stop();
      this.timers.delete(id);
    }
  }

  private async executeJob(id: string): Promise<void> {
    const current = this.jobs.find((j) => j.id === id);
    if (!current || current.lastStatus === 'running') return;

    this.updateJob(id, { lastStatus: 'running' });
    this.emitList();

    const ranAt = new Date().toISOString();
    try {
      const rawReply = await this.executePrompt(current.prompt);
      const summary = rawReply.length > 0 ? rawReply : 'Completed with no output.';
      this.updateJob(id, {
        lastRunAt: ranAt,
        lastStatus: 'ok',
        lastSummary: summary.slice(0, 600),
      });
      await this.store.save(this.jobs);
      this.emitList();
      this.onEvent({
        kind: 'loop_fired',
        jobId: current.id,
        jobName: current.name,
        summary,
        announceAudio: current.announceAudio,
        ranAt,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.updateJob(id, {
        lastRunAt: ranAt,
        lastStatus: 'error',
        lastSummary: message.slice(0, 300),
      });
      await this.store.save(this.jobs);
      this.emitList();
    }
  }

  private updateJob(id: string, patch: Partial<LoopJob>): void {
    this.jobs = this.jobs.map((job) => (job.id === id ? { ...job, ...patch } : job));
  }

  private emitList(): void {
    this.onEvent({
      kind: 'loops_updated',
      loops: [...this.jobs],
    });
  }
}
