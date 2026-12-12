import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

const TitleMapSchema = z.record(z.string(), z.string());

export class SessionTitleStore {
  private readonly filePath: string;
  private titles: Record<string, string> = {};

  public constructor(dataDir: string) {
    this.filePath = join(dataDir, 'session-titles.json');
  }

  public async load(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsed = TitleMapSchema.safeParse(JSON.parse(raw));
      if (parsed.success) {
        this.titles = parsed.data;
      }
    } catch {
      this.titles = {};
    }
  }

  public get(sessionId: string): string | undefined {
    return this.titles[sessionId];
  }

  public async set(sessionId: string, title: string): Promise<void> {
    this.titles[sessionId] = title;
    await this.save();
  }

  public async remove(sessionId: string): Promise<void> {
    delete this.titles[sessionId];
    await this.save();
  }

  private async save(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    await writeFile(tmp, JSON.stringify(this.titles, null, 2), 'utf8');
    await rename(tmp, this.filePath);
  }
}
