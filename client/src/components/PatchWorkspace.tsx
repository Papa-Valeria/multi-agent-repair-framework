import React from 'react';
import { InteractiveDiffViewer } from './InteractiveDiffViewer.js';
import type { SastFinding, WorkspaceFile } from '../types.js';
import {
  canonicalizeWorkspacePath,
  workspacePathsEqual
} from '../utils/workspacePath.js';

interface PatchWorkspaceProps {
  readonly targetFile: string;
  readonly files: readonly WorkspaceFile[];
  readonly selectedFilePath: string;
  readonly fallbackOriginalCode: string;
  readonly fallbackModifiedCode: string;
  readonly selectedDraft: string | undefined;
  readonly dirtyFilePaths: ReadonlySet<string>;
  readonly findings: readonly SastFinding[];
  readonly readOnly: boolean;
  readonly compact?: boolean;
  readonly humanReview?: boolean;
  readonly reviewEditing?: boolean;
  readonly reviewVerifying?: boolean;
  readonly reviewFinalized?: boolean;
  readonly onStartOverride?: () => void;
  readonly onResetOverride?: () => void;
  readonly readOnlyReason?: string | null;
  readonly isSelectedFileEdited: boolean;
  readonly onSelectFile: (filePath: string) => void;
  readonly onOverrideChange: (filePath: string, updatedSource: string) => void;
}

