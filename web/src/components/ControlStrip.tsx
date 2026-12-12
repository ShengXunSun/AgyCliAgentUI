import type { ContextUsage, ModelOption, PlanQuota } from '@astra/shared';

export interface ControlStripProps {
  readonly currentModel: string;
  readonly models: readonly ModelOption[];
  readonly currentThoughtLevel: string;
  readonly thoughtLevels: readonly ModelOption[];
  readonly contextUsage: ContextUsage;
  readonly quota: PlanQuota | null;
  readonly glassOpacity: number;
  readonly usageOpen: boolean;
  onSetModel(model: string): void;
  onSetThoughtLevel(level: string): void;
  onOpenUsage(): void;
}

export function formatTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function findActiveQuotaGroup(quota: PlanQuota | null, currentModel: string) {
  if (!quota || !quota.available || quota.groups.length === 0) return null;
  const isThirdParty = /claude|gpt/i.test(currentModel);
  const match = quota.groups.find((g) =>
    isThirdParty ? /claude|gpt/i.test(g.name) : /gemini/i.test(g.name),
  );
  return match ?? quota.groups[0] ?? null;
}

function ProgressRing({ fraction, color }: { readonly fraction: number; readonly color: string }) {
  const clamped = Math.max(0, Math.min(1, fraction));
  const r = 5.5;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - clamped);

  return (
    <svg className="mini-ring" viewBox="0 0 16 16" aria-hidden="true">
      <circle className="mini-ring-track" cx="8" cy="8" r={r} />
      <circle
        className="mini-ring-fill"
        cx="8"
        cy="8"
        r={r}
        stroke={color}
        strokeDasharray={circ}
        strokeDashoffset={offset}
      />
    </svg>
  );
}

export function ControlStrip(props: ControlStripProps) {
  const ctxFrac =
    props.contextUsage.size > 0
      ? Math.min(1, props.contextUsage.used / props.contextUsage.size)
      : 0;
  const ctxPct = Math.round(ctxFrac * 100);
  const ctxColor = ctxPct >= 80 ? '#f87171' : ctxPct >= 60 ? '#fbbf24' : '#a78bfa';

  const activeGroup = findActiveQuotaGroup(props.quota, props.currentModel);
  const bucket5h = activeGroup?.buckets.find((b) => b.window === '5h');
  const bucketWk = activeGroup?.buckets.find((b) => b.window === 'weekly');
  const primaryFrac = bucket5h?.remainingFraction ?? bucketWk?.remainingFraction ?? 1;
  const quotaColor =
    primaryFrac <= 0.15 ? '#f87171' : primaryFrac <= 0.35 ? '#fbbf24' : '#34d399';

  return (
    <div
      className="control-strip"
      style={{
        backgroundColor: `rgba(12, 16, 34, ${Math.min(0.9, props.glassOpacity + 0.08).toFixed(2)})`,
      }}
    >
      <div className="control-strip-selectors">
        <select
          className="compact-select"
          aria-label="Model"
          value={props.currentModel}
          onChange={(e) => props.onSetModel(e.target.value)}
        >
          {props.models.length === 0 ? (
            <option value={props.currentModel}>{props.currentModel}</option>
          ) : (
            props.models.map((m) => (
              <option key={m.value} value={m.value}>
                {m.name}
              </option>
            ))
          )}
        </select>

        <select
          className="compact-select thinking-select"
          aria-label="Thinking level"
          value={props.currentThoughtLevel}
          onChange={(e) => props.onSetThoughtLevel(e.target.value)}
        >
          {props.thoughtLevels.length === 0 ? (
            <option value={props.currentThoughtLevel}>Think: {props.currentThoughtLevel}</option>
          ) : (
            props.thoughtLevels.map((t) => (
              <option key={t.value} value={t.value}>
                Think: {t.name}
              </option>
            ))
          )}
        </select>
      </div>

      <div className="control-strip-meters">
        <button
          type="button"
          className={`meter-pill ${props.usageOpen ? 'active' : ''}`}
          onClick={props.onOpenUsage}
          title="View context window and token breakdown"
        >
          <ProgressRing fraction={ctxFrac} color={ctxColor} />
          <span>
            ctx {formatTokens(props.contextUsage.used)}/{formatTokens(props.contextUsage.size)} (
            {ctxPct}%)
          </span>
        </button>

        <button
          type="button"
          className={`meter-pill ${props.usageOpen ? 'active' : ''}`}
          onClick={props.onOpenUsage}
          title="View plan quota limits and reset timers"
        >
          <ProgressRing fraction={primaryFrac} color={quotaColor} />
          {activeGroup ? (
            <span>
              {bucket5h ? `5h ${Math.round(bucket5h.remainingFraction * 100)}%` : ''}
              {bucket5h && bucketWk ? ' · ' : ''}
              {bucketWk ? `wk ${Math.round(bucketWk.remainingFraction * 100)}%` : ''}
            </span>
          ) : (
            <span>Quota</span>
          )}
        </button>
      </div>
    </div>
  );
}
