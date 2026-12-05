// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useEffect, useId, useRef } from 'react';
import { LEAVE_BUTTON, LEAVE_CANCEL, LEAVE_CONFIRM_TITLE, leaveConfirmBody } from '../../lib/leaveDecision';
import { BTN_DANGER, BTN_PLAIN, PANEL_AMBER } from '../settings/leaveDecisionClasses';

interface TileLeaveDialogProps {
  /** The decision's name as the Leave messages quote it (leaveName). */
  name: string;
  busy: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * The dashboard tile's Leave confirm (v0.21.8, A-01 tile Leave): LeaveDecision's alertdialog, with its wording and
 * classes, opened as a modal over the page. It is rendered outside the tile grid on purpose: the tile is a
 * role="button" that opens the decision, so a confirm inside it would be interactive content inside a button, and its
 * clicks would bubble to Load. Escape, Cancel and a click outside cancel (not while the Leave is in flight); the
 * caller returns focus to the tile's Leave.
 */
export default function TileLeaveDialog({ name, busy, onConfirm, onCancel }: TileLeaveDialogProps) {
  const titleId = useId();
  const bodyId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    cancelRef.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4"
      onClick={() => {
        if (!busy) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        onClick={(e) => e.stopPropagation()}
        className={`${PANEL_AMBER} w-full max-w-md shadow-xl`}
      >
        <p id={titleId} className="font-medium">{LEAVE_CONFIRM_TITLE}</p>
        <p id={bodyId} className="break-words">{leaveConfirmBody(name)}</p>
        <div className="flex gap-2 flex-wrap">
          <button type="button" onClick={onConfirm} disabled={busy} className={BTN_DANGER}>
            {LEAVE_BUTTON}
          </button>
          <button ref={cancelRef} type="button" onClick={onCancel} disabled={busy} className={BTN_PLAIN}>
            {LEAVE_CANCEL}
          </button>
        </div>
      </div>
    </div>
  );
}
