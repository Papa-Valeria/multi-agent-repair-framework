import React from 'react';
import type { WorkbenchSessionState } from '../../../src/types/domain.js';

type FinalizationStatus = WorkbenchSessionState['finalizationStatus'];

interface Props {
  readonly canApprove: boolean;
  readonly canReject: boolean;
  readonly finalizationStatus: FinalizationStatus;
  readonly hasPendingHumanOverride: boolean;
  readonly isHumanAugmented: boolean;
  readonly onApprove: () => Promise<void>;
  readonly onReject: () => Promise<void>;
  readonly isFinalizing: boolean;
  readonly baselineTerminal?: boolean;
  readonly review?: boolean;
  readonly onBack?: () => void;
  readonly canApproveOverride?: boolean;
  readonly onApproveOverride?: () => Promise<void>;
  readonly overrideInProgress?: boolean;
}

export const ActionToolbar: React.FC<Props> = ({
  canApprove,
  canReject,
  finalizationStatus,
  hasPendingHumanOverride,
  isHumanAugmented,
  onApprove,
  onReject,
  isFinalizing,
  baselineTerminal = false,
  review = false,
  onBack,
  canApproveOverride = false,
  onApproveOverride,
  overrideInProgress = false
}) => {
  const isFinalized = finalizationStatus !== 'NOT_FINALIZED';
  const rejectDisabled = isFinalizing || isFinalized || !canReject;
  const approveDisabled = isFinalizing || isFinalized || !canApprove;

  const handleApproveClick =
    async (): Promise<void> => {
      if (approveDisabled) {
        return;
      }

      await onApprove();
    };

  const handleRejectClick =
    async (): Promise<void> => {
      if (rejectDisabled) {
        return;
      }

      await onReject();
    };

  if (review && finalizationStatus === 'APPROVED' && isHumanAugmented) {
    return <section className="human-review-actions" aria-label="Finalized run actions">
      <h2>Actions</h2><div><button type="button" className="primary-button"
        disabled={isFinalizing || !onBack} onClick={onBack}>Back to Workbench</button></div>
    </section>;
  }

  if (review && overrideInProgress && isFinalizing) {
    return <section className="human-review-actions" aria-label="Override request actions">
      <p>The existing combined verification and approval request is in progress. Cancel, back and editing are locked until it completes.</p>
      <div><button type="button" disabled>Cancel</button><button type="button" disabled>Back to edit</button></div>
    </section>;
  }

  if (review) {
    const overrideDisabled = isFinalizing || isFinalized || !hasPendingHumanOverride || !canApproveOverride || !onApproveOverride;
    return <section className="human-review-actions" aria-label="Review actions">
      <header><h2>Actions</h2><p>{onApproveOverride
        ? 'Use the existing combined workflow to verify and approve your override, or finalize the autonomous candidate.'
        : 'Approve the autonomous candidate or reject the run. Separate override verification is unavailable.'}</p></header>
      <div>
        <button type="button" disabled={isFinalizing || !onBack} onClick={onBack}>Cancel</button>
        <div>
          <button type="button" className="human-review-reject" disabled={rejectDisabled} onClick={handleRejectClick}>Reject run</button>
          <button type="button" className={onApproveOverride ? undefined : 'primary-button'} disabled={approveDisabled} onClick={handleApproveClick}>Approve autonomous</button>
          {onApproveOverride && <button type="button" className="primary-button" disabled={overrideDisabled}
            onClick={async () => { if (!overrideDisabled) await onApproveOverride(); }}>Verify and approve override</button>}
        </div>
      </div>
    </section>;
  }

  const candidateLabel =
    finalizationStatus === 'APPROVED'
      ? isHumanAugmented
        ? 'Sessione Human-Augmented'
        : 'Candidata autonoma approvata'
      : finalizationStatus === 'REJECTED'
        ? 'Sessione scartata'
        : hasPendingHumanOverride
          ? 'Human Override pendente'
          : 'Candidata autonoma';

  const candidateColor =
    finalizationStatus === 'REJECTED'
      ? '#b91c1c'
      : hasPendingHumanOverride &&
        finalizationStatus === 'NOT_FINALIZED'
        ? '#92400e'
        : isHumanAugmented &&
          finalizationStatus === 'APPROVED'
          ? '#7e22ce'
          : '#166534';

  const approveLabel =
    isFinalizing
      ? hasPendingHumanOverride
        ? 'Finalizzazione Human Override...'
        : 'Finalizzazione candidata autonoma...'
      : finalizationStatus === 'APPROVED'
        ? isHumanAugmented
          ? 'Human-Augmented approvata'
          : 'Candidata autonoma approvata'
        : finalizationStatus === 'REJECTED'
          ? 'Sessione scartata'
          : hasPendingHumanOverride
            ? 'Verifica e approva Human Override'
            : 'Approva candidata autonoma';

  const rejectLabel =
    isFinalizing
      ? 'Finalizzazione in corso...'
      : finalizationStatus === 'REJECTED'
        ? 'Sessione scartata'
        : finalizationStatus === 'APPROVED'
          ? isHumanAugmented
            ? 'Human-Augmented approvata'
            : 'Candidata autonoma approvata'
          : hasPendingHumanOverride
            ? 'Scarta override e ripristina'
            : 'Scarta candidata e ripristina';


  return (
    <div className={baselineTerminal ? 'terminal-human-actions' : undefined} style={{
      display: 'flex',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: '14px 0 0 0',
      borderTop: '1px solid var(--border, #e2e8f0)',
      marginTop: '16px',
      gap: '16px',
      flexWrap: 'wrap'
    }}>
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 4,
          minWidth: 0
        }}
      >
        <div
          style={{
            fontSize: '0.78rem',
            color: candidateColor,
            fontWeight: 700
          }}
        >
          {candidateLabel}
        </div>

        <div
          style={{
            fontSize: '0.8rem',
            color: 'var(--muted, #64748b)'
          }}
        >
          Presidio Human-in-the-Loop (HITL): nessuna modifica
          fluisce su <code>main</code> senza firma esplicita dello
          sviluppatore.
        </div>
      </div>

      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <button
          type="button"
          onClick={handleRejectClick}
          disabled={rejectDisabled}
          style={{
            background: 'var(--surface, #fff)',
            color: '#b91c1c',
            border: '1px solid #fecaca',
            padding: '8px 18px',
            borderRadius: '4px',
            cursor: rejectDisabled ? 'not-allowed' : 'pointer',
            opacity: rejectDisabled ? 0.5 : 1,
            fontSize: '0.85rem',
            fontWeight: 600
          }}
        >
          {rejectLabel}
        </button>
        <button
          type="button"
          onClick={handleApproveClick}
          disabled={approveDisabled}
          style={{
            background: 'var(--accent, #2563eb)',
            color: '#fff',
            border: 'none',
            padding: '8px 18px',
            borderRadius: '4px',
            cursor: !approveDisabled ? 'pointer' : 'not-allowed',
            fontSize: '0.85rem',
            fontWeight: 600
          }}
        >
          {approveLabel}
        </button>
      </div>
    </div>
  );
};
