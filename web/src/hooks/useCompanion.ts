import { useCallback, useEffect, useRef, useState } from 'react';
import {
  INITIAL_TURN_STATE,
  ServerEventSchema,
  reduceTurnState,
  type AvatarMood,
  type CliPluginSummary,
  type ClientCommand,
  type ContextUsage,
  type LayoutPreset,
  type LoopCreateInput,
  type LoopJob,
  type ModelOption,
  type MouthVowel,
  type PlanQuota,
  type SessionSummary,
  type TurnState,
  type WorkspaceServiceId,
  type WorkspaceStatus,
} from '@astra/shared';
import { BibiboboVoiceOutput } from '../audio/BibiboboVoiceOutput.js';
import type { VoiceSettings } from '../audio/VoiceOutput.js';
import type { AvatarTransformConfig } from '../avatar/AvatarAdapter.js';
import { pickNextPetQuip } from '../avatar/petQuips.js';
import type { AuthPromptState, SetupPromptState } from '../components/AuthGate.js';

export interface ChatMessage {
  readonly id: string;
  readonly role: 'user' | 'assistant' | 'loop';
  readonly text: string;
  readonly timestamp: string;
  readonly label?: string;
}

export interface WallpaperSettings {
  readonly imageUrl: string | null;
  readonly blurPx: number;
  readonly dimOpacity: number;
  readonly fit: 'cover' | 'contain';
}

export interface CompanionSettings {
  readonly layout: LayoutPreset;
  readonly showSubtitles: boolean;
  readonly glassOpacity: number;
  readonly wallpaper: WallpaperSettings;
  readonly avatarUrl: string;
  readonly avatarTransform: AvatarTransformConfig;
  readonly voice: VoiceSettings;
}

export interface LoopToast {
  readonly id: string;
  readonly jobName: string;
  readonly summary: string;
  readonly ranAt: string;
}

const STORAGE_KEY = 'astra-companion-settings-v1';

export const DEFAULT_SETTINGS: CompanionSettings = {
  layout: 'stage',
  showSubtitles: true,
  glassOpacity: 0.68,
  wallpaper: {
    imageUrl: null,
    blurPx: 4,
    dimOpacity: 0.28,
    fit: 'cover',
  },
  avatarUrl: '/assets/avatar-default.png',
  avatarTransform: {
    scale: 1,
    offsetX: 0,
    offsetY: 16,
    bounceIntensity: 1,
    auraIntensity: 0.85,
  },
  voice: {
    preset: 'astra',
    pitchShift: 0,
    step: 0.125,
    volume: 0.85,
    muted: false,
    splitEnglishSyllables: true,
  },
};

