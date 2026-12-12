import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { WorkspaceServiceId, WorkspaceServiceState, WorkspaceStatus } from '@astra/shared';
import { logEvent } from '../logger.js';
import { createPlainSecretBox, type SecretBox } from './secretBox.js';

export const WORKSPACE_SERVICE_META: ReadonlyArray<{
  readonly id: WorkspaceServiceId;
  readonly name: string;
  readonly description: string;
  readonly scopes: readonly string[];
  readonly requiredScopes: readonly string[];
}> = [
  {
    id: 'gmail',
    name: 'Gmail',
    description: 'Search and read emails, manage labels and drafts, and send replies with approval.',
    scopes: [
      'https://www.googleapis.com/auth/gmail.modify',
      'https://www.googleapis.com/auth/gmail.compose',
      'https://www.googleapis.com/auth/gmail.send',
    ],
    requiredScopes: ['https://www.googleapis.com/auth/gmail.modify'],
  },
  {
    id: 'gcalendar',
    name: 'Google Calendar',
    description: 'View schedules, check availability, and create, edit, or delete calendar events.',
    scopes: ['https://www.googleapis.com/auth/calendar'],
    requiredScopes: ['https://www.googleapis.com/auth/calendar'],
  },
  {
    id: 'gdrive',
    name: 'Google Drive',
    description: 'Search folders, upload local files, update files in place, export, rename, and move.',
    scopes: ['https://www.googleapis.com/auth/drive'],
    requiredScopes: ['https://www.googleapis.com/auth/drive'],
  },
  {
    id: 'gdocs',
    name: 'Google Docs',
    description: 'Create native Google Docs, read text, append paragraphs, and find-and-replace cleanly.',
    scopes: [
      'https://www.googleapis.com/auth/documents',
      'https://www.googleapis.com/auth/drive',
    ],
    requiredScopes: ['https://www.googleapis.com/auth/documents'],
  },
  {
    id: 'gsheets',
    name: 'Google Sheets',
    description: 'Create spreadsheets, read cell ranges, update values, and append rows.',
    scopes: [
      'https://www.googleapis.com/auth/spreadsheets',
      'https://www.googleapis.com/auth/drive',
    ],
    requiredScopes: ['https://www.googleapis.com/auth/spreadsheets'],
  },
];

const EMAIL_SCOPE = 'https://www.googleapis.com/auth/userinfo.email';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

const StoredCredentialsSchema = z.object({
  clientId: z.string().optional(),
  clientSecret: z.string().optional(),
  accountEmail: z.string().nullable().optional(),
  refreshToken: z.string().optional(),
  accessToken: z.string().optional(),
  expiresAtMs: z.number().optional(),
  grantedScopes: z.array(z.string()).optional(),
  enabledServices: z.array(z.enum(['gmail', 'gcalendar', 'gdrive', 'gdocs', 'gsheets'])).optional(),
});

type StoredCredentials = z.infer<typeof StoredCredentialsSchema>;

const EncryptedEnvelopeSchema = z.object({
  version: z.literal(1),
  kind: z.enum(['dpapi', 'plain']),
  payload: z.string(),
});

interface PendingOAuthState {
  readonly state: string;
  readonly verifier: string;
  readonly redirectUri: string;
  readonly requestedServices: readonly WorkspaceServiceId[];
  readonly createdAtMs: number;
}

export interface GoogleWorkspaceAuthOptions {
  readonly dataDir: string;
  readonly secretBox?: SecretBox;
  readonly fetchImpl?: typeof fetch;
  readonly onChange?: (status: WorkspaceStatus) => void;
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function maskClientId(clientId?: string): string {
  if (!clientId || clientId.trim().length === 0) return '';
  const trimmed = clientId.trim();
  if (trimmed.length <= 18) return trimmed;
  return `${trimmed.slice(0, 10)}...${trimmed.slice(-18)}`;
}

export function parseGoogleClientSecretJson(rawJson: string): {
  readonly clientId: string;
  readonly clientSecret: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }
  if (typeof parsed !== 'object' || parsed === null) {
    throw new Error('OAuth JSON must be an object.');
  }
  const root = parsed as Record<string, unknown>;
  const section =
    (typeof root.installed === 'object' && root.installed !== null
      ? (root.installed as Record<string, unknown>)
      : null) ??
    (typeof root.web === 'object' && root.web !== null
      ? (root.web as Record<string, unknown>)
      : null) ??
    root;

  const clientId = typeof section.client_id === 'string' ? section.client_id.trim() : '';
  const clientSecret =
    typeof section.client_secret === 'string' ? section.client_secret.trim() : '';

