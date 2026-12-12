import { execFile } from 'node:child_process';
import { z } from 'zod';
import type { CliPluginSummary } from '@astra/shared';
import { logEvent } from '../logger.js';

const RawPluginSchema = z.object({
  name: z.string(),
  enabled: z.boolean().optional().default(true),
  version: z.string().optional().default(''),
  source: z.string().optional(),
  skills: z.array(z.string()).optional().default([]),
  mcpServers: z.array(z.string()).optional().default([]),
});

const RawPluginListSchema = z.array(RawPluginSchema);
const SAFE_PLUGIN_ARG = /^[a-zA-Z0-9._@/:+-]+$/;

export function parseAgyPluginListJson(rawStdout: string): CliPluginSummary[] {
  const start = rawStdout.indexOf('[');
  if (start === -1) return [];
  const parsedJson: unknown = JSON.parse(rawStdout.slice(start));
  const parsed = RawPluginListSchema.safeParse(parsedJson);
  if (!parsed.success) return [];
  return parsed.data.map((p) => ({
    name: p.name,
    enabled: p.enabled,
    version: p.version,
    source: p.source,
    skillCount: p.skills.length,
    mcpCount: p.mcpServers.length,
  }));
}

export function listAgyPlugins(binary: string, cwd: string): Promise<CliPluginSummary[]> {
  return new Promise((resolveList) => {
    execFile(
      binary,
      ['plugin', 'list', '--json'],
      { cwd, windowsHide: true, timeout: 15_000, maxBuffer: 2 * 1024 * 1024 },
      (err, stdout) => {
        if (err && !stdout) {
          logEvent('warn', 'agy_plugin_list_failed', { error: err.message });
          resolveList([]);
          return;
        }
        try {
          resolveList(parseAgyPluginListJson(stdout));
        } catch (parseErr) {
          logEvent('warn', 'agy_plugin_list_parse_failed', { error: String(parseErr) });
          resolveList([]);
        }
      },
    );
  });
}

export function setAgyPluginEnabled(
  binary: string,
  name: string,
  enabled: boolean,
  cwd: string,
): Promise<void> {
  if (!SAFE_PLUGIN_ARG.test(name)) {
    return Promise.reject(new Error('Invalid plugin name.'));
  }
  return new Promise((resolveOp, rejectOp) => {
    execFile(
      binary,
      ['plugin', enabled ? 'enable' : 'disable', name],
      { cwd, windowsHide: true, timeout: 20_000 },
      (err, _stdout, stderr) => {
        if (err) {
          rejectOp(new Error(stderr.trim() || err.message));
          return;
        }
        resolveOp();
      },
    );
  });
}

export function installAgyPlugin(binary: string, target: string, cwd: string): Promise<void> {
  const trimmed = target.trim();
  if (!SAFE_PLUGIN_ARG.test(trimmed)) {
    return Promise.reject(new Error('Invalid plugin name or target.'));
  }
  return new Promise((resolveOp, rejectOp) => {
    execFile(
      binary,
      ['plugin', 'install', trimmed],
      { cwd, windowsHide: true, timeout: 60_000 },
      (err, _stdout, stderr) => {
        if (err) {
          rejectOp(new Error(stderr.trim() || err.message));
          return;
        }
        resolveOp();
      },
    );
  });
}
