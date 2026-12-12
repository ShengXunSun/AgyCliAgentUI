import { useState } from 'react';
import type { LoopCreateInput, LoopJob } from '@astra/shared';

export interface LoopsPanelProps {
  readonly loops: readonly LoopJob[];
  onCreate(input: LoopCreateInput): void;
  onToggle(id: string, enabled: boolean): void;
  onRunNow(id: string): void;
  onDelete(id: string): void;
  onClose(): void;
}

const DEFAULT_TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

function formatNextRun(iso: string | null | undefined, timezone: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone: timezone,
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

const TEMPLATES: readonly LoopCreateInput[] = [
  {
    name: 'Morning Calendar Brief',
    cron: '30 8 * * 1-5',
    timezone: DEFAULT_TZ,
    prompt:
      'Use gcalendar to list my meetings for today, highlight the next upcoming event, and give a concise 2-sentence spoken summary.',
    announceAudio: true,
  },
  {
    name: 'Drive Recent Changes',
    cron: '0 18 * * 1-5',
    timezone: DEFAULT_TZ,
    prompt:
      'Use gdrive to find the 5 most recently modified files in my Google Drive and summarize any notable updates.',
    announceAudio: true,
  },
  {
    name: 'Hourly Focus Check-In',
    cron: '0 * * * *',
    timezone: DEFAULT_TZ,
    prompt:
      'Check gcalendar for any meeting starting within the next 60 minutes and give a short friendly heads-up.',
    announceAudio: true,
  },
];

export function LoopsPanel(props: LoopsPanelProps) {
  const [name, setName] = useState('');
  const [cron, setCron] = useState('0 9 * * 1-5');
  const [timezone, setTimezone] = useState(DEFAULT_TZ);
  const [prompt, setPrompt] = useState('');
  const [announceAudio, setAnnounceAudio] = useState(true);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !cron.trim() || !prompt.trim()) return;
    props.onCreate({
      name: name.trim(),
      cron: cron.trim(),
      timezone: timezone.trim() || DEFAULT_TZ,
      prompt: prompt.trim(),
      announceAudio,
    });
    setName('');
    setPrompt('');
  };

  return (
    <aside className="dock-card" aria-label="Loop Tasks">
      <div className="drawer-header">
        <h2>Loop Tasks</h2>
        <button type="button" className="btn-ghost" onClick={props.onClose}>
          Close
        </button>
      </div>

      <div className="drawer-body">
        <p className="hint-text">
          Loops created here or requested in chat persist on disk and survive app restarts.
        </p>
        <div className="control-group">
          <label className="field-label">Quick templates</label>
          <div className="chip-grid">
            {TEMPLATES.map((tpl) => (
              <button
                key={tpl.name}
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setName(tpl.name);
                  setCron(tpl.cron);
                  setTimezone(tpl.timezone);
                  setPrompt(tpl.prompt);
                  setAnnounceAudio(tpl.announceAudio);
                }}
              >
                + {tpl.name}
              </button>
            ))}
          </div>

          <form className="loop-form" onSubmit={submit}>
            <input
              className="text-input"
              placeholder="Loop name (e.g. Morning Calendar Brief)"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <div className="two-col">
              <input
                className="text-input"
                placeholder="Cron (e.g. 0 9 * * 1-5)"
                value={cron}
                onChange={(e) => setCron(e.target.value)}
              />
              <input
                className="text-input"
                placeholder="Timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
              />
            </div>
            <textarea
              className="text-area"
              rows={3}
              placeholder="Prompt to run via agy acp (can use gcalendar and gdrive)..."
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
            />
            <label className="toggle-row">
              <span>Play bibibobo announcement when finished</span>
              <input
                type="checkbox"
                checked={announceAudio}
                onChange={(e) => setAnnounceAudio(e.target.checked)}
              />
            </label>
            <button type="submit" className="btn-primary">
              Add persistent loop
            </button>
          </form>
        </div>

        <div className="loop-list">
          {props.loops.length === 0 ? (
            <p className="hint-text">
              No scheduled loops yet. Loops persist on disk and survive app restarts.
            </p>
          ) : (
            props.loops.map((job) => (
              <div key={job.id} className="loop-card">
                <div className="loop-card-top">
                  <div>
                    <strong>{job.name}</strong>
                    <div className="loop-meta">
                      <code>{job.cron}</code> · {job.timezone} ·{' '}
                      <span className={`loop-status status-${job.lastStatus}`}>
                        {job.lastStatus}
                      </span>
                      {job.enabled && formatNextRun(job.nextRunAt, job.timezone) && (
                        <> · Next: {formatNextRun(job.nextRunAt, job.timezone)}</>
                      )}
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={job.enabled}
                    onChange={(e) => props.onToggle(job.id, e.target.checked)}
                    aria-label={`Toggle ${job.name}`}
                  />
                </div>
                <p className="loop-prompt">{job.prompt}</p>
                {job.lastSummary && <p className="loop-summary">{job.lastSummary}</p>}
                <div className="row-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => props.onRunNow(job.id)}
                    disabled={job.lastStatus === 'running'}
                  >
                    {job.lastStatus === 'running' ? 'Running...' : 'Run now'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost danger"
                    onClick={() => props.onDelete(job.id)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </aside>
  );
}
