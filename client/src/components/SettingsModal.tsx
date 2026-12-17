import React, { useEffect, useRef } from 'react';
import { ChevronDown, Coffee, Info, ListChecks, Monitor, Settings as SettingsIcon, X } from 'lucide-react';
import {
  MODEL_PRESETS, RUNTIME_PROFILES, SELECTABLE_RUNTIME_PROFILES, type RuntimeSettings
} from '../utils/runtimeSettings.js';

const selectableModels = MODEL_PRESETS.filter((model) => model.identifier !== 'deepseek-coder:6.7b');
const modelIcons: Partial<Record<string, string>> = {
  'qwen2.5-coder:7b': 't0-model-icon',
  'codellama:7b': 't0-codellama-icon'
};

export function ModelPresetOptions({ currentModel }: { readonly currentModel: string }): React.JSX.Element {
  return <>
    {selectableModels.map((model) => <option key={model.identifier} value={model.identifier}>{model.label}</option>)}
    {!selectableModels.some((model) => model.identifier === currentModel) &&
      <option value={currentModel} disabled>
        {MODEL_PRESETS.find((model) => model.identifier === currentModel)?.label ?? currentModel} (existing configuration)
      </option>}
  </>;
}

export function SettingsModal({ value, error, locked, onChange, onApply, onCancel }: {
  readonly value: RuntimeSettings;
  readonly error: string | null;
  readonly locked: boolean;
  readonly onChange: (value: RuntimeSettings) => void;
  readonly onApply: () => void;
  readonly onCancel: () => void;
}): React.JSX.Element {
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    dialog.current?.focus();
    return () => { if (previous instanceof HTMLElement) previous.focus(); };
  }, []);
  const runtimes = SELECTABLE_RUNTIME_PROFILES.map((identifier) => ({
    identifier,
    icon: identifier === 'PYTHON_PYTEST' ? 't0-python-icon' : '',
    description: identifier === 'PYTHON_PYTEST'
      ? 'Python environment with pytest.'
      : 'Backend-managed Maven and JUnit 5 for a canonical Java sandbox.'
  }));
  const models = [
    ...selectableModels.map((model) => ({ identifier: model.identifier, label: model.label, existing: false })),
    ...(!selectableModels.some((model) => model.identifier === value.modelIdentifier) ? [{
      identifier: value.modelIdentifier,
      label: MODEL_PRESETS.find((model) => model.identifier === value.modelIdentifier)?.label ?? value.modelIdentifier,
      existing: true
    }] : [])
  ];
  const modelLabel = models.find((model) => model.identifier === value.modelIdentifier)?.label ?? value.modelIdentifier;
  const python = value.runtimeProfile === 'PYTHON_PYTEST';
  const java = value.runtimeProfile === 'JAVA_JUNIT';
  const typescript = value.runtimeProfile === 'TYPESCRIPT_JEST';
  const number = (key: 'seed' | 'temperature' | 'topP' | 'inferenceTimeoutMs', label: string,
    min: number, max: number, step: number, help: string) => <label className="runtime-settings-field"><span>{label}</span>
    <input type="number" aria-label={label} required value={value[key]} min={min} max={max} step={step} disabled={locked}
      onChange={(event) => onChange({ ...value, [key]: Number(event.target.value) })} /><small>{help}</small></label>;
  return <div className="settings-backdrop runtime-settings-backdrop">
    <div role="dialog" aria-modal="true" aria-labelledby="runtime-settings-title" tabIndex={-1} ref={dialog}
      className="settings-modal runtime-settings-modal" onKeyDown={(event) => {
        if (event.key === 'Escape') { event.preventDefault(); onCancel(); }
        if (event.key === 'Tab') {
          const controls = dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), summary');
          const first = controls?.[0]; const last = controls?.[controls.length - 1];
          if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog.current)) {
            event.preventDefault(); last?.focus();
          } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
        }
      }}>
      <header className="runtime-settings-header"><SettingsIcon size={34} aria-hidden="true" /><div>
        <h2 id="runtime-settings-title">Settings</h2><p>Configure the environment and model parameters for new runs.</p>
      </div><button type="button" className="runtime-settings-close" aria-label="Close settings" onClick={onCancel}><X size={20} aria-hidden="true" /></button></header>
      <form onInvalidCapture={(event) => {
        if (!(event.target instanceof HTMLInputElement)) return;
        const advanced = event.target.closest<HTMLDetailsElement>('details.runtime-settings-advanced');
        if (advanced) advanced.open = true;
      }} onSubmit={(event) => { event.preventDefault(); if (!locked) onApply(); }}>
        <div className="runtime-settings-body"><div className="runtime-settings-configuration">
          <section aria-labelledby="settings-basic-title">
            <div className="runtime-settings-section-heading"><ListChecks size={22} aria-hidden="true" /><div>
              <h3 id="settings-basic-title">Basic configuration</h3><p>Select the runtime environment and shared Coder/Reviewer model.</p>
            </div></div>
            <fieldset className="runtime-settings-options"><legend>Runtime profile</legend><div className="runtime-settings-choice-grid">
              {runtimes.map((runtime) => <label className="runtime-settings-choice" data-selected={value.runtimeProfile === runtime.identifier} key={runtime.identifier}>
                <input type="radio" name="runtime-profile" aria-label={RUNTIME_PROFILES[runtime.identifier].label} value={runtime.identifier}
                  checked={value.runtimeProfile === runtime.identifier} disabled={locked}
                  onChange={() => onChange({ ...value, runtimeProfile: runtime.identifier })} />
                <span className={runtime.icon ? `runtime-settings-runtime-icon ${runtime.icon}` : 'runtime-settings-runtime-icon'} aria-hidden="true">
                  {runtime.identifier === 'JAVA_JUNIT' && <Coffee size={32} />}
                </span>
                <span className="runtime-settings-choice-text"><strong>{RUNTIME_PROFILES[runtime.identifier].label}</strong><small>{runtime.description}</small></span>
              </label>)}
            </div></fieldset>
            <fieldset className="runtime-settings-options"><legend>Model</legend><div className="runtime-settings-choice-grid">
              {models.map((model) => <label className="runtime-settings-choice runtime-settings-model" data-selected={value.modelIdentifier === model.identifier}
                data-unavailable={model.existing || undefined} key={model.identifier}>
                <input type="radio" name="model-preset" aria-label={model.label} value={model.identifier}
                  checked={value.modelIdentifier === model.identifier} disabled={locked || model.existing}
                  onChange={() => onChange({ ...value, modelIdentifier: model.identifier })} />
                {modelIcons[model.identifier] && <span className={`runtime-settings-provider-icon ${modelIcons[model.identifier]}`} aria-hidden="true" />}
                <span className="runtime-settings-choice-text"><strong>{model.label}</strong>
                  <small>{model.identifier}{model.existing && ' (existing configuration)'}</small></span>
              </label>)}
            </div></fieldset>
          </section>
          <details className="advanced-settings runtime-settings-advanced"><summary><ChevronDown size={20} aria-hidden="true" /><span>
            <strong>Advanced settings</strong><small>Configure model parameters and inference settings.</small>
          </span></summary><div className="advanced-grid">
            <label className="runtime-settings-field"><span>Endpoint</span><input aria-label="Endpoint" required type="url" disabled={locked} value={value.apiBaseUrl}
              onChange={(event) => onChange({ ...value, apiBaseUrl: event.target.value })} /><small>Base URL of the model endpoint.</small></label>
            {number('seed', 'Seed', 0, 2147483647, 1, 'Integer random seed.')}
            {number('temperature', 'Temperature', 0, 2, 0.01, 'Sampling temperature.')}
            {number('topP', 'Top-p', 0.01, 1, 0.01, 'Nucleus sampling.')}
            {number('inferenceTimeoutMs', 'Inference timeout (ms)', 1000, 600000, 1, 'Maximum time per model call, in milliseconds.')}
          </div></details>
        </div><aside className="runtime-settings-summary" aria-labelledby="settings-resolved-title">
          <div className="runtime-settings-section-heading"><Monitor size={22} aria-hidden="true" /><div>
            <h3 id="settings-resolved-title">Resolved environment</h3><p>Summary of the effective configuration.</p>
          </div></div>
          <div className="runtime-settings-resolved"><dl>
            <dt>Runtime</dt><dd className="runtime-settings-icon-value">{!java && <span className={`runtime-settings-resolved-icon ${python ? 't0-python-icon' : 't0-typescript-icon'}`} aria-hidden="true" />}
              <span>{RUNTIME_PROFILES[value.runtimeProfile].label}</span></dd>
            <dt>Model</dt><dd className="runtime-settings-icon-value">
              {modelIcons[value.modelIdentifier] && <span className={`runtime-settings-resolved-icon ${modelIcons[value.modelIdentifier]}`} aria-hidden="true" />}
              <span>{modelLabel}</span></dd><dt>Endpoint</dt><dd>{value.apiBaseUrl}</dd>
            <dt>Seed</dt><dd>{value.seed}</dd><dt>Temperature</dt><dd>{value.temperature}</dd><dt>Top-p</dt><dd>{value.topP}</dd>
            <dt>Inference timeout</dt><dd>{value.inferenceTimeoutMs.toLocaleString()} ms</dd>
          </dl><dl>
            <dt>Build</dt><dd>{python ? 'py_compile' : java ? 'Maven compile' : 'Local tsc --noEmit'}</dd>
            <dt>Test runner</dt><dd>{python ? 'pytest' : java ? 'JUnit 5 (Maven Surefire)' : 'Jest JSON'}</dd>
            <dt>Semgrep profile</dt><dd>{python ? 'Python profile' : java ? 'Java profile' : 'JS/TS profile'}</dd>
          </dl>
            <p className="runtime-settings-resolution-note">Exact effective commands and profiles are shown from the stored BE artifact after execution.</p>
            {typescript && <p className="runtime-settings-resolution-note">Historical TypeScript/Jest runtime configuration.</p>}
            <p className="runtime-settings-resolution-note">REQUIRED gates: Build/Syntax, Semgrep, Functional Test. Gates cannot be disabled.</p>
          </div>
          <div className="runtime-settings-notice"><Info size={20} aria-hidden="true" /><p>These settings will be used for new runs.<small>They do not modify past experiments.</small></p></div>
        </aside></div>
        {error && <p role="alert" className="runtime-settings-error">{error}</p>}
        <footer className="button-row modal-footer runtime-settings-footer"><button type="button" onClick={onCancel}>Cancel</button><button type="submit" className="primary-button" disabled={locked}>Apply settings</button></footer>
      </form>
    </div>
  </div>;
}
