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
    return this.jobs.map((job) => this.withNextRun(job));
  }

  public findMatching(cron: string, prompt: string): LoopJob | undefined {
    const normCron = cron.trim().replace(/\s+/g, ' ');
    const normPrompt = prompt.trim().toLowerCase();
    const match = this.jobs.find(
      (job) =>
        job.cron.trim().replace(/\s+/g, ' ') === normCron &&
        job.prompt.trim().toLowerCase() === normPrompt,
    );
    return match ? this.withNextRun(match) : undefined;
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
    return this.withNextRun(job);
  }

  public async toggle(idOrName: string, enabled: boolean): Promise<LoopJob | null> {
    const target = this.findByIdOrName(idOrName);
    if (!target) return null;

    const next = this.jobs.map((job) => (job.id === target.id ? { ...job, enabled } : job));
    this.jobs = next;
    await this.store.save(this.jobs);

    this.disarmCron(target.id);
    const updated = this.jobs.find((j) => j.id === target.id);
    if (updated && updated.enabled) {
      this.armCron(updated);
    }
    this.emitList();
    return updated ? this.withNextRun(updated) : null;
  }

  public async remove(idOrName: string): Promise<LoopJob | null> {
    const target = this.findByIdOrName(idOrName);
    if (!target) return null;

    this.disarmCron(target.id);
    this.jobs = this.jobs.filter((job) => job.id !== target.id);
    await this.store.save(this.jobs);
    this.emitList();
    return target;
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

  private findByIdOrName(idOrName: string): LoopJob | undefined {
    const trimmed = idOrName.trim();
    const byId = this.jobs.find((job) => job.id === trimmed);
    if (byId) return byId;
    const lower = trimmed.toLowerCase();
    return this.jobs.find((job) => job.name.trim().toLowerCase() === lower);
  }

  private withNextRun(job: LoopJob): LoopJob {
    if (!job.enabled) {
      return { ...job, nextRunAt: null };
    }
    const activeTimer = this.timers.get(job.id);
    if (activeTimer) {
      const next = activeTimer.nextRun();
      return { ...job, nextRunAt: next ? next.toISOString() : null };
    }
    try {
      const probe = new Cron(job.cron, { timezone: job.timezone, paused: true });
      const next = probe.nextRun();
      probe.stop();
      return { ...job, nextRunAt: next ? next.toISOString() : null };
    } catch {
      return { ...job, nextRunAt: null };
    }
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
      loops: [...this.getAll()],
    });
  }
}
