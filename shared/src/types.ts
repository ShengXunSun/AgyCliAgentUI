import { z } from 'zod';

export const AvatarMoodSchema = z.enum([
  'neutral',
  'happy',
  'thinking',
  'surprised',
  'apologetic',
]);
export type AvatarMood = z.infer<typeof AvatarMoodSchema>;

export const MouthVowelSchema = z.enum(['aa', 'ih', 'ou', 'ee', 'oh']);
export type MouthVowel = z.infer<typeof MouthVowelSchema>;

export const TurnPhaseSchema = z.enum([
  'idle',
  'thinking',
  'awaiting_permission',
  'speaking',
]);
export type TurnPhase = z.infer<typeof TurnPhaseSchema>;

export const LayoutPresetSchema = z.enum(['stage', 'split', 'compact']);
export type LayoutPreset = z.infer<typeof LayoutPresetSchema>;

export const ModelOptionSchema = z.object({
  value: z.string(),
  name: z.string(),
});
export type ModelOption = z.infer<typeof ModelOptionSchema>;

export const AuthMethodSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().optional(),
});
export type AuthMethod = z.infer<typeof AuthMethodSchema>;

export const SessionSummarySchema = z.object({
  sessionId: z.string(),
  title: z.string(),
  updatedAt: z.string().optional(),
});
export type SessionSummary = z.infer<typeof SessionSummarySchema>;

export const PermissionOptionSchema = z.object({
  optionId: z.string(),
  name: z.string(),
  kind: z.string().optional(),
});
export type PermissionOption = z.infer<typeof PermissionOptionSchema>;

export const PermissionRequestSchema = z.object({
  requestId: z.string(),
  title: z.string(),
  description: z.string(),
  options: z.array(PermissionOptionSchema).min(1),
});
export type PermissionRequest = z.infer<typeof PermissionRequestSchema>;

export const LoopJobSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  cron: z.string().min(1),
  timezone: z.string().min(1),
  prompt: z.string().min(1),
  enabled: z.boolean(),
  announceAudio: z.boolean(),
  lastRunAt: z.string().nullable(),
  lastStatus: z.enum(['never', 'running', 'ok', 'error']),
  lastSummary: z.string(),
});
export type LoopJob = z.infer<typeof LoopJobSchema>;

export const LoopCreateInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  cron: z.string().trim().min(5).max(80),
  timezone: z.string().trim().min(1).max(60),
  prompt: z.string().trim().min(1).max(2000),
  announceAudio: z.boolean().default(true),
});
export type LoopCreateInput = z.infer<typeof LoopCreateInputSchema>;

export const ClientCommandSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('prompt'),
    text: z.string().trim().min(1),
  }),
  z.object({
    kind: z.literal('cancel'),
  }),
  z.object({
    kind: z.literal('permission_response'),
    requestId: z.string().min(1),
    optionId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('set_model'),
    model: z.string().min(1),
  }),
  z.object({
    kind: z.literal('set_thought_level'),
    thoughtLevel: z.string().min(1),
  }),
  z.object({
    kind: z.literal('session_new'),
  }),
  z.object({
    kind: z.literal('session_load'),
    sessionId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('loop_create'),
    job: LoopCreateInputSchema,
  }),
  z.object({
    kind: z.literal('loop_toggle'),
    id: z.string().min(1),
    enabled: z.boolean(),
  }),
  z.object({
    kind: z.literal('loop_run_now'),
    id: z.string().min(1),
  }),
  z.object({
    kind: z.literal('loop_delete'),
    id: z.string().min(1),
  }),
  z.object({
    kind: z.literal('authenticate'),
    methodId: z.string().min(1),
    apiKey: z.string().optional(),
  }),
  z.object({
    kind: z.literal('logout'),
  }),
  z.object({
    kind: z.literal('retry_connect'),
  }),
]);
export type ClientCommand = z.infer<typeof ClientCommandSchema>;

export const ServerEventSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('session_ready'),
    sessionId: z.string(),
    tierName: z.string(),
    currentModel: z.string(),
    models: z.array(ModelOptionSchema),
    currentThoughtLevel: z.string(),
    thoughtLevels: z.array(ModelOptionSchema),
    sessions: z.array(SessionSummarySchema),
    loops: z.array(LoopJobSchema),
    capabilities: z.object({
      gcalendar: z.boolean(),
      gdrive: z.boolean(),
      schedule: z.boolean(),
    }),
    canLogout: z.boolean(),
  }),
  z.object({
    kind: z.literal('auth_required'),
    authMethods: z.array(AuthMethodSchema),
    message: z.string(),
    authenticating: z.boolean(),
  }),
  z.object({
    kind: z.literal('setup_required'),
    reason: z.literal('agy_not_found'),
    message: z.string(),
    downloadUrl: z.string(),
  }),
  z.object({
    kind: z.literal('text_delta'),
    turnId: z.string(),
    text: z.string(),
  }),
  z.object({
    kind: z.literal('speakable_sentence'),
    turnId: z.string(),
    sentence: z.string(),
  }),
  z.object({
    kind: z.literal('thought_delta'),
    turnId: z.string(),
    text: z.string(),
  }),
  z.object({
    kind: z.literal('tool_update'),
    turnId: z.string(),
    toolName: z.string(),
    status: z.string(),
  }),
  z.object({
    kind: z.literal('mood_change'),
    mood: AvatarMoodSchema,
  }),
  z.object({
    kind: z.literal('permission_request'),
    request: PermissionRequestSchema,
  }),
  z.object({
    kind: z.literal('turn_complete'),
    turnId: z.string(),
    stopReason: z.string(),
    usedTokens: z.number().optional(),
    contextSize: z.number().optional(),
  }),
  z.object({
    kind: z.literal('loops_updated'),
    loops: z.array(LoopJobSchema),
  }),
  z.object({
    kind: z.literal('loop_fired'),
    jobId: z.string(),
    jobName: z.string(),
    summary: z.string(),
    announceAudio: z.boolean(),
    ranAt: z.string(),
  }),
  z.object({
    kind: z.literal('status'),
    state: z.enum(['connecting', 'ready', 'reconnecting', 'error']),
    message: z.string(),
  }),
  z.object({
    kind: z.literal('error'),
    message: z.string(),
  }),
]);
export type ServerEvent = z.infer<typeof ServerEventSchema>;
