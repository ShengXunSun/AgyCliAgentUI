import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { WorkspaceServiceId } from '@astra/shared';
import type { GoogleWorkspaceAuth } from './googleAuth.js';

export class GoogleWorkspaceApis {
  private readonly auth: GoogleWorkspaceAuth;
  private readonly fetchFn: typeof fetch;

  public constructor(auth: GoogleWorkspaceAuth, fetchImpl: typeof fetch = fetch) {
    this.auth = auth;
    this.fetchFn = fetchImpl;
  }

  public async testService(service: WorkspaceServiceId): Promise<{
    readonly ok: boolean;
    readonly message: string;
  }> {
    try {
      switch (service) {
        case 'gmail': {
          const labels = await this.gmailListLabels();
          const msg = `Connected (${labels.labels.length} Gmail labels visible)`;
          this.auth.recordTestResult(service, true, msg);
          return { ok: true, message: msg };
        }
        case 'gcalendar': {
          const cals = await this.gcalListCalendars();
          const msg = `Connected (${cals.calendars.length} calendar(s) accessible)`;
          this.auth.recordTestResult(service, true, msg);
          return { ok: true, message: msg };
        }
        case 'gdrive': {
          const files = await this.gdriveListFiles({ pageSize: 5 });
          const msg = `Connected (${files.files.length} recent file(s) visible)`;
          this.auth.recordTestResult(service, true, msg);
          return { ok: true, message: msg };
        }
        case 'gdocs': {
          const docs = await this.gdriveListFiles({
            mimeType: 'application/vnd.google-apps.document',
            pageSize: 3,
          });
          const msg = `Connected (${docs.files.length} Google Doc(s) found)`;
          this.auth.recordTestResult(service, true, msg);
          return { ok: true, message: msg };
        }
        case 'gsheets': {
          const sheets = await this.gdriveListFiles({
            mimeType: 'application/vnd.google-apps.spreadsheet',
            pageSize: 3,
          });
          const msg = `Connected (${sheets.files.length} Google Sheet(s) found)`;
          this.auth.recordTestResult(service, true, msg);
          return { ok: true, message: msg };
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.auth.recordTestResult(service, false, msg);
      return { ok: false, message: msg };
    }
  }

  // ---- Gmail ----

  public async gmailListLabels(): Promise<{
    readonly labels: Array<{ id: string; name: string; type: string }>;
  }> {
    const data = await this.apiJson<{
      labels?: Array<{ id?: string; name?: string; type?: string }>;
    }>('gmail', 'https://gmail.googleapis.com/gmail/v1/users/me/labels');
    return {
      labels: (data.labels ?? []).map((l) => ({
        id: l.id ?? '',
        name: l.name ?? '',
        type: l.type ?? 'user',
      })),
    };
  }

  public async gmailSearch(args: {
    readonly query?: string;
    readonly maxResults?: number;
  }): Promise<{
    readonly messages: Array<{
      id: string;
      threadId: string;
      subject: string;
      from: string;
      date: string;
      snippet: string;
      labelIds: string[];
    }>;
  }> {
    const params = new URLSearchParams({
      maxResults: String(Math.max(1, Math.min(25, args.maxResults ?? 10))),
    });
    if (args.query && args.query.trim().length > 0) {
      params.set('q', args.query.trim());
    }
    const list = await this.apiJson<{
      messages?: Array<{ id: string; threadId: string }>;
    }>('gmail', `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`);

    const items = list.messages ?? [];
    const results = await Promise.all(
      items.map(async (item) => {
        const meta = await this.apiJson<{
          id?: string;
          threadId?: string;
          snippet?: string;
          labelIds?: string[];
          payload?: { headers?: Array<{ name?: string; value?: string }> };
        }>(
          'gmail',
          `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(item.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=Date`,
        );
        const headers = meta.payload?.headers ?? [];
        const getHeader = (n: string) =>
          headers.find((h) => h.name?.toLowerCase() === n.toLowerCase())?.value ?? '';
        return {
          id: meta.id ?? item.id,
          threadId: meta.threadId ?? item.threadId,
          subject: getHeader('Subject'),
          from: getHeader('From'),
          date: getHeader('Date'),
          snippet: meta.snippet ?? '',
          labelIds: meta.labelIds ?? [],
        };
      }),
    );

    return { messages: results };
  }

  public async gmailReadMessage(messageId: string): Promise<{
    readonly id: string;
    readonly threadId: string;
    readonly subject: string;
    readonly from: string;
    readonly to: string;
    readonly date: string;
    readonly labelIds: string[];
    readonly body: string;
    readonly attachments: Array<{ filename: string; mimeType: string; size: number }>;
  }> {
    const msg = await this.apiJson<{
      id?: string;
      threadId?: string;
      labelIds?: string[];
      snippet?: string;
      payload?: GmailPart;
    }>(
      'gmail',
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}?format=full`,
    );
    const headers = msg.payload?.headers ?? [];
    const getHeader = (n: string) =>
      headers.find((h) => h.name?.toLowerCase() === n.toLowerCase())?.value ?? '';

    const attachments: Array<{ filename: string; mimeType: string; size: number }> = [];
    const textBody = extractGmailBody(msg.payload, attachments);

    return {
      id: msg.id ?? messageId,
      threadId: msg.threadId ?? '',
      subject: getHeader('Subject'),
      from: getHeader('From'),
      to: getHeader('To'),
      date: getHeader('Date'),
      labelIds: msg.labelIds ?? [],
      body: (textBody || msg.snippet || '').slice(0, 16_000),
      attachments,
    };
  }

  public async gmailListDrafts(maxResults = 10): Promise<{
    readonly drafts: Array<{ draftId: string; messageId: string; subject: string; snippet: string }>;
  }> {
    const list = await this.apiJson<{
      drafts?: Array<{ id: string; message?: { id?: string } }>;
    }>(
      'gmail',
      `https://gmail.googleapis.com/gmail/v1/users/me/drafts?maxResults=${Math.max(1, Math.min(20, maxResults))}`,
    );
    const out = await Promise.all(
      (list.drafts ?? []).map(async (d) => {
        const detail = await this.apiJson<{
          id?: string;
          message?: {
            id?: string;
            snippet?: string;
            payload?: { headers?: Array<{ name?: string; value?: string }> };
          };
        }>(
          'gmail',
          `https://gmail.googleapis.com/gmail/v1/users/me/drafts/${encodeURIComponent(d.id)}?format=metadata`,
        );
        const subject =
          detail.message?.payload?.headers?.find((h) => h.name?.toLowerCase() === 'subject')
            ?.value ?? '';
        return {
          draftId: detail.id ?? d.id,
          messageId: detail.message?.id ?? d.message?.id ?? '',
          subject,
          snippet: detail.message?.snippet ?? '',
        };
      }),
    );
    return { drafts: out };
  }

  public async gmailCreateDraft(args: {
    readonly to: string;
    readonly subject: string;
    readonly body: string;
    readonly cc?: string;
    readonly bcc?: string;
    readonly threadId?: string;
  }): Promise<{ readonly draftId: string; readonly messageId: string }> {
    const raw = buildRawEmail(args);
    const data = await this.apiJson<{ id?: string; message?: { id?: string } }>(
      'gmail',
      'https://gmail.googleapis.com/gmail/v1/users/me/drafts',
      {
        method: 'POST',
        body: JSON.stringify({
          message: {
            raw,
            ...(args.threadId ? { threadId: args.threadId } : {}),
          },
        }),
      },
    );
    return { draftId: data.id ?? '', messageId: data.message?.id ?? '' };
  }

  public async gmailSendEmail(args: {
    readonly to: string;
    readonly subject: string;
    readonly body: string;
    readonly cc?: string;
    readonly bcc?: string;
    readonly threadId?: string;
  }): Promise<{ readonly id: string; readonly threadId: string }> {
    const raw = buildRawEmail(args);
    const data = await this.apiJson<{ id?: string; threadId?: string }>(
      'gmail',
      'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
      {
        method: 'POST',
        body: JSON.stringify({
          raw,
          ...(args.threadId ? { threadId: args.threadId } : {}),
        }),
      },
    );
    return { id: data.id ?? '', threadId: data.threadId ?? '' };
  }

  public async gmailModifyLabels(args: {
    readonly messageId: string;
    readonly addLabelIds?: readonly string[];
    readonly removeLabelIds?: readonly string[];
    readonly trash?: boolean;
  }): Promise<{ readonly id: string; readonly labelIds: string[] }> {
    if (args.trash) {
      const data = await this.apiJson<{ id?: string; labelIds?: string[] }>(
        'gmail',
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(args.messageId)}/trash`,
        { method: 'POST' },
      );
      return { id: data.id ?? args.messageId, labelIds: data.labelIds ?? [] };
    }
    const data = await this.apiJson<{ id?: string; labelIds?: string[] }>(
      'gmail',
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(args.messageId)}/modify`,
      {
        method: 'POST',
        body: JSON.stringify({
          addLabelIds: args.addLabelIds ?? [],
          removeLabelIds: args.removeLabelIds ?? [],
        }),
      },
    );
    return { id: data.id ?? args.messageId, labelIds: data.labelIds ?? [] };
  }

  // ---- Google Calendar ----

  public async gcalListCalendars(): Promise<{
    readonly calendars: Array<{
      id: string;
      summary: string;
      timeZone: string;
      primary: boolean;
      accessRole: string;
    }>;
  }> {
    const data = await this.apiJson<{
      items?: Array<{
        id?: string;
        summary?: string;
        timeZone?: string;
        primary?: boolean;
        accessRole?: string;
      }>;
    }>('gcalendar', 'https://www.googleapis.com/calendar/v3/users/me/calendarList');
    return {
      calendars: (data.items ?? []).map((c) => ({
        id: c.id ?? '',
        summary: c.summary ?? '',
        timeZone: c.timeZone ?? 'UTC',
        primary: Boolean(c.primary),
        accessRole: c.accessRole ?? 'reader',
      })),
    };
  }

  public async gcalListEvents(args: {
    readonly calendarId?: string;
    readonly timeMin?: string;
    readonly timeMax?: string;
    readonly query?: string;
    readonly maxResults?: number;
  }): Promise<{
    readonly events: Array<{
      id: string;
      summary: string;
      start: string;
      end: string;
      location: string;
      description: string;
      htmlLink: string;
      attendees: string[];
    }>;
  }> {
    const calId = args.calendarId?.trim() || 'primary';
    const params = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: String(Math.max(1, Math.min(50, args.maxResults ?? 20))),
      timeMin: args.timeMin ?? new Date().toISOString(),
    });
    if (args.timeMax) params.set('timeMax', args.timeMax);
    if (args.query && args.query.trim()) params.set('q', args.query.trim());