  if (!clientId || !clientSecret) {
    throw new Error(
      'JSON does not contain client_id and client_secret. Download the Desktop App OAuth client JSON from Google Cloud Console.',
    );
  }
  return { clientId, clientSecret };
}

export class GoogleWorkspaceAuth {
  private readonly filePath: string;
  private readonly secretBox: SecretBox;
  private readonly fetchFn: typeof fetch;
  private readonly onChange?: (status: WorkspaceStatus) => void;

  private creds: StoredCredentials = {};
  private pendingOAuth: PendingOAuthState | null = null;
  private activeAuthUrl: string | null = null;
  private lastError: string | null = null;
  private readonly testResults = new Map<
    WorkspaceServiceId,
    { readonly ok: boolean; readonly message: string }
  >();

  public constructor(options: GoogleWorkspaceAuthOptions) {
    this.filePath = join(options.dataDir, 'workspace-auth.json');
    this.secretBox = options.secretBox ?? createPlainSecretBox();
    this.fetchFn = options.fetchImpl ?? fetch;
    this.onChange = options.onChange;
  }

  public async init(): Promise<void> {
    try {
      const raw = await readFile(this.filePath, 'utf8');
      const parsedEnvelope = EncryptedEnvelopeSchema.safeParse(JSON.parse(raw));
      if (!parsedEnvelope.success) {
        logEvent('warn', 'workspace_auth_invalid_envelope');
        return;
      }
      const decrypted = this.secretBox.decrypt(parsedEnvelope.data.payload);
      const parsedCreds = StoredCredentialsSchema.safeParse(JSON.parse(decrypted));
      if (parsedCreds.success) {
        this.creds = parsedCreds.data;
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT') {
        logEvent('warn', 'workspace_auth_load_failed', { error: String(err) });
      }
    }
  }

  public getStatus(): WorkspaceStatus {
    const granted = new Set(this.creds.grantedScopes ?? []);
    const enabledSet = new Set(this.creds.enabledServices ?? []);
    const hasRefresh = Boolean(this.creds.refreshToken);

    const services: WorkspaceServiceState[] = WORKSPACE_SERVICE_META.map((meta) => {
      const hasScopes = meta.requiredScopes.every((s) => granted.has(s));
      const connected = hasRefresh && hasScopes && (enabledSet.size === 0 || enabledSet.has(meta.id));
      const test = this.testResults.get(meta.id);
      return {
        id: meta.id,
        name: meta.name,
        description: meta.description,
        connected,
        email: connected ? (this.creds.accountEmail ?? null) : null,
        lastTestOk: test ? test.ok : null,
        lastTestMessage: test?.message,
      };
    });

    return {
      hasOAuthClient: Boolean(this.creds.clientId && this.creds.clientSecret),
      clientIdPreview: maskClientId(this.creds.clientId),
      accountEmail: hasRefresh ? (this.creds.accountEmail ?? null) : null,
      oauthInProgress: this.pendingOAuth !== null,
      authUrl: this.activeAuthUrl,
      lastError: this.lastError,
      services,
    };
  }

  public isServiceConnected(service: WorkspaceServiceId): boolean {
    return this.getStatus().services.some((s) => s.id === service && s.connected);
  }

  public async saveOAuthClient(clientId: string, clientSecret: string): Promise<WorkspaceStatus> {
    const cleanId = clientId.trim();
    const cleanSecret = clientSecret.trim();
    if (!cleanId || !cleanSecret) {
      throw new Error('Both OAuth Client ID and Client Secret are required.');
    }
    const changed = this.creds.clientId !== cleanId;
    this.creds = {
      ...this.creds,
      clientId: cleanId,
      clientSecret: cleanSecret,
      ...(changed
        ? {
            refreshToken: undefined,
            accessToken: undefined,
            expiresAtMs: undefined,
            grantedScopes: [],
            enabledServices: [],
            accountEmail: null,
          }
        : {}),
    };
    this.lastError = null;
    this.testResults.clear();
    await this.persist();
    return this.emitStatus();
  }

  public async importOAuthClientJson(rawJson: string): Promise<WorkspaceStatus> {
    const { clientId, clientSecret } = parseGoogleClientSecretJson(rawJson);
    return this.saveOAuthClient(clientId, clientSecret);
  }

  public async clearOAuthClient(): Promise<WorkspaceStatus> {
    await this.revokeBestEffort();
    this.creds = {};
    this.pendingOAuth = null;
    this.activeAuthUrl = null;
    this.lastError = null;
    this.testResults.clear();
    await this.persist();
    return this.emitStatus();
  }