export const PatchWorkspace: React.FC<PatchWorkspaceProps> = ({
  targetFile,
  files,
  selectedFilePath,
  fallbackOriginalCode,
  fallbackModifiedCode,
  selectedDraft,
  dirtyFilePaths,
  findings,
  readOnly,
  compact = false,
  humanReview = false,
  reviewEditing = false,
  reviewVerifying = false,
  reviewFinalized = false,
  onStartOverride,
  onResetOverride,
  readOnlyReason,
  isSelectedFileEdited,
  onSelectFile,
  onOverrideChange
}) => {
  const hasWorkspaceFiles = files.length > 0;
  const canonicalSelectedPath = canonicalizeWorkspacePath(selectedFilePath || targetFile);
  const canonicalDirtyFilePaths = new Set(Array.from(dirtyFilePaths, canonicalizeWorkspacePath));
  const selectedFile = files.find((file) => workspacePathsEqual(file.path, canonicalSelectedPath));
  const selectedStatus = selectedFile?.status;
  const reason = readOnlyReason ?? (readOnly || reviewFinalized ? 'This view is read-only.'
    : selectedFile?.role === 'TEST' ? 'Authoritative test files are protected.'
    : !selectedFile ? 'Select an eligible target file.' : null);
  const selectedFileReadOnly = reason !== null;
  const displayedFilePath =
    hasWorkspaceFiles
      ? selectedFile?.path ?? ''
      : selectedFilePath || targetFile;

  const displayedOriginalCode =
    hasWorkspaceFiles
      ? selectedFile?.originalContent ?? ''
      : fallbackOriginalCode;

  const displayedModifiedCode =
    hasWorkspaceFiles
      ? selectedFile
        ? selectedDraft ??
        selectedFile.modifiedContent
        : ''
      : fallbackModifiedCode;

  const selectedFindings = findings.filter((finding) => workspacePathsEqual(
    finding.path,
    canonicalSelectedPath
  )
  );

  const candidateCode = selectedFile?.modifiedContent ?? fallbackModifiedCode;
  const candidateMetrics = React.useMemo(
    () => humanReview ? reviewSourceMetrics(displayedOriginalCode, candidateCode) : null,
    [humanReview, displayedOriginalCode, candidateCode]
  );
  const draftMetrics = React.useMemo(
    () => humanReview && selectedDraft !== undefined ? reviewSourceMetrics(reviewEditing ? candidateCode : displayedOriginalCode, selectedDraft) : null,
    [humanReview, reviewEditing, candidateCode, displayedOriginalCode, selectedDraft]
  );

  if (humanReview) {
    const targetFiles = files.filter((file) => file.role === 'TARGET');
    return <section className="human-review-viewer" aria-label={reviewFinalized ? 'Patch comparison' : reviewVerifying ? 'Patch being verified' : reviewEditing ? 'Patch editor' : 'Patch viewer'}>
      <header className="human-review-card-heading">
        <div><h2>{reviewFinalized ? 'Patch comparison' : reviewVerifying ? 'Patch being verified' : reviewEditing ? 'Patch editor' : 'Patch viewer'}</h2><p>{reviewFinalized
          ? 'The autonomous candidate compared with the approved Human Override final patch.'
          : reviewVerifying
          ? 'The submitted override is read-only until verification and approval complete.'
          : reviewEditing
          ? 'Edit the candidate patch for target files. Only target files can be modified.'
          : 'Compare the autonomous candidate with your edits. Only target files can be modified.'}</p></div>
      </header>
      <div className="human-review-file-bar">
        <label htmlFor="human-review-file">Target file</label>
        <select id="human-review-file" value={displayedFilePath} onChange={(event) => onSelectFile(event.target.value)}>
          {targetFiles.map((file) => <option key={file.path} value={file.path}>{file.path}</option>)}
        </select>
        {selectedStatus && <span className="human-review-file-status">{reviewEditing && selectedDraft !== undefined && selectedFile && selectedStatus !== 'NEW'
          ? selectedDraft === selectedFile.originalContent ? 'UNCHANGED' : 'MODIFIED'
          : selectedStatus}</span>}
        {reviewEditing && !reviewVerifying && !reviewFinalized && selectedDraft !== undefined && <button type="button"
          disabled={selectedFileReadOnly || !onResetOverride} onClick={onResetOverride}>Reset to candidate</button>}
      </div>
      {reviewEditing && selectedDraft !== undefined ? <section className="human-review-source human-review-comparison" aria-label="Candidate and Human Override comparison">
        <header className="human-review-comparison-headings">
          <div><h3>Autonomous candidate (read-only)</h3><p>The model-generated candidate is preserved.</p></div>
          <div><h3>{reviewFinalized ? 'Approved Human Override (final, read-only)' : reviewVerifying ? 'Submitted override (read-only)' : `Your override ${selectedFileReadOnly ? '(read-only)' : '(editable)'}`}</h3><p>Changes are relative to the autonomous candidate.</p></div>
        </header>
        <InteractiveDiffViewer key={`edit:${displayedFilePath}`} filePath={displayedFilePath}
          originalCode={candidateCode} modifiedCode={displayedModifiedCode} findings={[]}
          readOnly={selectedFileReadOnly} compact={false} isEdited={canonicalDirtyFilePaths.has(canonicalSelectedPath)} onOverrideChange={onOverrideChange} />
        {draftMetrics && draftMetrics.changedLines !== null && <footer>
          <span>+{draftMetrics.insertions}</span><span>-{draftMetrics.deletions}</span>
          <span>{draftMetrics.changedLines} changed lines</span>
        </footer>}
      </section> : <>
      <section className="human-review-source" aria-label="Autonomous candidate (read-only)">
        <header><div><h3>Autonomous candidate (read-only)</h3><p>Original source compared with the autonomous candidate.</p></div><span>Read only</span></header>
        <InteractiveDiffViewer key={`candidate:${displayedFilePath}`} filePath={displayedFilePath}
          originalCode={displayedOriginalCode} modifiedCode={candidateCode} findings={selectedFindings}
          readOnly compact={false} isEdited={false} onOverrideChange={onOverrideChange} />
        {candidateMetrics?.changedLines !== null && candidateMetrics && <footer>
          <span>+{candidateMetrics.insertions}</span><span>-{candidateMetrics.deletions}</span>
          <span>{candidateMetrics.changedLines} changed lines</span>
        </footer>}
      </section>
      {selectedDraft === undefined ? <div className="human-review-start">
        <div><h3>No Human Override draft</h3><p>The autonomous candidate is unchanged. Create a draft to start editing.</p></div>
        <button type="button" disabled={selectedFileReadOnly || !onStartOverride} onClick={onStartOverride}>Edit a copy of the candidate</button>
      </div> : <section className="human-review-source" aria-label="Human Override draft">
        <header><div><h3>Your override {selectedFileReadOnly ? '(read-only)' : '(editable)'}</h3>
          <p>Draft changes do not modify the autonomous candidate.</p></div>
          <button type="button" disabled={selectedFileReadOnly || !onResetOverride} onClick={onResetOverride}>Reset to candidate</button>
        </header>
        <InteractiveDiffViewer key={`override:${displayedFilePath}`} filePath={displayedFilePath}
          originalCode={displayedOriginalCode} modifiedCode={displayedModifiedCode} findings={[]}
          readOnly={selectedFileReadOnly} compact={false} isEdited={isSelectedFileEdited} onOverrideChange={onOverrideChange} />
        {draftMetrics?.changedLines !== null && draftMetrics && <footer>
          <span>+{draftMetrics.insertions}</span><span>-{draftMetrics.deletions}</span>
          <span>{draftMetrics.changedLines} changed lines</span>
        </footer>}
      </section>}
      </>}
      {reason && <p role="status">{reason}</p>}
    </section>;
  }

  return (
    <section
      className="patch-workspace"
      style={{
        display: 'grid',
        gridTemplateColumns:
          files.length > 0
            ? '260px minmax(0, 1fr)'
            : '1fr',
        minHeight: 520,
        background: 'var(--surface, #fff)',
        border: '1px solid var(--border, #e2e8f0)',
        borderRadius: 10,
        overflow: 'hidden'
      }}
    >
      {files.length > 0 && (
        <aside
          style={{
            background: '#f8fafc',
            borderRight: '1px solid var(--border, #e2e8f0)',
            display: 'flex',
            flexDirection: 'column',
            minWidth: 0
          }}
        >
          <div
            style={{
              padding: '10px 12px',
              borderBottom: '1px solid var(--border, #e2e8f0)',
              color: 'var(--muted, #64748b)',
              fontSize: '0.72rem',
              fontWeight: 700,
              textTransform: 'uppercase',
              letterSpacing: '0.04em'
            }}
          >
            File del manifest ({files.length})
          </div>

          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              padding: 6,
              gap: 3,
              overflowY: 'auto'
            }}
          >
            {files.map((file) => {
              const canonicalFilePath = canonicalizeWorkspacePath(file.path);
              const selected = canonicalFilePath === canonicalSelectedPath;
              const dirty = canonicalDirtyFilePaths.has(canonicalFilePath);
              const statusColor = workspaceFileStatusColor(file.status);

              return (
                <button
                  key={file.path}
                  type="button"
                  onClick={() =>
                    onSelectFile(file.path)
                  }
                  style={{
                    width: '100%',
                    border: selected
                      ? '1px solid #bfdbfe'
                      : '1px solid transparent',
                    borderRadius: 3,
                    background: selected
                      ? 'var(--accent-soft, #eff5ff)'
                      : 'transparent',
                    color: 'var(--text, #1e293b)',
                    cursor: 'pointer',
                    padding: '8px 9px',
                    display: 'grid',
                    gridTemplateColumns:
                      '20px minmax(0, 1fr)',
                    gap: 7,
                    alignItems: 'center',
                    textAlign: 'left'
                  }}
                >
                  <span
                    style={{
                      color: statusColor,
                      fontFamily: 'monospace',
                      fontWeight: 800,
                      fontSize: '0.78rem'
                    }}
                  >
                    {file.status === 'NEW'
                      ? '+'
                      : file.status === 'MODIFIED'
                        ? 'M'
                        : '·'}
                  </span>

                  <span
                    style={{
                      display: 'block',
                      minWidth: 0
                    }}
                  >
                    <span
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        minWidth: 0
                      }}
                    >
                      <span
                        style={{
                          minWidth: 0,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                          fontFamily: 'monospace',
                          fontSize: '0.74rem'
                        }}
                        title={file.path}
                      >
                        {file.path}
                      </span>

                      {dirty && (
                        <span
                          aria-label="Human Override pendente"
                          title="Human Override pendente"
                          style={{
                            flexShrink: 0,
                            color: '#92400e',
                            fontSize: '0.72rem',
                            fontWeight: 800
                          }}
                        >
                          ●
                        </span>
                      )}
                    </span>

                    <span
                      style={{
                        display: 'block',
                        marginTop: 2,
                        color: dirty
                          ? '#92400e'
                          : statusColor,
                        fontSize: '0.62rem',
                        fontWeight: 700
                      }}
                    >
                      {file.role} · {file.status}
                      {dirty
                        ? ' · HUMAN OVERRIDE'
                        : ''}
                    </span>
                  </span>


                </button>
              );
            })}
          </div>
        </aside>
      )}

      <div
        style={{
          minWidth: 0,
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        <header
          style={{
            minHeight: 42,
            padding: '8px 12px',
            background: '#f8fafc',
            borderBottom: '1px solid var(--border, #e2e8f0)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12
          }}
        >
          <div style={{ minWidth: 0 }}>
            <div
              style={{
                color: 'var(--text, #1e293b)',
                fontFamily: 'monospace',
                fontSize: '0.78rem',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap'
              }}
              title={displayedFilePath}
            >
              {displayedFilePath}
            </div>

            <div
              style={{
                marginTop: 2,
                color: '#777',
                fontSize: '0.65rem'
              }}
            >
              {selectedFile
                ? `${selectedFile.role} · ${selectedFile.status}`
                : 'Target principale dell esperimento'}

            </div>
          </div>

          {selectedStatus && (
            <span
              style={{
                flexShrink: 0,
                padding: '3px 7px',
                borderRadius: 3,
                border: `1px solid ${workspaceFileStatusColor(
                  selectedStatus
                )}`,
                color: workspaceFileStatusColor(
                  selectedStatus
                ),
                fontSize: '0.65rem',
                fontWeight: 700
              }}
            >
              {selectedStatus}
            </span>
          )}
        </header>
        <p role="status" style={{ padding: '0 12px' }}>{reason ?? 'HUMAN edit enabled for this target. Autonomous outcome remains unchanged.'}</p>

        <div
          style={{
            flex: 1,
            minHeight: 0
          }}
        >
          {hasWorkspaceFiles && !selectedFile ? (
            <div
              style={{
                padding: 16,
                color: '#b91c1c',
                fontSize: '0.8rem'
              }}
            >
              File selezionato non presente nel workspace.
            </div>
          ) : (
            <InteractiveDiffViewer
              key={displayedFilePath}
              filePath={displayedFilePath}
              originalCode={displayedOriginalCode}
              modifiedCode={displayedModifiedCode}
              findings={selectedFindings}
              readOnly={selectedFileReadOnly}
              compact={compact}
              isEdited={isSelectedFileEdited}
              onOverrideChange={onOverrideChange}
            />
          )}
        </div>
      </div>
    </section>
  );
};

