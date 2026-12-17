import type { AnalyticsRuntime, RunSummary } from '../../../src/types/analytics.js';

export type RuntimeFilter = 'ALL' | AnalyticsRuntime;
export const RUNTIME_FILTER_OPTIONS: readonly { readonly value: RuntimeFilter; readonly label: string }[] = [
  { value: 'ALL', label: 'All runtimes (including unknown/legacy)' },
  { value: 'PYTHON_PYTEST', label: 'Python / pytest' },
  { value: 'JAVA_JUNIT', label: 'Java / Maven / JUnit 5' },
  { value: 'UNKNOWN', label: 'Unknown / legacy' }
];
export function runtimeLabel(runtime: AnalyticsRuntime | undefined): string {
  if (runtime === 'PYTHON_PYTEST') return 'Python / pytest';
  if (runtime === 'JAVA_JUNIT') return 'Java / Maven / JUnit 5';
  return 'Unknown / legacy';
}

export interface RunListFilters {
  readonly search: string;
  readonly status: string;
  readonly mode: string;
  readonly model: string;
  readonly runtime: RuntimeFilter;
  readonly date: 'ALL' | 'TODAY' | '7' | '30';
  readonly sort: 'NEWEST' | 'OLDEST' | 'TASK' | 'STATUS';
}
export const DEFAULT_RUN_FILTERS: RunListFilters = {
  search: '', status: 'ALL', mode: 'ALL', model: 'ALL', runtime: 'ALL', date: 'ALL', sort: 'NEWEST'
};
export function visibleRuns(runs: readonly RunSummary[], filters: RunListFilters, now = new Date()): RunSummary[] {
  const search = filters.search.trim().toLowerCase();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const start = filters.date === 'TODAY' ? today : now.getTime() - Number(filters.date) * 86400000;
  return runs.filter((summary) => {
    const { metadata: run } = summary;
    const time = Date.parse(run.timestamp);
    return (!search || `${run.taskId} ${run.runId}`.toLowerCase().includes(search)) &&
      (filters.status === 'ALL' || run.autonomousStatus === filters.status) &&
      (filters.mode === 'ALL' || run.mode === filters.mode) &&
      (filters.model === 'ALL' || run.modelName === filters.model) &&
      (filters.runtime === 'ALL' || (summary.runtime ?? 'UNKNOWN') === filters.runtime) &&
      (filters.date === 'ALL' || (Number.isFinite(time) && time >= start &&
        time <= (filters.date === 'TODAY' ? new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - 1 : now.getTime())));
  }).sort((left, right) => {
    if (filters.sort === 'TASK') return left.metadata.taskId.localeCompare(right.metadata.taskId) ||
      right.metadata.timestamp.localeCompare(left.metadata.timestamp);
    if (filters.sort === 'STATUS') return left.metadata.autonomousStatus.localeCompare(right.metadata.autonomousStatus) ||
      right.metadata.timestamp.localeCompare(left.metadata.timestamp);
    const chronological = Date.parse(left.metadata.timestamp) - Date.parse(right.metadata.timestamp);
    const difference = Number.isFinite(chronological) ? chronological : left.metadata.timestamp.localeCompare(right.metadata.timestamp);
    return filters.sort === 'OLDEST' ? difference : -difference;
  });
}
