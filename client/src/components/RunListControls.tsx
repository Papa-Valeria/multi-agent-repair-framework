import React from 'react';
import type { RunSummary } from '../../../src/types/analytics.js';
import { RUNTIME_FILTER_OPTIONS, type RunListFilters, type RuntimeFilter } from '../utils/runList.js';

export function RuntimeFilterControl({ value, onChange }: {
  readonly value: RuntimeFilter;
  readonly onChange: (value: RuntimeFilter) => void;
}): React.JSX.Element {
  return <label>Runtime<select aria-label="Runtime" value={value}
    onChange={(event) => {
      const selected = RUNTIME_FILTER_OPTIONS.find((option) => option.value === event.target.value);
      if (selected) onChange(selected.value);
    }}>
    {RUNTIME_FILTER_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
  </select></label>;
}

export function RunListControls({ runs, value, onChange }: {
  readonly runs: readonly RunSummary[]; readonly value: RunListFilters; readonly onChange: (value: RunListFilters) => void;
}): React.JSX.Element {
  return <div className="run-filters">
    <label className="search-field">Search task / run ID<input type="search" value={value.search} placeholder="Find a run..."
      onChange={(event) => onChange({ ...value, search: event.target.value })} /></label>
    <label>Status<select value={value.status} onChange={(event) => onChange({ ...value, status: event.target.value })}>
      <option value="ALL">All statuses</option>{[...new Set(runs.map((run) => run.metadata.autonomousStatus))].sort().map((status) =>
        <option key={status} value={status}>{status}</option>)}</select></label>
    <label>Mode<select value={value.mode} onChange={(event) => onChange({ ...value, mode: event.target.value })}>
      <option value="ALL">All modes</option><option value="BASELINE">Baseline</option><option value="MULTI_AGENT">Multi-Agent</option></select></label>
    <RuntimeFilterControl value={value.runtime} onChange={(runtime) => onChange({ ...value, runtime })} />
    <label>Model<select value={value.model} onChange={(event) => onChange({ ...value, model: event.target.value })}>
      <option value="ALL">All models</option>{[...new Set(runs.map((run) => run.metadata.modelName))].sort().map((model) =>
        <option key={model} value={model}>{model}</option>)}</select></label>
    <label>Date<select value={value.date} onChange={(event) => onChange({ ...value,
      date: event.target.value === 'TODAY' ? 'TODAY' : event.target.value === '7' ? '7' : event.target.value === '30' ? '30' : 'ALL' })}>
      <option value="ALL">All time</option><option value="TODAY">Today</option><option value="7">Last 7 days</option><option value="30">Last 30 days</option></select></label>
    <label>Sort<select value={value.sort} onChange={(event) => onChange({ ...value,
      sort: event.target.value === 'OLDEST' ? 'OLDEST' : event.target.value === 'TASK' ? 'TASK' : event.target.value === 'STATUS' ? 'STATUS' : 'NEWEST' })}>
      <option value="NEWEST">Newest first</option><option value="OLDEST">Oldest first</option><option value="TASK">Task ID</option><option value="STATUS">Status</option></select></label>
  </div>;
}
