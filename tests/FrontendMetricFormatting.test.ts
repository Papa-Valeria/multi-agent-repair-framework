import { describe, expect, it } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { AnalyticsMetric, AnalyticsRunView } from '../src/types/analytics.js';
import { MetricDisplay } from '../client/src/components/MetricDisplay.js';
import {
  autonomousLabel, formatBoolean, formatComparability, formatDuration, formatNumber, formatRate,
  formatTokens, metricPresentation, metricSupport, oracleLabel
} from '../client/src/utils/semanticDisplay.js';

const exclusions = { UNAVAILABLE: 0, NOT_COMPARABLE: 0, LEGACY_UNKNOWN: 0, INVALID_FOR_METRIC: 0, NOT_ELIGIBLE: 0 };
const measured = (overrides: Partial<AnalyticsMetric> = {}): AnalyticsMetric => ({
  population: 10, included: 10, excluded: 0, numerator: 4, denominator: 10, value: 40, exclusions, ...overrides
});

describe('Frontend semantic formatters consume the frozen analytics value', () => {
  it.each(([
    ['number', formatNumber, '0', '12.5'],
    ['rate', formatRate, '0%', '12.5%'],
    ['duration', formatDuration, '0 ms', '12.5 ms'],
    ['tokens', formatTokens, '0 tokens', '12.5 tokens']
  ] as const).map(([label, formatter, zero, positive]) => ({ label, formatter, zero, positive })))(
    '$label preserves a positive observed value', ({ formatter, positive }) => {
    expect(formatter(12.5)).toBe(positive);
  });
  it.each(([
    ['number', formatNumber, '0'], ['rate', formatRate, '0%'],
    ['duration', formatDuration, '0 ms'], ['tokens', formatTokens, '0 tokens']
  ] as const).map(([label, formatter, zero]) => ({ label, formatter, zero })))('$label preserves observed zero', ({ formatter, zero }) => {
    expect(formatter(0)).toBe(zero);
  });
  it.each([null, undefined, NaN, Infinity, -Infinity, -1])('does not render invalid/missing number %s', (value) => {
    for (const formatter of [formatNumber, formatRate, formatDuration, formatTokens]) {
      expect(formatter(value)).toBe('Unavailable');
    }
  });
  it('converts milliseconds to display seconds only, without deriving a duration', () => {
    expect(formatDuration(1500)).toBe('1.50 s');
  });
  it('uses the same percentage rounding everywhere', () => {
    expect(formatRate(87.5)).toBe('87.5%');
    expect(formatRate(87.54)).toBe('87.5%');
  });
  it.each([true, false, null, undefined])('preserves boolean availability %s', (value) => {
    expect(formatBoolean(value)).toBe(value === true ? 'Yes' : value === false ? 'No' : 'Unavailable');
  });
  it('distinguishes unknown human provenance from an observed false', () => {
    expect(formatBoolean(null, 'Unknown')).toBe('Unknown');
    expect(formatBoolean(false, 'Unknown')).toBe('No');
  });
  it.each(['PASS', 'FAIL', 'NOT_AVAILABLE', 'EXECUTION_ERROR', 'BLOCKED'] as const)(
    'preserves Oracle state %s as text', (status) => {
      expect(oracleLabel(status)).toContain(status);
    });
  it('keeps all five Oracle states textually distinct', () => {
    expect(new Set([oracleLabel('PASS'), oracleLabel('FAIL'), oracleLabel('NOT_AVAILABLE'),
      oracleLabel('EXECUTION_ERROR'), oracleLabel('BLOCKED')]).size).toBe(5);
  });
  it('does not invent an Oracle failure when there is no result', () => {
    expect(oracleLabel(null)).toBe('Not observed — no Oracle result');
  });
  it.each<AnalyticsRunView['comparability']>(['COMPARABLE', 'NOT_COMPARABLE', 'UNKNOWN'])(
    'keeps comparability %s distinct', (state) => {
      expect(formatComparability(state)).toContain(state);
    });
  it('does not classify unknown comparability as not comparable', () => {
    expect(formatComparability(undefined)).toBe('UNKNOWN — Comparability unknown');
  });
  it.each(([
    ['CONVERGED', 'Succeeded'], ['UNRESOLVED', 'Unresolved'], ['FAILED', 'Failed'],
    ['INFRASTRUCTURE_ERROR', 'Infrastructure error']
  ] as const).map(([status, label]) => ({ status, label })))('labels autonomous outcome $status without using finalization', ({ status, label }) => {
    expect(autonomousLabel(status)).toBe(`Autonomous: ${label}${status === 'CONVERGED' ? ' (CONVERGED)' : ''}`);
  });
  it('shows no outcome as not observed rather than success', () => {
    expect(autonomousLabel(null)).toBe('Autonomous: Not observed');
  });
  it.each(([
    ['UNAVAILABLE', 'UNAVAILABLE'], ['NOT_COMPARABLE', 'NOT_COMPARABLE'],
    ['LEGACY_UNKNOWN', 'UNKNOWN'], ['NOT_ELIGIBLE', 'EXCLUDED'], ['INVALID_FOR_METRIC', 'UNAVAILABLE']
  ] as const).map(([reason, state]) => ({ reason, state })))('preserves exclusion $reason in presentation', ({ reason, state }) => {
    const metric = measured({ included: 0, excluded: 10, numerator: 0, denominator: 0, value: null,
      exclusions: { ...exclusions, [reason]: 10 } });
    expect(metricPresentation(metric).state).toBe(state);
    expect(metricSupport(metric)).toContain(`${reason}: 10`);
  });
  it('distinguishes an empty population from no eligible observations', () => {
    expect(metricPresentation(measured({ population: 0, included: 0, denominator: 0, value: null })).absence).toBe('No observations');
    expect(metricPresentation(undefined).state).toBe('UNKNOWN');
  });
  it('renders frozen success 4/10 as 40% with numerator and denominator inspectable', () => {
    const markup = renderToStaticMarkup(React.createElement(MetricDisplay, { label: 'Autonomous success', metric: measured(), unit: 'rate' }));
    expect(markup).toContain('40%');
    expect(markup).toContain('Numerator: 4; denominator: 10');
    expect(markup).toContain('Observed: 10 / 10');
  });
  it('renders zero successes over an observed denominator as zero percent', () => {
    const markup = renderToStaticMarkup(React.createElement(MetricDisplay, {
      label: 'Autonomous success', metric: measured({ numerator: 0, value: 0 }), unit: 'rate'
    }));
    expect(markup).toContain('0%');
    expect(markup).toContain('data-state="AVAILABLE"');
  });
  it('never renders a zero denominator as zero percent', () => {
    const markup = renderToStaticMarkup(React.createElement(MetricDisplay, {
      label: 'Autonomous success', metric: measured({ included: 0, denominator: 0, value: null }), unit: 'rate'
    }));
    expect(markup).toContain('Unavailable');
    expect(markup).not.toContain('0%');
  });
  it('does not recompute the supplied rate from numerator and denominator', () => {
    const markup = renderToStaticMarkup(React.createElement(MetricDisplay, {
      label: 'Frozen supplied rate', metric: measured({ value: 37.5 }), unit: 'rate'
    }));
    expect(markup).toContain('37.5%');
    expect(markup).not.toContain('40%');
  });
  it('does not recompute the supplied average from numerator and denominator', () => {
    const markup = renderToStaticMarkup(React.createElement(MetricDisplay, {
      label: 'Frozen supplied average', metric: measured({ value: 183 }), unit: 'duration'
    }));
    expect(markup).toContain('183 ms');
    expect(markup).not.toContain('0.4 ms');
  });
  it('keeps a long unavailable label accessible and wrapping without losing meaning', () => {
    const markup = renderToStaticMarkup(React.createElement(MetricDisplay, {
      label: 'Oracle duration', metric: undefined, unit: 'duration'
    }));
    expect(markup).toContain('aria-label="Oracle duration: Unknown');
    expect(markup).toContain('overflow-wrap:anywhere');
    expect(markup).not.toMatch(/NaN|Infinity|undefined|>null</);
  });
  it('does not mutate the frozen metric or change repeated rendering', () => {
    const metric = Object.freeze(measured({ exclusions: Object.freeze({ ...exclusions }) }));
    const before = JSON.stringify(metric);
    const render = () => renderToStaticMarkup(React.createElement(MetricDisplay, { label: 'Observed', metric }));
    expect(render()).toBe(render());
    expect(JSON.stringify(metric)).toBe(before);
  });
});
