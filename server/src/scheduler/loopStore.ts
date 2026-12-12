import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { LoopJobSchema, type LoopJob } from '@astra/shared';
import { logEvent } from '../logger.js';

const LoopJobArraySchema = z.array(LoopJobSchema);

export class LoopStore {
  private readonly filePath: string;

  public constructor(dataDir: string) {
    this.filePath = join(dataDir, 'loops.json');
  }

  public async load(): Promise<LoopJob[]> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = LoopJobArraySchema.safeParse(JSON.parse(raw));
      if (!parsed.success) {
        logEvent('warn', 'loop_store_invalid_json', { issues: parsed.error.issues.length });
        return [];
      }
      return parsed.data;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOENT') return [];
      logEvent('warn', 'loop_store_read_failed', { error: String(err) });
      return [];
    }
  }

  public async save(jobs: readonly LoopJob[]): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tmpPath = `${this.filePath}.tmp`;
    await writeFile(tmpPath, JSON.stringify(jobs, null, 2), 'utf8');
    await rename(tmpPath, this.filePath);
  }
}
