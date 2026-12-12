import { execFile } from 'node:child_process';
import { z } from 'zod';
import type { PlanQuota } from '@astra/shared';
import { logEvent } from '../logger.js';

const RawBucketSchema = z.object({
  id: z.string(),
  name: z.string(),
  window: z.string().optional().default(''),
  remaining_fraction: z.number(),
  reset_time: z.string().optional().default(''),
  description: z.string().optional(),
});

const RawGroupSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  buckets: z.array(RawBucketSchema),
});

const RawUsageCliResponseSchema = z.object({
  status: z.string().optional(),
  command: z
    .object({
      name: z.string().optional(),
      data: z
        .object({
          description: z.string().optional(),
          groups: z.array(RawGroupSchema),
        })
        .optional(),
    })
    .optional(),
});

export function parseAgyUsageJson(rawStdout: string, fetchedAt = new Date().toISOString()): PlanQuota {
  const trimmed = rawStdout.trim();
  const jsonStart = trimmed.indexOf('{');
  if (jsonStart === -1) {
    return {
      available: false,
      fetchedAt,
      note: 'Quota telemetry is unavailable for this sign-in method.',
      groups: [],
    };
  }

  const parsedJson: unknown = JSON.parse(trimmed.slice(jsonStart));
  const parsed = RawUsageCliResponseSchema.safeParse(parsedJson);
  if (!parsed.success || !parsed.data.command?.data) {
    return {
      available: false,
      fetchedAt,
      note: 'Quota data not returned (API key sessions track billing in Google AI Studio).',
      groups: [],
    };
  }

  return {
    available: true,
    fetchedAt,
    note: parsed.data.command.data.description,
    groups: parsed.data.command.data.groups.map((g) => ({
      name: g.name,
      description: g.description,
      buckets: g.buckets.map((b) => ({
        id: b.id,
        name: b.name,
        window: b.window,
        remainingFraction: Math.max(0, Math.min(1, b.remaining_fraction)),
        resetTime: b.reset_time,
        description: b.description,
      })),
    })),
  };
}

export function fetchAgyPlanQuota(binary: string, cwd: string): Promise<PlanQuota> {
  return new Promise((resolveQuota) => {
    execFile(
      binary,
      ['-p', '/usage', '--output-format', 'json'],
      { cwd, windowsHide: true, timeout: 20_000, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err && !stdout) {
          logEvent('warn', 'quota_fetch_failed', { error: err.message });
          resolveQuota({
            available: false,
            fetchedAt: new Date().toISOString(),
            note: 'Could not refresh plan quota from agy CLI.',
            groups: [],
          });
          return;
        }
        try {
          resolveQuota(parseAgyUsageJson(stdout));
        } catch (parseErr) {
          logEvent('warn', 'quota_parse_failed', { error: String(parseErr) });
          resolveQuota({
            available: false,
            fetchedAt: new Date().toISOString(),
            note: 'Could not parse plan quota output.',
            groups: [],
          });
        }
      },
    );
  });
}

export function deleteAgyConversation(binary: string, sessionId: string, cwd: string): Promise<boolean> {
  return new Promise((resolveDel) => {
    execFile(
      binary,
      ['conversations', 'clean', sessionId, '--yes'],
      { cwd, windowsHide: true, timeout: 15_000 },
      (err) => {
        if (err) {
          logEvent('warn', 'conversation_delete_failed', { sessionId, error: err.message });
          resolveDel(false);
          return;
        }
        resolveDel(true);
      },
    );
  });
}
