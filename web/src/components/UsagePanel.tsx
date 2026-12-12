import type { ContextUsage, PlanQuota } from '@astra/shared';
import { findActiveQuotaGroup, formatTokens } from './ControlStrip.js';

export interface UsagePanelProps {
  readonly tierName: string;
  readonly currentModel: string;
  readonly contextUsage: ContextUsage;
  readonly quota: PlanQuota | null;
  readonly refreshingQuota: boolean;
  onRefreshQuota(): void;
  onClose(): void;
}

function formatResetTime(iso: string): string {
  if (!iso || iso.startsWith('1970-01-01')) return 'Full / no active timer';
  const target = Date.parse(iso);
  if (Number.isNaN(target)) return iso;
  const diffMs = target - Date.now();
  if (diffMs <= 0) return 'Refreshing soon';
  const totalMin = Math.round(diffMs / 60_000);
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remH = hours % 24;
    return `Resets in ${days}d ${remH}h`;
  }
  if (hours > 0) return `Resets in ${hours}h ${mins}m`;
  return `Resets in ${mins}m`;
}

function barColorForRemaining(fraction: number): string {
  if (fraction <= 0.15) return '#f87171';
  if (fraction <= 0.35) return '#fbbf24';
  return '#34d399';
}

export function UsagePanel(props: UsagePanelProps) {
  const { contextUsage, quota } = props;
  const ctxPct =
    contextUsage.size > 0
      ? Math.min(100, (contextUsage.used / contextUsage.size) * 100)
      : 0;
  const ctxBarColor = ctxPct >= 80 ? '#f87171' : ctxPct >= 60 ? '#fbbf24' : '#a78bfa';
  const activeGroup = findActiveQuotaGroup(quota, props.currentModel);

  return (
    <aside className="dock-card" aria-label="Context and Plan Usage">
      <div className="drawer-header">
        <h2>Context &amp; Plan Usage</h2>
        <div className="drawer-header-actions">
          <button
            type="button"
            className="btn-secondary"
            disabled={props.refreshingQuota}
            onClick={props.onRefreshQuota}
          >
            {props.refreshingQuota ? 'Refreshing...' : 'Refresh'}
          </button>
          <button type="button" className="btn-ghost" onClick={props.onClose}>
            Close
          </button>
        </div>
      </div>

      <div className="drawer-body">
        <section className="usage-section">
          <div className="usage-head-row">
            <strong>Context Window</strong>
            <span className="usage-mono">
              {formatTokens(contextUsage.used)} / {formatTokens(contextUsage.size)} ({ctxPct.toFixed(1)}%)
            </span>
          </div>
          <div className="usage-bar-track">
            <div
              className="usage-bar-fill"
              style={{ width: `${Math.max(1.5, ctxPct).toFixed(1)}%`, backgroundColor: ctxBarColor }}
            />
          </div>

          <div className="usage-stat-grid">
            <div className="usage-stat-box">
              <span className="usage-stat-label">Cache Hit</span>
              <strong className="usage-stat-val">{contextUsage.cacheHitRate.toFixed(1)}%</strong>
            </div>
            <div className="usage-stat-box">
              <span className="usage-stat-label">Last Speed</span>
              <strong className="usage-stat-val">
                {contextUsage.outputTokensPerSec > 0 ? `${contextUsage.outputTokensPerSec} tok/s` : '--'}
              </strong>
            </div>
            <div className="usage-stat-box">
              <span className="usage-stat-label">Turns</span>
              <strong className="usage-stat-val">{contextUsage.turnCount}</strong>
            </div>
            <div className="usage-stat-box">
              <span className="usage-stat-label">Session Total</span>
              <strong className="usage-stat-val">{formatTokens(contextUsage.sessionTotalTokens)}</strong>
            </div>
          </div>

          <div className="usage-breakdown">
            <span>Last Input: {formatTokens(contextUsage.inputTokens)}</span>
            <span>Cached Read: {formatTokens(contextUsage.cachedReadTokens)}</span>
            <span>Thought: {formatTokens(contextUsage.thoughtTokens)}</span>
            <span>Output: {formatTokens(contextUsage.outputTokens)}</span>
          </div>
        </section>

        <section className="usage-section">
          <div className="usage-head-row">
            <strong>Plan Quota</strong>
            <span className="pill subtle">{props.tierName}</span>
          </div>

          {!quota ? (
            <p className="hint-text">Loading plan quota from agy CLI...</p>
          ) : !quota.available ? (
            <p className="hint-text">{quota.note ?? 'Plan quota unavailable.'}</p>
          ) : (
            <div className="quota-group-list">
              {quota.groups.map((group) => {
                const isActive = activeGroup?.name === group.name;
                return (
                  <div
                    key={group.name}
                    className={`quota-card ${isActive ? 'quota-card-active' : ''}`}
                  >
                    <div className="usage-head-row">
                      <strong>{group.name}</strong>
                      {isActive && <span className="pill cap-pill">Active</span>}
                    </div>
                    {group.description && <p className="quota-desc">{group.description}</p>}

                    {group.buckets.map((b) => {
                      const pct = Math.round(b.remainingFraction * 100);
                      return (
                        <div key={b.id} className="quota-bucket">
                          <div className="usage-head-row">
                            <span className="quota-bucket-label">{b.name}</span>
                            <span className="usage-mono">{pct}%</span>
                          </div>
                          <div className="usage-bar-track">
                            <div
                              className="usage-bar-fill"
                              style={{
                                width: `${pct}%`,
                                backgroundColor: barColorForRemaining(b.remainingFraction),
                              }}
                            />
                          </div>
                          <div className="quota-reset-line">{formatResetTime(b.resetTime)}</div>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
              <p className="hint-text">
                Updated {new Date(quota.fetchedAt).toLocaleTimeString()}
              </p>
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
