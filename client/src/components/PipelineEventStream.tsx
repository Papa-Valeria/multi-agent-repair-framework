import React from 'react';
import { ChevronDown } from 'lucide-react';

interface PipelineEventStreamProps {
  readonly logs: readonly string[];
  readonly isRunning: boolean;
  readonly baselineRunning?: boolean;
  readonly baselineTerminal?: boolean;
}

export const PipelineEventStream: React.FC<PipelineEventStreamProps> = ({ logs, isRunning, baselineRunning = false, baselineTerminal = false }) => {
  if (logs.length === 0 && !isRunning && !baselineTerminal) {
    return null;
  }

  return (
    <details
      className={baselineRunning ? 'baseline-log-card' : baselineTerminal ? 'terminal-log-card' : undefined}
      open={isRunning || baselineTerminal}
      style={{
        background: 'var(--surface, #fff)',
        border: '1px solid var(--border, #e2e8f0)',
        borderRadius: 10,
        overflow: 'hidden'
      }}
    >
      <summary
        style={{
          padding: '10px 14px',
          fontSize: '0.78rem',
          color: 'var(--muted, #64748b)',
          cursor: 'pointer',
          fontWeight: 700,
          borderBottom: isRunning
            ? '1px solid var(--border, #e2e8f0)'
            : undefined
        }}
      >
        {baselineRunning || baselineTerminal ? <><svg className="baseline-log-icon" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
          <rect x="2" y="2" width="20" height="20" rx="2" fill="currentColor" />
          <path d="m7 7 3 3-3 3m5 2h5" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
          <span><strong>Execution log <em>({baselineTerminal ? 'last events' : 'live'})</em></strong><small>{baselineTerminal ? 'Recorded events from this execution.' : 'Recent events from the running execution.'}</small></span>
          {!baselineTerminal && <span className="baseline-log-status"><i />Live<ChevronDown size={13} aria-hidden="true" /></span>}</>
          : <>Pipeline Event Stream{isRunning ? ' - LIVE' : ''}{logs.length > 0 ? ` (${logs.length})` : ''}</>}
      </summary>

      <div
        className={baselineRunning ? 'baseline-log-rows' : baselineTerminal ? 'terminal-log-rows' : undefined}
        style={{
          maxHeight: 180,
          overflowY: 'auto',
          padding: '8px 12px',
          background: '#f8fafc',
          fontSize: '0.72rem',
          fontFamily: 'monospace'
        }}
      >
        {logs.length === 0 ? (
          <div style={{ color: '#777' }}>
            In attesa di eventi...
          </div>
        ) : (
          logs.map((log, idx) => {
            const isFsm = log.startsWith('[FSM]');
            const isOracle = log.startsWith('[Oracle]');
            const isInfrastructure = log.startsWith('[Infrastructure]');
            const isExecution = log.startsWith('[Execution]');
            const logColor =
              isInfrastructure || isExecution
                ? '#b91c1c'
                : isOracle
                  ? '#166534'
                  : isFsm
                    ? '#1d4ed8'
                    : '#475569';

            return (
              <div
                key={`${idx}-${log}`}
                style={{
                  padding: '2px 0',
                  color: logColor,
                  whiteSpace: 'pre-wrap',
                  overflowWrap: 'anywhere'
                }}
              >
                {log}
              </div>
            );
          })
        )}
      </div>
    </details>
  );
};