  public startAuthorization(
    services: readonly WorkspaceServiceId[],
    callbackBaseUrl: string,
  ): { readonly authUrl: string; readonly status: WorkspaceStatus } {
    if (!this.creds.clientId || !this.creds.clientSecret) {
      throw new Error('Save your Google Cloud Desktop OAuth Client ID and Secret first.');
    }

    const scopes = new Set<string>([EMAIL_SCOPE, ...(this.creds.grantedScopes ?? [])]);
    for (const svcId of services) {
      const meta = WORKSPACE_SERVICE_META.find((m) => m.id === svcId);
      if (meta) {
        for (const s of meta.scopes) scopes.add(s);
      }
    }

    const state = base64Url(randomBytes(24));
    const verifier = base64Url(randomBytes(32));
    const challenge = base64Url(createHash('sha256').update(verifier).digest());
    const redirectUri = `${callbackBaseUrl.replace(/\/+$/, '')}/api/oauth/google/callback`;

    const params = new URLSearchParams({
      client_id: this.creds.clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: [...scopes].join(' '),
      access_type: 'offline',
      include_granted_scopes: 'true',
      prompt: 'consent select_account',
      code_challenge: challenge,
      code_challenge_method: 'S256',
      state,
    });

    const authUrl = `${GOOGLE_AUTH_URL}?${params.toString()}`;
    this.pendingOAuth = {
      state,
      verifier,
      redirectUri,
      requestedServices: [...services],
      createdAtMs: Date.now(),
    };
    this.activeAuthUrl = authUrl;
    this.lastError = null;
    const status = this.emitStatus();
    return { authUrl, status };
  }

