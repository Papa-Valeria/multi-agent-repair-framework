import React from 'react';
import type { AuthoritativePairingReport } from '../../../src/analytics/PairedAnalytics.js';

const differences = new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 });
export const formatPairedDifference = (value: number | null): string =>
  value === null ? 'Unavailable' : differences.format(value);

export function AuthoritativePairingDisplay({ report }: { readonly report: AuthoritativePairingReport }): React.JSX.Element {
  return <section aria-label="V5 authoritative paired analysis" className="surface" style={{ background: 'var(--surface, #fff)', border: '1px solid var(--border, #e2e8f0)', padding: 20 }}>
    <h3>V5 authoritative paired analysis</h3>
    <p>Intentionally shared Phase 13 identity only. Observed paired differences, not causal conclusions.</p>
    <p>V5 runs: {report.ledger.totalV5Runs} · Complete pairs: {report.ledger.completePairs} ·
      Incomplete groups: {report.ledger.states.BASELINE_ONLY.groups + report.ledger.states.MULTI_AGENT_ONLY.groups} ·
      Duplicate groups: {report.ledger.states.DUPLICATE_TREATMENT.groups} ·
      Identity mismatches: {report.ledger.states.IDENTITY_MISMATCH.groups} ·
      Non-comparable pairs: {report.ledger.nonComparablePairs}</p>
    <p>Paired autonomous denominator: {report.autonomous.denominator} · Excluded groups: {report.autonomous.excluded}</p>
    <p>{Object.entries(report.autonomous.counts).map(([outcome, count]) => `${outcome}: ${count}`).join(' · ')}</p>
    <div style={{ overflowX: 'auto' }}><table style={{ width: '100%', textAlign: 'left' }}>
      <thead><tr><th>Metric</th><th>Observed paired mean difference (M − B)</th><th>Paired denominator</th><th>Excluded</th></tr></thead>
      <tbody>{report.numeric.map((metric) => <tr key={metric.metric}>
        <td>{metric.metric}</td><td>{formatPairedDifference(metric.meanDelta)}</td>
        <td>{metric.denominator}</td><td>{metric.excluded}</td>
      </tr>)}</tbody>
    </table></div>
    <details><summary>Pair identity / block / treatment-order ledger</summary>
      <ul>{report.pairs.map((pair) => <li key={pair.authoritativePairKey} style={{ overflowWrap: 'anywhere' }}>
        {pair.authoritativePairKey}: {pair.completeness} · {pair.comparability} ·
        {pair.exclusionReasons.join(', ')} · {pair.members.map((member) =>
          `${member.mode} ${member.runId} order=${member.treatmentOrder}`).join('; ')}
      </li>)}</ul>
      <p>Oracle comparisons use the last autonomous semantic assessment; unavailable/error/blocked states are excluded, not failures.</p>
      <p>Build command outcomes and coverage categories are separate; no coverage score is computed.</p>
    </details>
  </section>;
}
