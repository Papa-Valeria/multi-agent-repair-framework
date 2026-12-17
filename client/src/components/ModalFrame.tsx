import React, { useEffect, useRef } from 'react';

export function ModalFrame({ title, onClose, children, wide = false }: {
  readonly title: string; readonly onClose: () => void; readonly children: React.ReactNode; readonly wide?: boolean;
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    ref.current?.focus();
    return () => { if (previous instanceof HTMLElement) previous.focus(); };
  }, []);
  return <div className="settings-backdrop">
    <div role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}
      className={`settings-modal${wide ? ' modal-wide' : ''}`} onKeyDown={(event) => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); }
        if (event.key !== 'Tab') return;
        const controls = Array.from(ref.current?.querySelectorAll<HTMLElement>(
          'button:not(:disabled), input:not(:disabled), select:not(:disabled), summary'
        ) ?? []).filter((control) => control.getClientRects().length > 0);
        const first = controls[0]; const last = controls[controls.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === ref.current)) {
          event.preventDefault(); last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }}>
      <header className="modal-heading"><div><span className="eyebrow">REPAIR RESEARCH</span><h2>{title}</h2></div>
        <button type="button" className="icon-button" aria-label={`Close ${title}`} onClick={onClose}>Close</button></header>
      {children}
    </div>
  </div>;
}
