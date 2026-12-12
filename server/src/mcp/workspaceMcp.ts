import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import type { GoogleWorkspaceApis } from '../workspace/googleApis.js';
import type { GoogleWorkspaceAuth } from '../workspace/googleAuth.js';

export const ASTRA_WORKSPACE_MCP_SERVER_NAME = 'astra-workspace';

export const ASTRA_WORKSPACE_READONLY_TOOLS = [
  'workspace_connection_status',
  'gmail_list_labels',
  'gmail_search',
  'gmail_read_message',
  'gmail_list_drafts',
  'gcal_list_calendars',
  'gcal_list_events',
  'gcal_get_event',
  'gdrive_list_files',
  'gdrive_read_file',
  'gdocs_read',
  'gsheets_read',
] as const;

export interface WorkspaceMcpHandlerOptions {
  readonly auth: GoogleWorkspaceAuth;
  readonly apis: GoogleWorkspaceApis;
  readonly authToken?: string;
  readonly version?: string;
}

const JsonRpcRequestSchema = z.object({
  jsonrpc: z.literal('2.0').optional(),
  id: z.union([z.number(), z.string()]).optional(),
  method: z.string(),
  params: z.unknown().optional(),
});

const CellValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const CellGridSchema = z.array(z.array(CellValueSchema));