function workspaceFileStatusColor(
  status: WorkspaceFile['status']
): string {
  switch (status) {
    case 'NEW':
      return '#166534';

    case 'MODIFIED':
      return '#92400e';

    case 'UNCHANGED':
      return '#777';
  }

}

export function reviewSourceMetrics(original: string, modified: string): {
  originalLines: number;
  insertions: number | null;
  deletions: number | null;
  changedLines: number | null;
  modifiedHunks: number | null;
} {
  const lines = (source: string): string[] => {
    if (!source) return [];
    const result = source.split(/\r\n|\r|\n/);
    if (result[result.length - 1] === '') result.pop();
    return result;
  };
  const before = lines(original);
  const after = lines(modified);
  let start = 0;
  let oldEnd = before.length;
  let newEnd = after.length;
  while (start < oldEnd && start < newEnd && before[start] === after[start]) start += 1;
  while (oldEnd > start && newEnd > start && before[oldEnd - 1] === after[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }
  const oldCount = oldEnd - start;
  const newCount = newEnd - start;
  // Bound presentation-only work; do not estimate counts for large unrelated sources.
  if (oldCount * newCount > 2_000_000) {
    return { originalLines: before.length, insertions: null, deletions: null, changedLines: null, modifiedHunks: null };
  }
  if (oldCount === 0 || newCount === 0) {
    const changedLines = oldCount + newCount;
    return { originalLines: before.length, insertions: newCount, deletions: oldCount, changedLines, modifiedHunks: changedLines > 0 ? 1 : 0 };
  }
  const columns = newCount + 1;
  const common = new Uint32Array((oldCount + 1) * columns);
  const readCommon = (index: number): number => {
    const value = common[index];
    if (value === undefined) throw new RangeError(`Diff table index out of bounds: ${index}`);
    return value;
  };
  for (let row = 1; row <= oldCount; row += 1) {
    for (let column = 1; column <= newCount; column += 1) {
      common[row * columns + column] = before[start + row - 1] === after[start + column - 1]
        ? readCommon((row - 1) * columns + column - 1) + 1
        : Math.max(readCommon((row - 1) * columns + column), readCommon(row * columns + column - 1));
    }
  }
  const sharedLines = readCommon(oldCount * columns + newCount);
  const insertions = newCount - sharedLines;
  const deletions = oldCount - sharedLines;
  let row = oldCount;
  let column = newCount;
  let unchanged = 7;
  let modifiedHunks = 0;
  // Merge changes whose three-line context windows overlap or touch.
  while (row > 0 || column > 0) {
    if (row > 0 && column > 0 && before[start + row - 1] === after[start + column - 1]) {
      row -= 1;
      column -= 1;
      unchanged += 1;
    } else {
      if (unchanged > 6) modifiedHunks += 1;
      unchanged = 0;
      if (column > 0 && (row === 0 || readCommon(row * columns + column - 1) >= readCommon((row - 1) * columns + column))) column -= 1;
      else row -= 1;
    }
  }
  return { originalLines: before.length, insertions, deletions, changedLines: insertions + deletions, modifiedHunks };
}