function loadStoredSettings(): CompanionSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<CompanionSettings>;
    return {
      ...DEFAULT_SETTINGS,
      ...parsed,
      wallpaper: { ...DEFAULT_SETTINGS.wallpaper, ...(parsed.wallpaper ?? {}) },
      avatarTransform: {
        ...DEFAULT_SETTINGS.avatarTransform,
        ...(parsed.avatarTransform ?? {}),
      },
      voice: { ...DEFAULT_SETTINGS.voice, ...(parsed.voice ?? {}) },
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

const EMPTY_CONTEXT_USAGE: ContextUsage = {
  used: 0,
  size: 1_048_576,
  inputTokens: 0,
  outputTokens: 0,
  cachedReadTokens: 0,
  cachedWriteTokens: 0,
  thoughtTokens: 0,
  totalTokens: 0,
  cacheHitRate: 0,
  outputTokensPerSec: 0,
  turnCount: 0,
  sessionTotalTokens: 0,
};

const EMPTY_WORKSPACE_STATUS: WorkspaceStatus = {
  hasOAuthClient: false,
  clientIdPreview: '',
  accountEmail: null,
  oauthInProgress: false,
  authUrl: null,
  lastError: null,
  services: [
    {
      id: 'gmail',
      name: 'Gmail',
      description: 'Search and read emails, manage labels and drafts, and send replies with approval.',
      connected: false,
      email: null,
    },
    {
      id: 'gcalendar',
      name: 'Google Calendar',
      description: 'View schedules, check availability, and create, edit, or delete calendar events.',
      connected: false,
      email: null,
    },
    {
      id: 'gdrive',
      name: 'Google Drive',
      description: 'Search folders, upload local files, update files in place, export, rename, and move.',
      connected: false,
      email: null,
    },
    {
      id: 'gdocs',
      name: 'Google Docs',
      description: 'Create native Google Docs, read text, append paragraphs, and find-and-replace cleanly.',
      connected: false,
      email: null,
    },
    {
      id: 'gsheets',
      name: 'Google Sheets',
      description: 'Create spreadsheets, read cell ranges, update values, and append rows.',
      connected: false,
      email: null,
    },
  ],
};

export interface CompanionController {
  readonly connected: boolean;
  readonly statusMessage: string;
  readonly tierName: string;
  readonly sessionId: string;
  readonly currentModel: string;
  readonly models: readonly ModelOption[];
  readonly currentThoughtLevel: string;
  readonly thoughtLevels: readonly ModelOption[];
  readonly sessions: readonly SessionSummary[];
  readonly capabilities: {
    readonly gcalendar: boolean;
    readonly gdrive: boolean;
    readonly schedule: boolean;
  };
  readonly canLogout: boolean;
  readonly contextUsage: ContextUsage;
  readonly quota: PlanQuota | null;
  readonly refreshingQuota: boolean;
  readonly authPrompt: AuthPromptState | null;
  readonly setupPrompt: SetupPromptState | null;
  readonly turnState: TurnState;
  readonly messages: readonly ChatMessage[];
  readonly subtitle: string;
  readonly loops: readonly LoopJob[];
  readonly loopToasts: readonly LoopToast[];
  readonly workspace: WorkspaceStatus;
  readonly cliPlugins: readonly CliPluginSummary[];
  readonly pluginsBusy: string | null;
  readonly settings: CompanionSettings;
  readonly errorBanner: string | null;
  updateSettings(patch: Partial<CompanionSettings>): void;
  resetSettings(): void;
  sendPrompt(text: string): void;
  bargeInStop(): void;
  answerPermission(requestId: string, optionId: string): void;
  setModel(model: string): void;
  setThoughtLevel(level: string): void;
  startNewSession(): void;
  loadSession(sessionId: string): void;
  renameSession(sessionId: string, title: string): void;
  deleteSession(sessionId: string): void;
  refreshQuota(): void;
  createLoop(input: LoopCreateInput): void;
  toggleLoop(id: string, enabled: boolean): void;
  runLoopNow(id: string): void;
  deleteLoop(id: string): void;
  dismissToast(id: string): void;
  previewMood(mood: AvatarMood): void;
  pokePet(): void;
  testVoice(sampleText: string): void;
  subscribeMouth(cb: (amount: number, vowel?: MouthVowel) => void): () => void;
  uploadWallpaper(file: File): Promise<void>;
  uploadAvatar(file: File): Promise<void>;
  authenticate(methodId: string, apiKey?: string): void;
  logout(): void;
  retryConnect(): void;
  saveWorkspaceOAuthClient(clientId: string, clientSecret: string): void;
  importWorkspaceOAuthJson(rawJson: string): void;
  clearWorkspaceOAuthClient(): void;
  connectWorkspaceServices(services: readonly WorkspaceServiceId[]): void;
  disconnectWorkspace(service?: WorkspaceServiceId): void;
  testWorkspaceService(service: WorkspaceServiceId): void;
  refreshCliPlugins(): void;
  toggleCliPlugin(name: string, enabled: boolean): void;
  installCliPlugin(target: string): void;
}

export function useCompanion(): CompanionController {
  const [settings, setSettings] = useState<CompanionSettings>(() => loadStoredSettings());
  const [connected, setConnected] = useState(false);
  const [statusMessage, setStatusMessage] = useState('Connecting to agy acp...');
  const [tierName, setTierName] = useState('Antigravity');
  const [sessionId, setSessionId] = useState('');
  const [currentModel, setCurrentModel] = useState('gemini-4-hydrogen');
  const [models, setModels] = useState<ModelOption[]>([]);
  const [currentThoughtLevel, setCurrentThoughtLevel] = useState('low');
  const [thoughtLevels, setThoughtLevels] = useState<ModelOption[]>([]);
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [capabilities, setCapabilities] = useState({
    gcalendar: false,
    gdrive: false,
    schedule: false,
  });
  const [canLogout, setCanLogout] = useState(false);
  const [contextUsage, setContextUsage] = useState<ContextUsage>(EMPTY_CONTEXT_USAGE);
  const [quota, setQuota] = useState<PlanQuota | null>(null);
  const [refreshingQuota, setRefreshingQuota] = useState(false);
  const [authPrompt, setAuthPrompt] = useState<AuthPromptState | null>(null);
  const [setupPrompt, setSetupPrompt] = useState<SetupPromptState | null>(null);
  const [turnState, setTurnState] = useState<TurnState>(INITIAL_TURN_STATE);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [subtitle, setSubtitle] = useState('');
  const [loops, setLoops] = useState<LoopJob[]>([]);
  const [loopToasts, setLoopToasts] = useState<LoopToast[]>([]);
  const [workspace, setWorkspace] = useState<WorkspaceStatus>(EMPTY_WORKSPACE_STATUS);
  const [cliPlugins, setCliPlugins] = useState<CliPluginSummary[]>([]);
  const [pluginsBusy, setPluginsBusy] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const voiceRef = useRef<BibiboboVoiceOutput | null>(null);
  const turnStateRef = useRef<TurnState>(INITIAL_TURN_STATE);
  const deferredToastsRef = useRef<Array<LoopToast & { announceAudio: boolean }>>([]);
  const lastQuipIdxRef = useRef(-1);

  turnStateRef.current = turnState;

  if (!voiceRef.current) {
    voiceRef.current = new BibiboboVoiceOutput(settings.voice);
  }

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Ignore storage quota errors
    }
    voiceRef.current?.updateSettings(settings.voice);
  }, [settings]);

  const flushDeferredToasts = useCallback(() => {
    const queued = deferredToastsRef.current;
    if (queued.length === 0) return;
    deferredToastsRef.current = [];
    for (const item of queued) {
      setLoopToasts((prev) => [item, ...prev].slice(0, 4));
      setMessages((prev) => [
        ...prev,
        {
          id: item.id,
          role: 'loop',
          label: item.jobName,
          text: item.summary,
          timestamp: item.ranAt,
        },
      ]);
      if (item.announceAudio) {
        setSubtitle(`${item.jobName}: ${item.summary.slice(0, 140)}`);
        voiceRef.current?.enqueue(`${item.jobName}! ${item.summary.slice(0, 120)}`);
      }
    }
  }, []);

  useEffect(() => {
    const voice = voiceRef.current;
    if (!voice) return;
    const unsubStart = voice.onStart(() => {
      setTurnState((prev) => reduceTurnState(prev, { kind: 'speech_started' }));
    });
    const unsubIdle = voice.onIdle(() => {
      setTurnState((prev) => {
        const next = reduceTurnState(prev, { kind: 'speech_drained' });
        if (next.phase === 'idle') {
          setTimeout(() => flushDeferredToasts(), 80);
        }
        return next;
      });
    });
    return () => {
      unsubStart();
      unsubIdle();
    };
  }, [flushDeferredToasts]);

  useEffect(() => {
    return () => {
      voiceRef.current?.dispose();
    };
  }, []);

  const sendCommand = useCallback((cmd: ClientCommand) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      setErrorBanner('Not connected to local bridge.');
      return;
    }
    ws.send(JSON.stringify(cmd));
  }, []);

  useEffect(() => {
    let closed = false;
    let reconnectTimer: number | null = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${proto}//${window.location.host}/ws`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        setConnected(true);
        setErrorBanner(null);
      };

      ws.onclose = () => {
        setConnected(false);
        setStatusMessage('Reconnecting to local bridge...');
        if (!closed) {
          reconnectTimer = window.setTimeout(connect, 1800);
        }
      };

      ws.onmessage = (ev) => {
        let json: unknown;
        try {
          json = JSON.parse(String(ev.data));
        } catch {
          return;
        }
        const parsed = ServerEventSchema.safeParse(json);
        if (!parsed.success) return;
        const event = parsed.data;

        switch (event.kind) {
          case 'session_ready':
            setSessionId(event.sessionId);
            setTierName(event.tierName);
            setCurrentModel(event.currentModel);
            setModels(event.models);
            setCurrentThoughtLevel(event.currentThoughtLevel);
            setThoughtLevels(event.thoughtLevels);
            setSessions(event.sessions);
            setLoops(event.loops);
            setCapabilities(event.capabilities);
            setCanLogout(event.canLogout);
            setContextUsage(event.contextUsage);
            if (event.quota) setQuota(event.quota);
            if (event.workspace) setWorkspace(event.workspace);
            if (event.cliPlugins) setCliPlugins(event.cliPlugins);
            setAuthPrompt(null);
            setSetupPrompt(null);
            setStatusMessage('Ready');
            break;

          case 'session_history':
            setSessionId(event.sessionId);
            setMessages(
              event.messages.map((m) => ({
                id: m.id,
                role: m.role,
                text: m.text,
                timestamp: new Date().toISOString(),
              })),
            );
            setContextUsage(event.contextUsage);
            setSubtitle('');
            setTurnState(INITIAL_TURN_STATE);
            break;

          case 'sessions_updated':
            if (event.sessionId) setSessionId(event.sessionId);
            setSessions(event.sessions);
            break;

          case 'usage_updated':
            setContextUsage(event.contextUsage);
            break;

          case 'quota_updated':
            setQuota(event.quota);
            setRefreshingQuota(false);
            break;

          case 'auth_required':
            setAuthPrompt({
              authMethods: event.authMethods,
              message: event.message,
              authenticating: event.authenticating,
            });
            setSetupPrompt(null);
            setStatusMessage('Sign in required');
            break;

          case 'setup_required':
            setSetupPrompt({
              message: event.message,
              downloadUrl: event.downloadUrl,
            });
            setAuthPrompt(null);
            setStatusMessage('Antigravity CLI not found');
            break;

          case 'status':
            setStatusMessage(event.message);
            break;

          case 'text_delta':
            setMessages((prev) => {
              const idx = prev.findIndex((m) => m.id === event.turnId);
              if (idx === -1) {
                return [
                  ...prev,
                  {
                    id: event.turnId,
                    role: 'assistant',
                    text: event.text,
                    timestamp: new Date().toISOString(),
                  },
                ];
              }
              const next = [...prev];
              const existing = next[idx];
              if (existing) {
                next[idx] = { ...existing, text: existing.text + event.text };
              }
              return next;
            });
            break;

          case 'speakable_sentence':
            setSubtitle(event.sentence);
            voiceRef.current?.enqueue(event.sentence);
            break;

          case 'thought_delta':
            break;

          case 'tool_update':
            setTurnState((prev) =>
              reduceTurnState(prev, { kind: 'tool_started', toolName: event.toolName }),
            );
            break;

          case 'mood_change':
            setTurnState((prev) =>
              reduceTurnState(prev, { kind: 'mood_updated', mood: event.mood }),
            );
            break;

          case 'permission_request':
            setTurnState((prev) =>
              reduceTurnState(prev, { kind: 'permission_requested', request: event.request }),
            );
            break;

          case 'turn_complete': {
            const busy = voiceRef.current?.isBusy() ?? false;
            setTurnState((prev) =>
              reduceTurnState(prev, { kind: 'turn_finished', hasPendingAudio: busy }),
            );
            if (!busy) {
              setTimeout(() => flushDeferredToasts(), 80);
            }
            break;
          }

          case 'loops_updated':
            setLoops(event.loops);
            break;

          case 'workspace_updated':
            setWorkspace(event.workspace);
            break;

          case 'workspace_oauth_open':
            window.open(event.url, '_blank', 'noopener,noreferrer');
            break;

          case 'plugins_updated':
            setCliPlugins(event.plugins);
            setPluginsBusy(event.busyMessage ?? null);
            break;

          case 'loop_fired': {
            const toast: LoopToast & { announceAudio: boolean } = {
              id: `${event.jobId}-${event.ranAt}`,
              jobName: event.jobName,
              summary: event.summary,
              ranAt: event.ranAt,
              announceAudio: event.announceAudio,
            };
            if (turnStateRef.current.phase !== 'idle') {
              deferredToastsRef.current.push(toast);
            } else {
              deferredToastsRef.current.push(toast);
              flushDeferredToasts();
            }
            break;
          }

          case 'error':
            setErrorBanner(event.message);
            break;

          default: {
            const _exhaustive: never = event;
            return _exhaustive;
          }
        }
      };
    };

    connect();
    return () => {
      closed = true;
      if (reconnectTimer !== null) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [flushDeferredToasts]);

  const updateSettings = useCallback((patch: Partial<CompanionSettings>) => {
    setSettings((prev) => ({
      ...prev,
      ...patch,
      wallpaper: patch.wallpaper ? { ...prev.wallpaper, ...patch.wallpaper } : prev.wallpaper,
      avatarTransform: patch.avatarTransform
        ? { ...prev.avatarTransform, ...patch.avatarTransform }
        : prev.avatarTransform,
      voice: patch.voice ? { ...prev.voice, ...patch.voice } : prev.voice,
    }));
  }, []);

  const resetSettings = useCallback(() => {
    setSettings(DEFAULT_SETTINGS);
  }, []);

  const bargeInStop = useCallback(() => {
    voiceRef.current?.interrupt();
    setTurnState((prev) => reduceTurnState(prev, { kind: 'barge_in_stop' }));
    sendCommand({ kind: 'cancel' });
  }, [sendCommand]);

  const sendPrompt = useCallback(
    (rawText: string) => {
      const text = rawText.trim();
      if (text.length === 0) return;

      if (turnStateRef.current.phase !== 'idle') {
        voiceRef.current?.interrupt();
        sendCommand({ kind: 'cancel' });
      }

      const clientTurnId = `user-${Date.now()}`;
      setMessages((prev) => [
        ...prev,
        { id: clientTurnId, role: 'user', text, timestamp: new Date().toISOString() },
      ]);
      setErrorBanner(null);
      setSubtitle('');
      setTurnState((prev) => reduceTurnState(prev, { kind: 'prompt_sent', turnId: clientTurnId }));
      sendCommand({ kind: 'prompt', text });
    },
    [sendCommand],
  );

  const answerPermission = useCallback(
    (requestId: string, optionId: string) => {
      setTurnState((prev) => reduceTurnState(prev, { kind: 'permission_decided' }));
      sendCommand({ kind: 'permission_response', requestId, optionId });
    },
    [sendCommand],
  );

  const setModel = useCallback(
    (model: string) => {
      setCurrentModel(model);
      sendCommand({ kind: 'set_model', model });
    },
    [sendCommand],
  );

  const setThoughtLevel = useCallback(
    (thoughtLevel: string) => {
      setCurrentThoughtLevel(thoughtLevel);
      sendCommand({ kind: 'set_thought_level', thoughtLevel });
    },
    [sendCommand],
  );

  const startNewSession = useCallback(() => {
    voiceRef.current?.interrupt();
    setMessages([]);
    setSubtitle('');
    setTurnState(INITIAL_TURN_STATE);
    sendCommand({ kind: 'session_new' });
  }, [sendCommand]);

  const loadSession = useCallback(
    (sid: string) => {
      voiceRef.current?.interrupt();
      setSubtitle('');
      setTurnState(INITIAL_TURN_STATE);
      sendCommand({ kind: 'session_load', sessionId: sid });
    },
    [sendCommand],
  );

  const renameSession = useCallback(
    (sid: string, title: string) => {
      sendCommand({ kind: 'session_rename', sessionId: sid, title });
    },
    [sendCommand],
  );

  const deleteSession = useCallback(
    (sid: string) => {
      sendCommand({ kind: 'session_delete', sessionId: sid });
    },
    [sendCommand],
  );

  const refreshQuota = useCallback(() => {
    setRefreshingQuota(true);
    sendCommand({ kind: 'refresh_quota' });
  }, [sendCommand]);

  const createLoop = useCallback(
    (job: LoopCreateInput) => sendCommand({ kind: 'loop_create', job }),
    [sendCommand],
  );

  const toggleLoop = useCallback(
    (id: string, enabled: boolean) => sendCommand({ kind: 'loop_toggle', id, enabled }),
    [sendCommand],
  );

  const runLoopNow = useCallback(
    (id: string) => sendCommand({ kind: 'loop_run_now', id }),
    [sendCommand],
  );

  const deleteLoop = useCallback(
    (id: string) => sendCommand({ kind: 'loop_delete', id }),
    [sendCommand],
  );

  const dismissToast = useCallback((id: string) => {
    setLoopToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const previewMood = useCallback((mood: AvatarMood) => {
    setTurnState((prev) => reduceTurnState(prev, { kind: 'mood_updated', mood }));
  }, []);

  const pokePet = useCallback(() => {
    const current = turnStateRef.current;
    if (current.activeTurnId !== null || current.phase === 'awaiting_permission') {
      return;
    }
    const next = pickNextPetQuip(lastQuipIdxRef.current);
    lastQuipIdxRef.current = next.index;
    voiceRef.current?.interrupt();
    setTurnState((prev) => reduceTurnState(prev, { kind: 'mood_updated', mood: 'happy' }));
    setSubtitle(next.text);
    voiceRef.current?.enqueue(next.text);
  }, []);

  const testVoice = useCallback((sampleText: string) => {
    voiceRef.current?.interrupt();
    setSubtitle(sampleText);
    voiceRef.current?.enqueue(sampleText);
  }, []);

  const subscribeMouth = useCallback((cb: (amount: number, vowel?: MouthVowel) => void) => {
    return voiceRef.current ? voiceRef.current.onMouthFrame(cb) : () => undefined;
  }, []);

  const uploadWallpaper = useCallback(
    async (file: File) => {
      const res = await fetch('/api/upload/wallpaper', {
        method: 'POST',
        headers: { 'Content-Type': file.type || 'image/png' },
        body: file,
      });
      if (!res.ok) {
        setErrorBanner('Wallpaper upload failed.');
        return;
      }
      const data = (await res.json()) as { url: string };
      updateSettings({ wallpaper: { ...settings.wallpaper, imageUrl: data.url } });
    },
    [settings.wallpaper, updateSettings],
  );

  const uploadAvatar = useCallback(
    async (file: File) => {
      const res = await fetch('/api/upload/avatar', {
        method: 'POST',
        headers: { 'Content-Type': file.type || 'image/png' },
        body: file,
      });
      if (!res.ok) {
        setErrorBanner('Avatar upload failed.');
        return;
      }
      const data = (await res.json()) as { url: string };
      updateSettings({ avatarUrl: data.url });
    },
    [updateSettings],
  );

  const authenticate = useCallback(
    (methodId: string, apiKey?: string) => {
      sendCommand({ kind: 'authenticate', methodId, apiKey });
    },
    [sendCommand],
  );

  const logout = useCallback(() => {
    voiceRef.current?.interrupt();
    setMessages([]);
    setSubtitle('');
    setTurnState(INITIAL_TURN_STATE);
    sendCommand({ kind: 'logout' });
  }, [sendCommand]);

  const retryConnect = useCallback(() => {
    sendCommand({ kind: 'retry_connect' });
  }, [sendCommand]);

  const saveWorkspaceOAuthClient = useCallback(
    (clientId: string, clientSecret: string) => {
      sendCommand({ kind: 'workspace_save_oauth_client', clientId, clientSecret });
    },
    [sendCommand],
  );

  const importWorkspaceOAuthJson = useCallback(
    (rawJson: string) => {
      sendCommand({ kind: 'workspace_import_oauth_json', rawJson });
    },
    [sendCommand],
  );

  const clearWorkspaceOAuthClient = useCallback(() => {
    sendCommand({ kind: 'workspace_clear_oauth_client' });
  }, [sendCommand]);

  const connectWorkspaceServices = useCallback(
    (services: readonly WorkspaceServiceId[]) => {
      sendCommand({ kind: 'workspace_connect', services: [...services] });
    },
    [sendCommand],
  );

  const disconnectWorkspace = useCallback(
    (service?: WorkspaceServiceId) => {
      sendCommand({ kind: 'workspace_disconnect', service });
    },
    [sendCommand],
  );

  const testWorkspaceService = useCallback(
    (service: WorkspaceServiceId) => {
      sendCommand({ kind: 'workspace_test', service });
    },
    [sendCommand],
  );

  const refreshCliPlugins = useCallback(() => {
    sendCommand({ kind: 'plugins_refresh' });
  }, [sendCommand]);

  const toggleCliPlugin = useCallback(
    (name: string, enabled: boolean) => {
      sendCommand({ kind: 'plugin_toggle', name, enabled });
    },
    [sendCommand],
  );

  const installCliPlugin = useCallback(
    (target: string) => {
      sendCommand({ kind: 'plugin_install', target });
    },
    [sendCommand],
  );

  return {
    connected,
    statusMessage,
    tierName,
    sessionId,
    currentModel,
    models,
    currentThoughtLevel,
    thoughtLevels,
    sessions,
    capabilities,
    canLogout,
    contextUsage,
    quota,
    refreshingQuota,
    authPrompt,
    setupPrompt,
    turnState,
    messages,
    subtitle,
    loops,
    loopToasts,
    workspace,
    cliPlugins,
    pluginsBusy,
    settings,
    errorBanner,
    updateSettings,
    resetSettings,
    sendPrompt,
    bargeInStop,
    answerPermission,
    setModel,
    setThoughtLevel,
    startNewSession,
    loadSession,
    renameSession,
    deleteSession,
    refreshQuota,
    createLoop,
    toggleLoop,
    runLoopNow,
    deleteLoop,
    dismissToast,
    previewMood,
    pokePet,
    testVoice,
    subscribeMouth,
    uploadWallpaper,
    uploadAvatar,
    authenticate,
    logout,
    retryConnect,
    saveWorkspaceOAuthClient,
    importWorkspaceOAuthJson,
    clearWorkspaceOAuthClient,
    connectWorkspaceServices,
    disconnectWorkspace,
    testWorkspaceService,
    refreshCliPlugins,
    toggleCliPlugin,
    installCliPlugin,
  };
}