const TOOL_DEFINITIONS = [
  {
    name: 'workspace_connection_status',
    description:
      'Check which Google Workspace services (Gmail, Google Calendar, Google Drive, Google Docs, Google Sheets) are connected in Astra Companion.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  // Gmail
  {
    name: 'gmail_list_labels',
    description: 'List all Gmail labels in the connected mailbox.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'gmail_search',
    description:
      'Search Gmail messages using Gmail search syntax (e.g. "is:unread", "from:alice@example.com", "newer_than:7d").',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Gmail search query string.' },
        maxResults: { type: 'number', description: 'Max messages to return (1-25, default 10).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'gmail_read_message',
    description: 'Read the full subject, sender, recipients, attachments, and body text of one Gmail message.',
    inputSchema: {
      type: 'object',
      properties: {
        messageId: { type: 'string', description: 'Gmail message ID from gmail_search.' },
      },
      required: ['messageId'],
      additionalProperties: false,
    },
  },
  {
    name: 'gmail_list_drafts',
    description: 'List saved Gmail drafts.',
    inputSchema: {
      type: 'object',
      properties: {
        maxResults: { type: 'number', description: 'Max drafts to return (1-20, default 10).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'gmail_create_draft',
    description: 'Create a Gmail draft email (does not send immediately).',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string', description: 'Recipient email address(es), comma-separated.' },
        subject: { type: 'string', description: 'Email subject line.' },
        body: { type: 'string', description: 'Plain-text email body.' },
        cc: { type: 'string' },
        bcc: { type: 'string' },
        threadId: { type: 'string', description: 'Optional thread ID when drafting a reply.' },
      },
      required: ['to', 'subject', 'body'],
      additionalProperties: false,
    },
  },
  {
    name: 'gmail_send_email',
    description: 'Send an email from the user connected Gmail account. Always confirm recipient and content.',
    inputSchema: {
      type: 'object',
      properties: {
        to: { type: 'string' },
        subject: { type: 'string' },
        body: { type: 'string' },
        cc: { type: 'string' },
        bcc: { type: 'string' },
        threadId: { type: 'string' },
      },
      required: ['to', 'subject', 'body'],
      additionalProperties: false,
    },
  },
  {
    name: 'gmail_modify_labels',
    description: 'Add or remove labels on a Gmail message (e.g. mark read by removing UNREAD, archive by removing INBOX, or trash).',
    inputSchema: {
      type: 'object',
      properties: {
        messageId: { type: 'string' },
        addLabelIds: { type: 'array', items: { type: 'string' } },
        removeLabelIds: { type: 'array', items: { type: 'string' } },
        trash: { type: 'boolean' },
      },
      required: ['messageId'],
      additionalProperties: false,
    },
  },
  // Google Calendar
  {
    name: 'gcal_list_calendars',
    description: 'List all calendars available on the connected Google Calendar account.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'gcal_list_events',
    description: 'List events on a Google Calendar within a time range or search query.',
    inputSchema: {
      type: 'object',
      properties: {
        calendarId: { type: 'string', description: 'Calendar ID (default "primary").' },
        timeMin: { type: 'string', description: 'Start of window in RFC3339 (e.g. "2026-12-13T00:00:00+08:00").' },
        timeMax: { type: 'string', description: 'End of window in RFC3339.' },
        query: { type: 'string', description: 'Optional text search filter.' },
        maxResults: { type: 'number', description: 'Max events (1-50, default 20).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'gcal_get_event',
    description: 'Get full details of one Google Calendar event by eventId.',
    inputSchema: {
      type: 'object',
      properties: {
        eventId: { type: 'string' },
        calendarId: { type: 'string' },
      },
      required: ['eventId'],
      additionalProperties: false,
    },
  },
  {
    name: 'gcal_create_event',
    description: 'Create a new event on Google Calendar.',
    inputSchema: {
      type: 'object',
      properties: {
        summary: { type: 'string', description: 'Event title.' },
        start: { type: 'string', description: 'RFC3339 datetime or YYYY-MM-DD for all-day.' },
        end: { type: 'string', description: 'RFC3339 datetime or exclusive YYYY-MM-DD for all-day.' },
        calendarId: { type: 'string' },
        timeZone: { type: 'string', description: 'Optional IANA timezone such as Asia/Hong_Kong.' },
        description: { type: 'string' },
        location: { type: 'string' },
        attendees: { type: 'array', items: { type: 'string' } },
        allDay: { type: 'boolean' },
      },
      required: ['summary', 'start', 'end'],
      additionalProperties: false,
    },
  },
  {
    name: 'gcal_update_event',
    description: 'Edit an existing Google Calendar event by eventId.',
    inputSchema: {
      type: 'object',
      properties: {
        eventId: { type: 'string' },
        calendarId: { type: 'string' },
        summary: { type: 'string' },
        start: { type: 'string' },
        end: { type: 'string' },
        timeZone: { type: 'string' },
        description: { type: 'string' },
        location: { type: 'string' },
        attendees: { type: 'array', items: { type: 'string' } },
      },
      required: ['eventId'],
      additionalProperties: false,
    },
  },
  {
    name: 'gcal_delete_event',
    description: 'Delete a Google Calendar event permanently by eventId.',
    inputSchema: {
      type: 'object',
      properties: {
        eventId: { type: 'string' },
        calendarId: { type: 'string' },
      },
      required: ['eventId'],
      additionalProperties: false,
    },
  },
  // Google Drive
  {
    name: 'gdrive_list_files',
    description: 'Search or list files and folders in Google Drive.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search phrase matching file name or text content.' },
        folderId: { type: 'string', description: 'Optional parent folder ID.' },
        mimeType: { type: 'string', description: 'Optional exact MIME type filter.' },
        pageSize: { type: 'number', description: 'Max files to return (1-50, default 20).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'gdrive_read_file',
    description: 'Read a Google Drive file or export a Google Doc (Markdown), Sheet (CSV), or Slides deck (plain text).',
    inputSchema: {
      type: 'object',
      properties: {
        fileId: { type: 'string' },
      },
      required: ['fileId'],
      additionalProperties: false,
    },
  },
  {
    name: 'gdrive_upload_file',
    description: 'Upload a local file from disk or create a new text/markdown/data file in Google Drive.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Target filename in Drive.' },
        content: { type: 'string', description: 'Inline file text content (use this or localFilePath).' },
        localFilePath: { type: 'string', description: 'Absolute path to a local file on disk to upload.' },
        mimeType: { type: 'string' },
        parentFolderId: { type: 'string' },
        convertToGoogleDoc: { type: 'boolean', description: 'Convert uploaded text/markdown into a native Google Doc.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'gdrive_update_file',
    description: 'Replace/edit a regular Google Drive file content in place while preserving its file ID, URL, and permissions.',
    inputSchema: {
      type: 'object',
      properties: {
        fileId: { type: 'string' },
        content: { type: 'string' },
        localFilePath: { type: 'string' },
        newName: { type: 'string' },
        mimeType: { type: 'string' },
      },
      required: ['fileId'],
      additionalProperties: false,
    },
  },
  {
    name: 'gdrive_create_folder',
    description: 'Create a new folder in Google Drive.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        parentFolderId: { type: 'string' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'gdrive_rename_or_move',
    description: 'Rename a Google Drive file or folder and/or move it into another folder.',
    inputSchema: {
      type: 'object',
      properties: {
        fileId: { type: 'string' },
        newName: { type: 'string' },
        newParentFolderId: { type: 'string' },
      },
      required: ['fileId'],
      additionalProperties: false,
    },
  },
  // Google Docs
  {
    name: 'gdocs_read',
    description: 'Read the title and full text content of a native Google Doc by documentId.',
    inputSchema: {
      type: 'object',
      properties: {
        documentId: { type: 'string' },
      },
      required: ['documentId'],
      additionalProperties: false,
    },
  },
  {
    name: 'gdocs_create',
    description: 'Create a new native Google Doc with a title and optional initial text.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'gdocs_append_text',
    description: 'Append text cleanly to the end of an existing native Google Doc without breaking formatting.',
    inputSchema: {
      type: 'object',
      properties: {
        documentId: { type: 'string' },
        text: { type: 'string' },
      },
      required: ['documentId', 'text'],
      additionalProperties: false,
    },
  },
  {
    name: 'gdocs_replace_text',
    description: 'Find and replace text inside a native Google Doc while preserving formatting.',
    inputSchema: {
      type: 'object',
      properties: {
        documentId: { type: 'string' },
        findText: { type: 'string' },
        replaceText: { type: 'string' },
        matchCase: { type: 'boolean' },
      },
      required: ['documentId', 'findText', 'replaceText'],
      additionalProperties: false,
    },
  },
  // Google Sheets
  {
    name: 'gsheets_read',
    description: 'Read sheet names and cell values from a Google Sheet by spreadsheetId and optional A1 range.',
    inputSchema: {
      type: 'object',
      properties: {
        spreadsheetId: { type: 'string' },
        range: { type: 'string', description: 'Optional A1 range such as "Sheet1!A1:E20".' },
      },
      required: ['spreadsheetId'],
      additionalProperties: false,
    },
  },
  {
    name: 'gsheets_create',
    description: 'Create a new native Google Sheet with a title and optional tab names.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        sheetNames: { type: 'array', items: { type: 'string' } },
      },
      required: ['title'],
      additionalProperties: false,
    },
  },
  {
    name: 'gsheets_update_range',
    description: 'Write a 2D grid of cell values into an A1 range in a Google Sheet.',
    inputSchema: {
      type: 'object',
      properties: {
        spreadsheetId: { type: 'string' },
        range: { type: 'string', description: 'Target A1 range such as "Sheet1!A1:C2".' },
        values: {
          type: 'array',
          items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] } },
        },
      },
      required: ['spreadsheetId', 'range', 'values'],
      additionalProperties: false,
    },
  },
  {
    name: 'gsheets_append_rows',
    description: 'Append one or more rows to a Google Sheet range.',
    inputSchema: {
      type: 'object',
      properties: {
        spreadsheetId: { type: 'string' },
        range: { type: 'string', description: 'Table range such as "Sheet1!A1".' },
        values: {
          type: 'array',
          items: { type: 'array', items: { type: ['string', 'number', 'boolean', 'null'] } },
        },
      },
      required: ['spreadsheetId', 'range', 'values'],
      additionalProperties: false,
    },
  },
] as const;

const MCP_INSTRUCTIONS = [
  'Use astra-workspace MCP tools for ALL Gmail, Google Calendar, Google Drive, Google Docs, and Google Sheets requests.',
  'Never run standalone gmail, gcalendar, gdrive, gdocs, or gsheets shell commands because they hang outside Antigravity Desktop.',
  'If a tool reports a service is not connected, ask the user to open Plugins & Connections in the top bar and click Connect.',
].join(' ');

function readJsonBody(req: IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<string> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        rejectBody(new Error('MCP request body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks).toString('utf8')));
    req.on('error', rejectBody);
  });
}

function sendRpcJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  sessionId = 'astra-workspace-1',
): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Mcp-Session-Id': sessionId,
  });
  res.end(JSON.stringify(body));
}