    const data = await this.apiJson<{
      items?: Array<RawCalendarEvent>;
    }>(
      'gcalendar',
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events?${params.toString()}`,
    );
    return {
      events: (data.items ?? []).map(formatCalendarEvent),
    };
  }

  public async gcalGetEvent(args: {
    readonly eventId: string;
    readonly calendarId?: string;
  }): Promise<ReturnType<typeof formatCalendarEvent>> {
    const calId = args.calendarId?.trim() || 'primary';
    const data = await this.apiJson<RawCalendarEvent>(
      'gcalendar',
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(args.eventId)}`,
    );
    return formatCalendarEvent(data);
  }

  public async gcalCreateEvent(args: {
    readonly summary: string;
    readonly start: string;
    readonly end: string;
    readonly calendarId?: string;
    readonly timeZone?: string;
    readonly description?: string;
    readonly location?: string;
    readonly attendees?: readonly string[];
    readonly allDay?: boolean;
  }): Promise<ReturnType<typeof formatCalendarEvent>> {
    const calId = args.calendarId?.trim() || 'primary';
    const isDateOnly = args.allDay || /^\d{4}-\d{2}-\d{2}$/.test(args.start.trim());
    const body: Record<string, unknown> = {
      summary: args.summary,
      start: isDateOnly
        ? { date: args.start.slice(0, 10) }
        : { dateTime: args.start, ...(args.timeZone ? { timeZone: args.timeZone } : {}) },
      end: isDateOnly
        ? { date: args.end.slice(0, 10) }
        : { dateTime: args.end, ...(args.timeZone ? { timeZone: args.timeZone } : {}) },
    };
    if (args.description !== undefined) body.description = args.description;
    if (args.location !== undefined) body.location = args.location;
    if (args.attendees && args.attendees.length > 0) {
      body.attendees = args.attendees.map((email) => ({ email }));
    }

    const data = await this.apiJson<RawCalendarEvent>(
      'gcalendar',
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events`,
      { method: 'POST', body: JSON.stringify(body) },
    );
    return formatCalendarEvent(data);
  }

  public async gcalUpdateEvent(args: {
    readonly eventId: string;
    readonly calendarId?: string;
    readonly summary?: string;
    readonly start?: string;
    readonly end?: string;
    readonly timeZone?: string;
    readonly description?: string;
    readonly location?: string;
    readonly attendees?: readonly string[];
  }): Promise<ReturnType<typeof formatCalendarEvent>> {
    const calId = args.calendarId?.trim() || 'primary';
    const patch: Record<string, unknown> = {};
    if (args.summary !== undefined) patch.summary = args.summary;
    if (args.description !== undefined) patch.description = args.description;
    if (args.location !== undefined) patch.location = args.location;
    if (args.start !== undefined) {
      patch.start = /^\d{4}-\d{2}-\d{2}$/.test(args.start.trim())
        ? { date: args.start.slice(0, 10) }
        : { dateTime: args.start, ...(args.timeZone ? { timeZone: args.timeZone } : {}) };
    }
    if (args.end !== undefined) {
      patch.end = /^\d{4}-\d{2}-\d{2}$/.test(args.end.trim())
        ? { date: args.end.slice(0, 10) }
        : { dateTime: args.end, ...(args.timeZone ? { timeZone: args.timeZone } : {}) };
    }
    if (args.attendees !== undefined) {
      patch.attendees = args.attendees.map((email) => ({ email }));
    }

    const data = await this.apiJson<RawCalendarEvent>(
      'gcalendar',
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(args.eventId)}`,
      { method: 'PATCH', body: JSON.stringify(patch) },
    );
    return formatCalendarEvent(data);
  }

  public async gcalDeleteEvent(args: {
    readonly eventId: string;
    readonly calendarId?: string;
  }): Promise<{ readonly deleted: boolean; readonly eventId: string }> {
    const calId = args.calendarId?.trim() || 'primary';
    await this.apiRaw(
      'gcalendar',
      `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(args.eventId)}`,
      { method: 'DELETE' },
    );
    return { deleted: true, eventId: args.eventId };
  }

  // ---- Google Drive ----

  public async gdriveListFiles(args: {
    readonly query?: string;
    readonly folderId?: string;
    readonly mimeType?: string;
    readonly pageSize?: number;
  }): Promise<{
    readonly files: Array<{
      id: string;
      name: string;
      mimeType: string;
      modifiedTime: string;
      size: string;
      webViewLink: string;
    }>;
  }> {
    const clauses: string[] = ['trashed = false'];
    if (args.folderId && args.folderId.trim()) {
      clauses.push(`'${escapeDriveQuery(args.folderId.trim())}' in parents`);
    }
    if (args.mimeType && args.mimeType.trim()) {
      clauses.push(`mimeType = '${escapeDriveQuery(args.mimeType.trim())}'`);
    }
    if (args.query && args.query.trim()) {
      const q = escapeDriveQuery(args.query.trim());
      clauses.push(`(name contains '${q}' or fullText contains '${q}')`);
    }

    const params = new URLSearchParams({
      q: clauses.join(' and '),
      pageSize: String(Math.max(1, Math.min(50, args.pageSize ?? 20))),
      orderBy: 'modifiedTime desc',
      fields: 'files(id,name,mimeType,modifiedTime,size,webViewLink)',
    });

    const data = await this.apiJson<{
      files?: Array<{
        id?: string;
        name?: string;
        mimeType?: string;
        modifiedTime?: string;
        size?: string;
        webViewLink?: string;
      }>;
    }>('gdrive', `https://www.googleapis.com/drive/v3/files?${params.toString()}`);

    return {
      files: (data.files ?? []).map((f) => ({
        id: f.id ?? '',
        name: f.name ?? '',
        mimeType: f.mimeType ?? '',
        modifiedTime: f.modifiedTime ?? '',
        size: f.size ?? '',
        webViewLink: f.webViewLink ?? '',
      })),
    };
  }

  public async gdriveReadFile(fileId: string): Promise<{
    readonly id: string;
    readonly name: string;
    readonly mimeType: string;
    readonly webViewLink: string;
    readonly content: string;
  }> {
    const meta = await this.apiJson<{
      id?: string;
      name?: string;
      mimeType?: string;
      webViewLink?: string;
    }>(
      'gdrive',
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,webViewLink`,
    );

    const mime = meta.mimeType ?? '';
    let url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
    if (mime === 'application/vnd.google-apps.document') {
      url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/markdown`;
    } else if (mime === 'application/vnd.google-apps.spreadsheet') {
      url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/csv`;
    } else if (mime === 'application/vnd.google-apps.presentation') {
      url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/export?mimeType=text/plain`;
    }

    const res = await this.apiRaw('gdrive', url);
    const text = await res.text();
    return {
      id: meta.id ?? fileId,
      name: meta.name ?? '',
      mimeType: mime,
      webViewLink: meta.webViewLink ?? '',
      content: text.slice(0, 24_000),
    };
  }

  public async gdriveUploadFile(args: {
    readonly name?: string;
    readonly content?: string;
    readonly localFilePath?: string;
    readonly mimeType?: string;
    readonly parentFolderId?: string;
    readonly convertToGoogleDoc?: boolean;
  }): Promise<{
    readonly id: string;
    readonly name: string;
    readonly mimeType: string;
    readonly webViewLink: string;
  }> {
    let fileBuf: Buffer;
    let fileName = args.name?.trim() ?? '';
    let uploadMime = args.mimeType?.trim() ?? '';

    if (args.localFilePath && args.localFilePath.trim()) {
      fileBuf = await readFile(args.localFilePath.trim());
      if (!fileName) fileName = basename(args.localFilePath.trim());
      if (!uploadMime) uploadMime = guessMimeFromExt(extname(fileName));
    } else if (args.content !== undefined) {
      fileBuf = Buffer.from(args.content, 'utf8');
      if (!fileName) fileName = 'untitled.txt';
      if (!uploadMime) uploadMime = guessMimeFromExt(extname(fileName));
    } else {
      throw new Error('Provide either localFilePath or content to upload a file.');
    }

    const metadata: Record<string, unknown> = { name: fileName };
    if (args.parentFolderId && args.parentFolderId.trim()) {
      metadata.parents = [args.parentFolderId.trim()];
    }
    if (args.convertToGoogleDoc) {
      metadata.mimeType = 'application/vnd.google-apps.document';
    }

    const boundary = `astra_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const bodyBuf = buildMultipartRelated(boundary, metadata, uploadMime, fileBuf);

    const data = await this.apiJson<{
      id?: string;
      name?: string;
      mimeType?: string;
      webViewLink?: string;
    }>(
      'gdrive',
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,mimeType,webViewLink',
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: new Uint8Array(bodyBuf),
      },
    );

    return {
      id: data.id ?? '',
      name: data.name ?? fileName,
      mimeType: data.mimeType ?? uploadMime,
      webViewLink: data.webViewLink ?? '',
    };
  }

  public async gdriveUpdateFile(args: {
    readonly fileId: string;
    readonly content?: string;
    readonly localFilePath?: string;
    readonly newName?: string;
    readonly mimeType?: string;
  }): Promise<{
    readonly id: string;
    readonly name: string;
    readonly mimeType: string;
    readonly webViewLink: string;
  }> {
    let fileBuf: Buffer;
    let uploadMime = args.mimeType?.trim() ?? 'text/plain';

    if (args.localFilePath && args.localFilePath.trim()) {
      fileBuf = await readFile(args.localFilePath.trim());
      if (!args.mimeType) uploadMime = guessMimeFromExt(extname(args.localFilePath.trim()));
    } else if (args.content !== undefined) {
      fileBuf = Buffer.from(args.content, 'utf8');
    } else {
      throw new Error('Provide either localFilePath or content to update the file.');
    }

    const metadata: Record<string, unknown> = {};
    if (args.newName && args.newName.trim()) metadata.name = args.newName.trim();

    const boundary = `astra_upd_${Date.now()}_${Math.random().toString(16).slice(2)}`;
    const bodyBuf = buildMultipartRelated(boundary, metadata, uploadMime, fileBuf);

    const data = await this.apiJson<{
      id?: string;
      name?: string;
      mimeType?: string;
      webViewLink?: string;
    }>(
      'gdrive',
      `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(args.fileId)}?uploadType=multipart&fields=id,name,mimeType,webViewLink`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: new Uint8Array(bodyBuf),
      },
    );

    return {
      id: data.id ?? args.fileId,
      name: data.name ?? '',
      mimeType: data.mimeType ?? uploadMime,
      webViewLink: data.webViewLink ?? '',
    };
  }

  public async gdriveCreateFolder(args: {
    readonly name: string;
    readonly parentFolderId?: string;
  }): Promise<{ readonly id: string; readonly name: string; readonly webViewLink: string }> {
    const body: Record<string, unknown> = {
      name: args.name,
      mimeType: 'application/vnd.google-apps.folder',
    };
    if (args.parentFolderId && args.parentFolderId.trim()) {
      body.parents = [args.parentFolderId.trim()];
    }
    const data = await this.apiJson<{ id?: string; name?: string; webViewLink?: string }>(
      'gdrive',
      'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink',
      { method: 'POST', body: JSON.stringify(body) },
    );
    return {
      id: data.id ?? '',
      name: data.name ?? args.name,
      webViewLink: data.webViewLink ?? '',
    };
  }

  public async gdriveRenameOrMove(args: {
    readonly fileId: string;
    readonly newName?: string;
    readonly newParentFolderId?: string;
  }): Promise<{ readonly id: string; readonly name: string; readonly webViewLink: string }> {
    const params = new URLSearchParams({ fields: 'id,name,webViewLink' });
    if (args.newParentFolderId && args.newParentFolderId.trim()) {
      const current = await this.apiJson<{ parents?: string[] }>(
        'gdrive',
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}?fields=parents`,
      );
      params.set('addParents', args.newParentFolderId.trim());
      if (current.parents && current.parents.length > 0) {
        params.set('removeParents', current.parents.join(','));
      }
    }
    const body: Record<string, unknown> = {};
    if (args.newName && args.newName.trim()) body.name = args.newName.trim();

    const data = await this.apiJson<{ id?: string; name?: string; webViewLink?: string }>(
      'gdrive',
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(args.fileId)}?${params.toString()}`,
      { method: 'PATCH', body: JSON.stringify(body) },
    );
    return {
      id: data.id ?? args.fileId,
      name: data.name ?? '',
      webViewLink: data.webViewLink ?? '',
    };
  }

  // ---- Google Docs ----

  public async gdocsRead(documentId: string): Promise<{
    readonly documentId: string;
    readonly title: string;
    readonly url: string;
    readonly text: string;
  }> {
    const doc = await this.apiJson<{
      documentId?: string;
      title?: string;
      body?: {
        content?: Array<{
          paragraph?: {
            elements?: Array<{ textRun?: { content?: string } }>;
          };
          table?: {
            tableRows?: Array<{
              tableCells?: Array<{
                content?: Array<{
                  paragraph?: { elements?: Array<{ textRun?: { content?: string } }> };
                }>;
              }>;
            }>;
          };
        }>;
      };
    }>('gdocs', `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`);

    const parts: string[] = [];
    for (const block of doc.body?.content ?? []) {
      if (block.paragraph) {
        for (const el of block.paragraph.elements ?? []) {
          if (el.textRun?.content) parts.push(el.textRun.content);
        }
      } else if (block.table) {
        for (const row of block.table.tableRows ?? []) {
          const rowCells: string[] = [];
          for (const cell of row.tableCells ?? []) {
            const cellText = (cell.content ?? [])
              .flatMap((c) => c.paragraph?.elements ?? [])
              .map((e) => e.textRun?.content ?? '')
              .join('')
              .trim();
            rowCells.push(cellText);
          }
          parts.push(rowCells.join('\t') + '\n');
        }
      }
    }

    const id = doc.documentId ?? documentId;
    return {
      documentId: id,
      title: doc.title ?? '',
      url: `https://docs.google.com/document/d/${id}/edit`,
      text: parts.join('').slice(0, 24_000),
    };
  }

  public async gdocsCreate(args: {
    readonly title: string;
    readonly content?: string;
  }): Promise<{ readonly documentId: string; readonly title: string; readonly url: string }> {
    const created = await this.apiJson<{ documentId?: string; title?: string }>(
      'gdocs',
      'https://docs.googleapis.com/v1/documents',
      { method: 'POST', body: JSON.stringify({ title: args.title }) },
    );
    const documentId = created.documentId ?? '';
    if (documentId && args.content && args.content.length > 0) {
      await this.gdocsAppendText({ documentId, text: args.content });
    }
    return {
      documentId,
      title: created.title ?? args.title,
      url: `https://docs.google.com/document/d/${documentId}/edit`,
    };
  }

  public async gdocsAppendText(args: {
    readonly documentId: string;
    readonly text: string;
  }): Promise<{ readonly documentId: string; readonly appendedChars: number; readonly url: string }> {
    const doc = await this.apiJson<{
      body?: { content?: Array<{ endIndex?: number }> };
    }>('gdocs', `https://docs.googleapis.com/v1/documents/${encodeURIComponent(args.documentId)}`);

    const content = doc.body?.content ?? [];
    const lastEnd = content[content.length - 1]?.endIndex ?? 2;
    const insertIndex = Math.max(1, lastEnd - 1);

    await this.apiJson(
      'gdocs',
      `https://docs.googleapis.com/v1/documents/${encodeURIComponent(args.documentId)}:batchUpdate`,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              insertText: {
                location: { index: insertIndex },
                text: args.text,
              },
            },
          ],
        }),
      },
    );

    return {
      documentId: args.documentId,
      appendedChars: args.text.length,
      url: `https://docs.google.com/document/d/${args.documentId}/edit`,
    };
  }

  public async gdocsReplaceText(args: {
    readonly documentId: string;
    readonly findText: string;
    readonly replaceText: string;
    readonly matchCase?: boolean;
  }): Promise<{
    readonly documentId: string;
    readonly occurrencesChanged: number;
    readonly url: string;
  }> {
    const data = await this.apiJson<{
      replies?: Array<{ replaceAllText?: { occurrencesChanged?: number } }>;
    }>(
      'gdocs',
      `https://docs.googleapis.com/v1/documents/${encodeURIComponent(args.documentId)}:batchUpdate`,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              replaceAllText: {
                containsText: {
                  text: args.findText,
                  matchCase: args.matchCase ?? false,
                },
                replaceText: args.replaceText,
              },
            },
          ],
        }),
      },
    );
    const occurrencesChanged = data.replies?.[0]?.replaceAllText?.occurrencesChanged ?? 0;
    return {
      documentId: args.documentId,
      occurrencesChanged,
      url: `https://docs.google.com/document/d/${args.documentId}/edit`,
    };
  }

  // ---- Google Sheets ----

  public async gsheetsRead(args: {
    readonly spreadsheetId: string;
    readonly range?: string;
  }): Promise<{
    readonly spreadsheetId: string;
    readonly title: string;
    readonly url: string;
    readonly sheets: string[];
    readonly range: string;
    readonly values: unknown[][];
  }> {
    const meta = await this.apiJson<{
      spreadsheetId?: string;
      properties?: { title?: string };
      sheets?: Array<{ properties?: { title?: string } }>;
    }>(
      'gsheets',
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(args.spreadsheetId)}?fields=spreadsheetId,properties.title,sheets.properties.title`,
    );

    const sheetNames = (meta.sheets ?? [])
      .map((s) => s.properties?.title ?? '')
      .filter((n) => n.length > 0);
    const targetRange = args.range?.trim() || `${sheetNames[0] ?? 'Sheet1'}!A1:Z50`;

    const valuesRes = await this.apiJson<{
      range?: string;
      values?: unknown[][];
    }>(
      'gsheets',
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(args.spreadsheetId)}/values/${encodeURIComponent(targetRange)}`,
    );

    return {
      spreadsheetId: meta.spreadsheetId ?? args.spreadsheetId,
      title: meta.properties?.title ?? '',
      url: `https://docs.google.com/spreadsheets/d/${args.spreadsheetId}/edit`,
      sheets: sheetNames,
      range: valuesRes.range ?? targetRange,
      values: valuesRes.values ?? [],
    };
  }

  public async gsheetsCreate(args: {
    readonly title: string;
    readonly sheetNames?: readonly string[];
  }): Promise<{ readonly spreadsheetId: string; readonly title: string; readonly url: string }> {
    const body: Record<string, unknown> = {
      properties: { title: args.title },
    };
    if (args.sheetNames && args.sheetNames.length > 0) {
      body.sheets = args.sheetNames.map((t) => ({ properties: { title: t } }));
    }
    const data = await this.apiJson<{
      spreadsheetId?: string;
      properties?: { title?: string };
      spreadsheetUrl?: string;
    }>('gsheets', 'https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      body: JSON.stringify(body),
    });
    const id = data.spreadsheetId ?? '';
    return {
      spreadsheetId: id,
      title: data.properties?.title ?? args.title,
      url: data.spreadsheetUrl ?? `https://docs.google.com/spreadsheets/d/${id}/edit`,
    };
  }

  public async gsheetsUpdateRange(args: {
    readonly spreadsheetId: string;
    readonly range: string;
    readonly values: ReadonlyArray<ReadonlyArray<string | number | boolean | null>>;
  }): Promise<{
    readonly spreadsheetId: string;
    readonly updatedRange: string;
    readonly updatedCells: number;
  }> {
    const data = await this.apiJson<{
      updatedRange?: string;
      updatedCells?: number;
    }>(
      'gsheets',
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(args.spreadsheetId)}/values/${encodeURIComponent(args.range)}?valueInputOption=USER_ENTERED`,
      {
        method: 'PUT',
        body: JSON.stringify({ values: args.values }),
      },
    );
    return {
      spreadsheetId: args.spreadsheetId,
      updatedRange: data.updatedRange ?? args.range,
      updatedCells: data.updatedCells ?? 0,
    };
  }

  public async gsheetsAppendRows(args: {
    readonly spreadsheetId: string;
    readonly range: string;
    readonly values: ReadonlyArray<ReadonlyArray<string | number | boolean | null>>;
  }): Promise<{
    readonly spreadsheetId: string;
    readonly updatedRange: string;
    readonly updatedRows: number;
  }> {
    const data = await this.apiJson<{
      updates?: { updatedRange?: string; updatedRows?: number };
    }>(
      'gsheets',
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(args.spreadsheetId)}/values/${encodeURIComponent(args.range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        body: JSON.stringify({ values: args.values }),
      },
    );
    return {
      spreadsheetId: args.spreadsheetId,
      updatedRange: data.updates?.updatedRange ?? args.range,
      updatedRows: data.updates?.updatedRows ?? args.values.length,
    };
  }

  // ---- HTTP Helpers ----

  private async apiRaw(
    service: WorkspaceServiceId,
    url: string,
    init: RequestInit = {},
  ): Promise<Response> {
    const token = await this.auth.getAccessToken(service);
    const headers = new Headers(init.headers ?? {});
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json; charset=utf-8');
    }
    const res = await this.fetchFn(url, { ...init, headers });
    if (!res.ok) {
      let detail = `HTTP ${res.status}`;
      try {
        const errJson = (await res.json()) as { error?: { message?: string } };
        if (errJson.error?.message) detail = errJson.error.message;
      } catch {
        // Fallback to status
      }
      throw new Error(`Google ${service} API error (${res.status}): ${detail}`);
    }
    return res;
  }

  private async apiJson<T>(
    service: WorkspaceServiceId,
    url: string,
    init: RequestInit = {},
  ): Promise<T> {
    const res = await this.apiRaw(service, url, init);
    return (await res.json()) as T;
  }
}

interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: Array<{ name?: string; value?: string }>;
  body?: { data?: string; size?: number };
  parts?: GmailPart[];
}

function decodeBase64Url(input: string): string {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64').toString('utf8');
}

function extractGmailBody(
  part: GmailPart | undefined,
  attachments: Array<{ filename: string; mimeType: string; size: number }>,
): string {
  if (!part) return '';
  if (part.filename && part.filename.length > 0) {
    attachments.push({
      filename: part.filename,
      mimeType: part.mimeType ?? 'application/octet-stream',
      size: part.body?.size ?? 0,
    });
  }
  if (part.mimeType === 'text/plain' && part.body?.data) {
    return decodeBase64Url(part.body.data);
  }
  if (part.parts && part.parts.length > 0) {
    for (const child of part.parts) {
      const plain = extractGmailBody(child, attachments);
      if (plain.trim().length > 0) return plain;
    }
  }
  if (part.mimeType === 'text/html' && part.body?.data) {
    return decodeBase64Url(part.body.data)
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return '';
}

function buildRawEmail(args: {
  readonly to: string;
  readonly subject: string;
  readonly body: string;
  readonly cc?: string;
  readonly bcc?: string;
}): string {
  const lines = [
    `To: ${args.to}`,
    ...(args.cc ? [`Cc: ${args.cc}`] : []),
    ...(args.bcc ? [`Bcc: ${args.bcc}`] : []),
    `Subject: =?UTF-8?B?${Buffer.from(args.subject, 'utf8').toString('base64')}?=`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    '',
    args.body,
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

interface RawCalendarEvent {
  id?: string;
  summary?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  location?: string;
  description?: string;
  htmlLink?: string;
  attendees?: Array<{ email?: string }>;
}

function formatCalendarEvent(ev: RawCalendarEvent) {
  return {
    id: ev.id ?? '',
    summary: ev.summary ?? '(No title)',
    start: ev.start?.dateTime ?? ev.start?.date ?? '',
    end: ev.end?.dateTime ?? ev.end?.date ?? '',
    location: ev.location ?? '',
    description: ev.description ?? '',
    htmlLink: ev.htmlLink ?? '',
    attendees: (ev.attendees ?? []).map((a) => a.email ?? '').filter((e) => e.length > 0),
  };
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function guessMimeFromExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.md':
      return 'text/markdown';
    case '.json':
      return 'application/json';
    case '.csv':
      return 'text/csv';
    case '.html':
      return 'text/html';
    case '.pdf':
      return 'application/pdf';
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    case '.xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    default:
      return 'text/plain';
  }
}

function buildMultipartRelated(
  boundary: string,
  metadata: Record<string, unknown>,
  contentMime: string,
  contentBytes: Buffer,
): Buffer {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: ${contentMime}\r\n\r\n`,
    'utf8',
  );
  const tail = Buffer.from(`\r\n--${boundary}--`, 'utf8');
  return Buffer.concat([head, contentBytes, tail]);
}
