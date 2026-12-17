import type { RunSummary } from '../../../src/types/analytics.js';
import type { PersistedStoredRun } from '../../../src/types/storedRun.js';

export const API_BASE = 'http://localhost:3000/api';
export interface ArtifactError { readonly file: string; readonly message: string }
export interface HistoryResult { readonly runs: readonly RunSummary[]; readonly errors: readonly ArtifactError[] }
export type HistoryState = 'LOADING' | 'EMPTY' | 'AVAILABLE' | 'PARTIAL_WITH_ERRORS' | 'ERROR';
export function historyState(loading: boolean, error: string | null, result: HistoryResult): HistoryState {
  return loading ? 'LOADING' : error ? 'ERROR' : result.errors.length > 0 ? 'PARTIAL_WITH_ERRORS'
    : result.runs.length > 0 ? 'AVAILABLE' : 'EMPTY';
}
export async function fetchHistory(query = '', signal?: AbortSignal): Promise<HistoryResult> {
  const params = new URLSearchParams(query.replace(/^\?/, ''));
  params.set('diagnostics', 'true');
  const response = await fetch(`${API_BASE}/analytics/history?${params}`, signal ? { signal } : {});
  if (!response.ok) throw new Error(`Stored history could not be loaded (HTTP ${response.status}).`);
  const data = await response.json() as HistoryResult;
  if (!data || !Array.isArray(data.runs) || !Array.isArray(data.errors) ||
      !data.errors.every((item) => typeof item.file === 'string' && typeof item.message === 'string')) {
    throw new Error('Invalid history diagnostics response.');
  }
  return data;
}
export async function fetchStoredRun(runId: string): Promise<PersistedStoredRun> {
  const response = await fetch(`${API_BASE}/experiments/${encodeURIComponent(runId)}`);
  if (!response.ok) throw new Error(`Stored artifact could not be loaded (HTTP ${response.status}).`);
  return response.json() as Promise<PersistedStoredRun>;
}