function toolResult(payload: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
    ...(isError ? { isError: true } : {}),
  };
}

export function createWorkspaceMcpHandler(
  options: WorkspaceMcpHandlerOptions,
): (req: IncomingMessage, res: ServerResponse) => Promise<void> {
  const version = options.version ?? '0.2.0';

  return async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (options.authToken) {
      const authHeader = req.headers.authorization ?? '';
      if (authHeader !== `Bearer ${options.authToken}`) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Unauthorized' }));
        return;
      }
    }

    if (req.method === 'GET') {
      res.writeHead(405, { Allow: 'POST, DELETE' });
      res.end();
      return;
    }

    if (req.method === 'DELETE') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST, DELETE' });
      res.end();
      return;
    }

    let rawBody = '';
    try {
      rawBody = await readJsonBody(req);
    } catch (err) {
      sendRpcJson(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: err instanceof Error ? err.message : 'Invalid body' },
      });
      return;
    }

    if (!rawBody.trim()) {
      res.writeHead(202);
      res.end();
      return;
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawBody);
    } catch {
      sendRpcJson(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32700, message: 'Parse error' },
      });
      return;
    }

    const parsed = JsonRpcRequestSchema.safeParse(parsedJson);
    if (!parsed.success) {
      sendRpcJson(res, 400, {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid JSON-RPC request' },
      });
      return;
    }

    const msg = parsed.data;
    if (msg.id === undefined || msg.method.startsWith('notifications/')) {
      res.writeHead(202);
      res.end();
      return;
    }

    if (msg.method === 'initialize') {
      const params =
        typeof msg.params === 'object' && msg.params !== null
          ? (msg.params as Record<string, unknown>)
          : {};
      const protocolVersion =
        typeof params.protocolVersion === 'string' && params.protocolVersion.length > 0
          ? params.protocolVersion
          : '2025-03-26';
      sendRpcJson(res, 200, {
        jsonrpc: '2.0',
        id: msg.id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: { name: ASTRA_WORKSPACE_MCP_SERVER_NAME, version },
          instructions: MCP_INSTRUCTIONS,
        },
      });
      return;
    }

    if (msg.method === 'ping') {
      sendRpcJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: {} });
      return;
    }

    if (msg.method === 'tools/list') {
      sendRpcJson(res, 200, {
        jsonrpc: '2.0',
        id: msg.id,
        result: { tools: TOOL_DEFINITIONS },
      });
      return;
    }

    if (msg.method === 'tools/call') {
      const params =
        typeof msg.params === 'object' && msg.params !== null
          ? (msg.params as Record<string, unknown>)
          : {};
      const toolName = typeof params.name === 'string' ? params.name : '';
      const rawArgs =
        typeof params.arguments === 'object' && params.arguments !== null
          ? (params.arguments as Record<string, unknown>)
          : {};

      try {
        const result = await dispatchWorkspaceTool(toolName, rawArgs, options.auth, options.apis);
        sendRpcJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: toolResult(result) });
        return;
      } catch (err) {
        sendRpcJson(res, 200, {
          jsonrpc: '2.0',
          id: msg.id,
          result: toolResult(
            { error: err instanceof Error ? err.message : String(err) },
            true,
          ),
        });
        return;
      }
    }

    sendRpcJson(res, 200, {
      jsonrpc: '2.0',
      id: msg.id,
      error: { code: -32601, message: `Method not found: ${msg.method}` },
    });
  };
}

