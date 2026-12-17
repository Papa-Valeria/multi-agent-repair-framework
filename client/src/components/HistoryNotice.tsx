import React from 'react';
import { historyState, type HistoryResult } from '../utils/history.js';

export function HistoryNotice({ loading, error, result }: {
  readonly loading: boolean; readonly error: string | null; readonly result: HistoryResult;
}): React.JSX.Element {
  const state = historyState(loading, error, result);
  return <div data-history-state={state} aria-live="polite">
    {state === 'LOADING' && <p>Loading stored runs...</p>}
    {state === 'ERROR' && <p role="alert">{error}</p>}
    {state === 'EMPTY' && <p>No stored runs match this selection.</p>}
    {state === 'AVAILABLE' && <p>{result.runs.length} stored runs available.</p>}
    {state === 'PARTIAL_WITH_ERRORS' && <details className="artifact-warning">
      <summary role="status">{result.errors.length} archived runs excluded from analytics <span>View details</span></summary>
      <p>{result.runs.length} valid runs available.</p>
      <ul>{result.errors.map((item, index) => <li key={`${item.file}-${index}`}>{item.file}: {item.message}</li>)}</ul>
    </details>}
  </div>;
}
