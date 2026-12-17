import type { FunctionalTestOracleConfig } from '../../../src/types/domain.js';

export const MODEL_PRESETS = [
  { identifier: 'qwen2.5-coder:7b', label: 'Qwen2.5-Coder 7B' },
  { identifier: 'deepseek-coder:6.7b', label: 'DeepSeek Coder 6.7B' },
  { identifier: 'codellama:7b', label: 'Code Llama 7B' }
] as const;
export const RUNTIME_PROFILES = {
  PYTHON_PYTEST: { label: 'Python / pytest', runLabel: 'Python + pytest', language: 'Python' },
  TYPESCRIPT_JEST: { label: 'TypeScript / Jest', runLabel: 'TypeScript + Jest', language: 'TypeScript' },
  JAVA_JUNIT: { label: 'Java / Maven / JUnit 5', runLabel: 'Java / Maven / JUnit 5', language: 'Java' }
} as const;

export const SELECTABLE_RUNTIME_PROFILES = ['PYTHON_PYTEST', 'JAVA_JUNIT'] as const;
export type SelectableRuntimeProfile = typeof SELECTABLE_RUNTIME_PROFILES[number];

export function isRuntimeProfile(value: string): value is SelectableRuntimeProfile {
  return value === 'PYTHON_PYTEST' || value === 'JAVA_JUNIT';
}

export interface RuntimeSettings {
  readonly runtimeProfile: keyof typeof RUNTIME_PROFILES;
  readonly modelIdentifier: string;
  readonly apiBaseUrl: string;
  readonly seed: number;
  readonly temperature: number;
  readonly topP: number;
  readonly inferenceTimeoutMs: number;
}
export const DEFAULT_SETTINGS: RuntimeSettings = Object.freeze({
  runtimeProfile: 'PYTHON_PYTEST', modelIdentifier: 'qwen2.5-coder:7b',
  apiBaseUrl: 'http://127.0.0.1:11434/v1', seed: 42, temperature: 0, topP: 1, inferenceTimeoutMs: 120_000
});
export interface SettingsState {
  readonly applied: RuntimeSettings;
  readonly draft: RuntimeSettings | null;
  readonly error: string | null;
}
export type SettingsAction =
  | { readonly type: 'CANCEL' }
  | { readonly type: 'OPEN' | 'APPLY'; readonly locked: boolean }
  | { readonly type: 'SELECT_RUNTIME'; readonly runtimeProfile: RuntimeSettings['runtimeProfile']; readonly locked: boolean }
  | { readonly type: 'CHANGE'; readonly value: RuntimeSettings; readonly locked: boolean };
export function settingsError(value: RuntimeSettings): string | null {
  try {
    const url = new URL(value.apiBaseUrl);
    if (!['http:', 'https:'].includes(url.protocol) ||
        !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return 'Use a local HTTP/HTTPS model endpoint.';
  } catch {
    return 'Enter a valid local model endpoint.';
  }
  if (!MODEL_PRESETS.some((model) => model.identifier === value.modelIdentifier) ||
      !isRuntimeProfile(value.runtimeProfile)) return 'Select a supported runtime and model.';
  if (!Number.isInteger(value.seed) || value.seed < 0 || value.seed > 2147483647 ||
      !Number.isFinite(value.temperature) || value.temperature < 0 || value.temperature > 2 ||
      !Number.isFinite(value.topP) || value.topP <= 0 || value.topP > 1 ||
      !Number.isInteger(value.inferenceTimeoutMs) || value.inferenceTimeoutMs < 1000 ||
      value.inferenceTimeoutMs > 600000) return 'Check seed, temperature, top-p and inference timeout limits.';
  return null;
}
export function settingsReducer(state: SettingsState, action: SettingsAction): SettingsState {
  if (action.type === 'CANCEL') return { ...state, draft: null, error: null };
  if (action.locked) return { ...state, error: 'Configuration is locked during execution/finalization or archive replay.' };
  if (action.type === 'SELECT_RUNTIME') {
    const { runtimeProfile } = action;
    if (!isRuntimeProfile(runtimeProfile)) return { ...state, error: 'Select a supported runtime and model.' };
    return {
      ...state,
      applied: { ...state.applied, runtimeProfile },
      draft: state.draft ? { ...state.draft, runtimeProfile } : null
    };
  }
  if (action.type === 'OPEN') return { ...state, draft: { ...state.applied }, error: null };
  if (!state.draft) return state;
  if (action.type === 'CHANGE') return { ...state, draft: action.value, error: null };
  const error = settingsError(state.draft);
  return error ? { ...state, error } : { applied: { ...state.draft }, draft: null, error: null };
}
export function runtimeRequest(settings: RuntimeSettings, targets: readonly string[], tests: readonly string[]) {
  if (!isRuntimeProfile(settings.runtimeProfile)) {
    throw new TypeError('Only PYTHON_PYTEST and JAVA_JUNIT are supported experimental runtimes.');
  }
  const modelConfig = {
    apiBaseUrl: settings.apiBaseUrl, modelIdentifier: settings.modelIdentifier,
    seed: settings.seed, temperature: settings.temperature, topP: settings.topP,
    inferenceTimeoutMs: settings.inferenceTimeoutMs
  };
  if (settings.runtimeProfile !== 'PYTHON_PYTEST') return { runtimeProfile: settings.runtimeProfile, modelConfig };
  const envAllowList = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP'];
  const functionalTestOracleConfig: FunctionalTestOracleConfig = {
    command: 'python', args: ['-B', '-m', 'pytest', '--maxfail=5', '-q'],
    cwd: '.', timeoutMs: 30000, oracleFiles: [...tests], envAllowList,
    expectedExitPolicy: { passExitCodes: [0], failExitCodes: [1], executionErrorExitCodes: [2, 3, 4, 5] },
    allowImplicitDiscovery: false
  };
  return {
    runtimeProfile: settings.runtimeProfile, modelConfig,
    buildOracleConfig: { command: 'python', args: ['-B', '-m', 'py_compile', ...targets], cwd: '.', timeoutMs: 30000, envAllowList },
    functionalTestOracleConfig
  };
}
export const CREATE_HELP = 'CREATE = absent application target + pre-existing authoritative tests. Test files are protected.';