async function dispatchWorkspaceTool(
  toolName: string,
  args: Record<string, unknown>,
  auth: GoogleWorkspaceAuth,
  apis: GoogleWorkspaceApis,
): Promise<unknown> {
  switch (toolName) {
    case 'workspace_connection_status':
      return auth.getStatus();

    case 'gmail_list_labels':
      return apis.gmailListLabels();

    case 'gmail_search': {
      const v = z
        .object({
          query: z.string().optional(),
          maxResults: z.number().optional(),
        })
        .parse(args);
      return apis.gmailSearch(v);
    }

    case 'gmail_read_message': {
      const v = z.object({ messageId: z.string().min(1) }).parse(args);
      return apis.gmailReadMessage(v.messageId);
    }

    case 'gmail_list_drafts': {
      const v = z.object({ maxResults: z.number().optional() }).parse(args);
      return apis.gmailListDrafts(v.maxResults);
    }

    case 'gmail_create_draft': {
      const v = z
        .object({
          to: z.string().min(1),
          subject: z.string(),
          body: z.string(),
          cc: z.string().optional(),
          bcc: z.string().optional(),
          threadId: z.string().optional(),
        })
        .parse(args);
      return apis.gmailCreateDraft(v);
    }

    case 'gmail_send_email': {
      const v = z
        .object({
          to: z.string().min(1),
          subject: z.string(),
          body: z.string(),
          cc: z.string().optional(),
          bcc: z.string().optional(),
          threadId: z.string().optional(),
        })
        .parse(args);
      return apis.gmailSendEmail(v);
    }

    case 'gmail_modify_labels': {
      const v = z
        .object({
          messageId: z.string().min(1),
          addLabelIds: z.array(z.string()).optional(),
          removeLabelIds: z.array(z.string()).optional(),
          trash: z.boolean().optional(),
        })
        .parse(args);
      return apis.gmailModifyLabels(v);
    }

    case 'gcal_list_calendars':
      return apis.gcalListCalendars();

    case 'gcal_list_events': {
      const v = z
        .object({
          calendarId: z.string().optional(),
          timeMin: z.string().optional(),
          timeMax: z.string().optional(),
          query: z.string().optional(),
          maxResults: z.number().optional(),
        })
        .parse(args);
      return apis.gcalListEvents(v);
    }

    case 'gcal_get_event': {
      const v = z
        .object({
          eventId: z.string().min(1),
          calendarId: z.string().optional(),
        })
        .parse(args);
      return apis.gcalGetEvent(v);
    }

    case 'gcal_create_event': {
      const v = z
        .object({
          summary: z.string().min(1),
          start: z.string().min(1),
          end: z.string().min(1),
          calendarId: z.string().optional(),
          timeZone: z.string().optional(),
          description: z.string().optional(),
          location: z.string().optional(),
          attendees: z.array(z.string()).optional(),
          allDay: z.boolean().optional(),
        })
        .parse(args);
      return apis.gcalCreateEvent(v);
    }

    case 'gcal_update_event': {
      const v = z
        .object({
          eventId: z.string().min(1),
          calendarId: z.string().optional(),
          summary: z.string().optional(),
          start: z.string().optional(),
          end: z.string().optional(),
          timeZone: z.string().optional(),
          description: z.string().optional(),
          location: z.string().optional(),
          attendees: z.array(z.string()).optional(),
        })
        .parse(args);
      return apis.gcalUpdateEvent(v);
    }

    case 'gcal_delete_event': {
      const v = z
        .object({
          eventId: z.string().min(1),
          calendarId: z.string().optional(),
        })
        .parse(args);
      return apis.gcalDeleteEvent(v);
    }

    case 'gdrive_list_files': {
      const v = z
        .object({
          query: z.string().optional(),
          folderId: z.string().optional(),
          mimeType: z.string().optional(),
          pageSize: z.number().optional(),
        })
        .parse(args);
      return apis.gdriveListFiles(v);
    }

    case 'gdrive_read_file': {
      const v = z.object({ fileId: z.string().min(1) }).parse(args);
      return apis.gdriveReadFile(v.fileId);
    }

    case 'gdrive_upload_file': {
      const v = z
        .object({
          name: z.string().optional(),
          content: z.string().optional(),
          localFilePath: z.string().optional(),
          mimeType: z.string().optional(),
          parentFolderId: z.string().optional(),
          convertToGoogleDoc: z.boolean().optional(),
        })
        .parse(args);
      return apis.gdriveUploadFile(v);
    }

    case 'gdrive_update_file': {
      const v = z
        .object({
          fileId: z.string().min(1),
          content: z.string().optional(),
          localFilePath: z.string().optional(),
          newName: z.string().optional(),
          mimeType: z.string().optional(),
        })
        .parse(args);
      return apis.gdriveUpdateFile(v);
    }

    case 'gdrive_create_folder': {
      const v = z
        .object({
          name: z.string().min(1),
          parentFolderId: z.string().optional(),
        })
        .parse(args);
      return apis.gdriveCreateFolder(v);
    }

    case 'gdrive_rename_or_move': {
      const v = z
        .object({
          fileId: z.string().min(1),
          newName: z.string().optional(),
          newParentFolderId: z.string().optional(),
        })
        .parse(args);
      return apis.gdriveRenameOrMove(v);
    }

    case 'gdocs_read': {
      const v = z.object({ documentId: z.string().min(1) }).parse(args);
      return apis.gdocsRead(v.documentId);
    }

    case 'gdocs_create': {
      const v = z
        .object({
          title: z.string().min(1),
          content: z.string().optional(),
        })
        .parse(args);
      return apis.gdocsCreate(v);
    }

    case 'gdocs_append_text': {
      const v = z
        .object({
          documentId: z.string().min(1),
          text: z.string().min(1),
        })
        .parse(args);
      return apis.gdocsAppendText(v);
    }

    case 'gdocs_replace_text': {
      const v = z
        .object({
          documentId: z.string().min(1),
          findText: z.string().min(1),
          replaceText: z.string(),
          matchCase: z.boolean().optional(),
        })
        .parse(args);
      return apis.gdocsReplaceText(v);
    }

    case 'gsheets_read': {
      const v = z
        .object({
          spreadsheetId: z.string().min(1),
          range: z.string().optional(),
        })
        .parse(args);
      return apis.gsheetsRead(v);
    }

    case 'gsheets_create': {
      const v = z
        .object({
          title: z.string().min(1),
          sheetNames: z.array(z.string()).optional(),
        })
        .parse(args);
      return apis.gsheetsCreate(v);
    }

    case 'gsheets_update_range': {
      const v = z
        .object({
          spreadsheetId: z.string().min(1),
          range: z.string().min(1),
          values: CellGridSchema,
        })
        .parse(args);
      return apis.gsheetsUpdateRange(v);
    }

    case 'gsheets_append_rows': {
      const v = z
        .object({
          spreadsheetId: z.string().min(1),
          range: z.string().min(1),
          values: CellGridSchema,
        })
        .parse(args);
      return apis.gsheetsAppendRows(v);
    }

    default:
      throw new Error(`Unknown workspace tool: ${toolName}`);
  }
}