  public async handleOAuthCallback(query: URLSearchParams): Promise<{
    readonly ok: boolean;
    readonly message: string;
  }> {
    const errorParam = query.get('error');
    const state = query.get('state') ?? '';
    const code = query.get('code') ?? '';
    const pending = this.pendingOAuth;

    this.pendingOAuth = null;
    this.activeAuthUrl = null;

    if (errorParam) {
      this.lastError = `Google sign-in cancelled or denied: ${errorParam}`;
      this.emitStatus();
      return { ok: false, message: this.lastError };
    }

    if (!pending || !state || state !== pending.state) {
      this.lastError = 'Invalid or expired OAuth state. Try clicking Connect again.';
      this.emitStatus();
      return { ok: false, message: this.lastError };
    }

    if (!code || !this.creds.clientId || !this.creds.clientSecret) {
      this.lastError = 'Missing OAuth authorization code or client configuration.';
      this.emitStatus();
      return { ok: false, message: this.lastError };
    }

    try {
      const tokenBody = new URLSearchParams({
        code,
        client_id: this.creds.clientId,
        client_secret: this.creds.clientSecret,
        redirect_uri: pending.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: pending.verifier,
      });

      const tokenRes = await this.fetchFn(GOOGLE_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: tokenBody.toString(),
      });
      const tokenJson = (await tokenRes.json()) as Record<string, unknown>;
      if (!tokenRes.ok || typeof tokenJson.access_token !== 'string') {
        const desc =
          typeof tokenJson.error_description === 'string'
            ? tokenJson.error_description
            : typeof tokenJson.error === 'string'
              ? tokenJson.error
              : `HTTP ${tokenRes.status}`;
        throw new Error(`Token exchange failed: ${desc}`);
      }

      const accessToken = tokenJson.access_token;
      const refreshToken =
        typeof tokenJson.refresh_token === 'string' && tokenJson.refresh_token.length > 0
          ? tokenJson.refresh_token
          : this.creds.refreshToken;
      if (!refreshToken) {
        throw new Error(
          'Google did not return a refresh token. Disconnect this app in Google Account security settings and sign in again.',
        );
      }

      const expiresIn = typeof tokenJson.expires_in === 'number' ? tokenJson.expires_in : 3500;
      const returnedScopes =
        typeof tokenJson.scope === 'string'
          ? tokenJson.scope.split(/\s+/).filter((s) => s.length > 0)
          : [];
      const mergedScopes = new Set<string>([
        ...(this.creds.grantedScopes ?? []),
        ...returnedScopes,
      ]);

      let email = this.creds.accountEmail ?? null;
      try {
        const userRes = await this.fetchFn(GOOGLE_USERINFO_URL, {
          headers: { Authorization: `Bearer ${accessToken}` },
        });
        if (userRes.ok) {
          const userJson = (await userRes.json()) as Record<string, unknown>;
          if (typeof userJson.email === 'string' && userJson.email.length > 0) {
            email = userJson.email;
          }
        }
      } catch {
        // Keep previous email if userinfo lookup transiently fails
      }

      const nextEnabled = new Set<WorkspaceServiceId>(this.creds.enabledServices ?? []);
      for (const svcId of pending.requestedServices) {
        const meta = WORKSPACE_SERVICE_META.find((m) => m.id === svcId);
        if (meta && meta.requiredScopes.every((s) => mergedScopes.has(s))) {
          nextEnabled.add(svcId);
        }
      }

      this.creds = {
        ...this.creds,
        accountEmail: email,
        refreshToken,
        accessToken,
        expiresAtMs: Date.now() + expiresIn * 1000,
        grantedScopes: [...mergedScopes],
        enabledServices: [...nextEnabled],
      };
      this.lastError = null;
      this.testResults.clear();
      await this.persist();
      this.emitStatus();
      return {
        ok: true,
        message: email
          ? `Connected ${email} to Astra Companion.`
          : 'Connected Google account to Astra Companion.',
      };
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
      this.emitStatus();
      return { ok: false, message: this.lastError };
    }
  }

  public async disconnect(service?: WorkspaceServiceId): Promise<WorkspaceStatus> {
    if (service) {
      const remaining = (this.creds.enabledServices ?? []).filter((s) => s !== service);
      this.testResults.delete(service);
      if (remaining.length > 0) {
        this.creds = { ...this.creds, enabledServices: remaining };
        await this.persist();
        return this.emitStatus();
      }
    }

    await this.revokeBestEffort();
    this.creds = {
      clientId: this.creds.clientId,
      clientSecret: this.creds.clientSecret,
      accountEmail: null,
      grantedScopes: [],
      enabledServices: [],
    };
    this.pendingOAuth = null;
    this.activeAuthUrl = null;
    this.lastError = null;
    this.testResults.clear();
    await this.persist();
    return this.emitStatus();
  }

  public async getAccessToken(service: WorkspaceServiceId): Promise<string> {
    if (!this.isServiceConnected(service)) {
      const meta = WORKSPACE_SERVICE_META.find((m) => m.id === service);
      throw new Error(
        `${meta?.name ?? service} is not connected yet. Open Plugins & Connections in Astra Companion and click Connect.`,
      );
    }

    if (
      this.creds.accessToken &&
      typeof this.creds.expiresAtMs === 'number' &&
      this.creds.expiresAtMs > Date.now() + 60_000
    ) {
      return this.creds.accessToken;
    }

    if (!this.creds.clientId || !this.creds.clientSecret || !this.creds.refreshToken) {
      throw new Error('Google OAuth credentials are incomplete. Reconnect in Plugins & Connections.');
    }

    const body = new URLSearchParams({
      client_id: this.creds.clientId,
      client_secret: this.creds.clientSecret,
      refresh_token: this.creds.refreshToken,
      grant_type: 'refresh_token',
    });

    const res = await this.fetchFn(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const json = (await res.json()) as Record<string, unknown>;
    if (!res.ok || typeof json.access_token !== 'string') {
      const desc =
        typeof json.error_description === 'string'
          ? json.error_description
          : typeof json.error === 'string'
            ? json.error
            : `HTTP ${res.status}`;
      throw new Error(`Google token refresh failed: ${desc}. Reconnect in Plugins & Connections.`);
    }

    const expiresIn = typeof json.expires_in === 'number' ? json.expires_in : 3500;
    this.creds = {
      ...this.creds,
      accessToken: json.access_token,
      expiresAtMs: Date.now() + expiresIn * 1000,
      ...(typeof json.refresh_token === 'string' && json.refresh_token.length > 0
        ? { refreshToken: json.refresh_token }
        : {}),
    };
    await this.persist();
    return json.access_token;
  }

  public recordTestResult(
    service: WorkspaceServiceId,
    ok: boolean,
    message: string,
  ): WorkspaceStatus {
    this.testResults.set(service, { ok, message });
    return this.emitStatus();
  }

  private async revokeBestEffort(): Promise<void> {
    const token = this.creds.refreshToken ?? this.creds.accessToken;
    if (!token) return;
    try {
      await this.fetchFn(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(token)}`, {
        method: 'POST',
      });
    } catch {
      // Best-effort revoke
    }
  }

  private async persist(): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const payload = this.secretBox.encrypt(JSON.stringify(this.creds));
    const envelope = {
      version: 1 as const,
      kind: this.secretBox.kind,
      payload,
    };
    const tmp = `${this.filePath}.tmp`;
    await writeFile(tmp, JSON.stringify(envelope, null, 2), { encoding: 'utf8', mode: 0o600 });
    await rename(tmp, this.filePath);
  }

  private emitStatus(): WorkspaceStatus {
    const status = this.getStatus();
    this.onChange?.(status);
    return status;
  }
}
