import type { PermissionRequest } from '@astra/shared';

export interface PermissionCardProps {
  readonly request: PermissionRequest;
  onSelect(optionId: string): void;
}

export function PermissionCard({ request, onSelect }: PermissionCardProps) {
  return (
    <div className="permission-card" role="alertdialog" aria-label={request.title}>
      <div className="permission-header">
        <span className="permission-badge">Approval Needed</span>
        <strong>{request.title}</strong>
      </div>
      <p className="permission-desc">{request.description}</p>
      <div className="permission-actions">
        {request.options.map((opt) => {
          const isDeny = (opt.kind ?? '').includes('reject') || /deny|cancel/i.test(opt.name);
          return (
            <button
              key={opt.optionId}
              type="button"
              className={isDeny ? 'btn-secondary' : 'btn-primary'}
              onClick={() => onSelect(opt.optionId)}
            >
              {opt.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}
