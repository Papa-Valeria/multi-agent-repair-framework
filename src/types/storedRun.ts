import type { StoredRun } from './analytics.js';
import type { StoredRunV5 } from './experimentV5.js';

export type PersistedStoredRun = StoredRun | StoredRunV5;
