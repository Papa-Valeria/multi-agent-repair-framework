import type { WorkspaceFile } from '../types.js';
import type { WorkbenchSessionState } from '../types.js';
import { workspacePathsEqual } from './workspacePath.js';

export interface HumanEditContext {
  readonly archived: boolean;
  readonly running: boolean;
  readonly finalizing: boolean;
  readonly session: WorkbenchSessionState | null;
  readonly selectedIteration: number;
}
export function humanReadOnlyReason(context: HumanEditContext): string | null {
  if (context.archived) return 'Archive/replay is read-only; it cannot finalize a live session.';
  if (context.running) return 'Execution is running.';
  if (context.finalizing) return 'HUMAN verification/finalization is running.';
  if (!context.session) return 'Run a task before editing a HUMAN candidate.';
  if (context.session.finalizationStatus !== 'NOT_FINALIZED') return 'This session is already finalized.';
  if (!['CONVERGED', 'UNRESOLVED', 'FAILED'].includes(context.session.autonomousStatus ?? context.session.status)) {
    return 'No terminal candidate eligible for HUMAN finalization.';
  }
  if (context.selectedIteration !== Math.max(1, context.session.iterations.length)) return 'Historical iterations are read-only; select the latest iteration.';
  return null;
}
export function updateHumanDrafts(
  current: Readonly<Record<string, string>>, file: WorkspaceFile, source: string
): Readonly<Record<string, string>> {
  if (file.role !== 'TARGET') return current;
  const next = { ...current };
  for (const key of Object.keys(next)) if (workspacePathsEqual(key, file.path)) delete next[key];
  if (source !== file.modifiedContent) next[file.path] = source;
  return next;
}
export function pendingHumanFiles(files: readonly WorkspaceFile[], drafts: Readonly<Record<string, string>>): readonly string[] {
  return files.filter((file) => file.role === 'TARGET' &&
    drafts[file.path] !== undefined && drafts[file.path] !== file.modifiedContent).map((file) => file.path);
}
