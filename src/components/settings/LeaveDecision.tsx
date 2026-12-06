// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useId, useState } from 'react';
import {
  LEAVE_BUTTON,
  LEAVE_CANCEL,
  LEAVE_CONFIRM_TITLE,
  leaveConfirmBody,
  leaveName,
  leaveRefusalText,
} from '../../lib/leaveDecision';
import { BTN_DANGER, BTN_PLAIN, PANEL_AMBER, PANEL_RED } from './leaveDecisionClasses';

interface LeaveDecisionProps {
  /** The decision's title, as it stands when the person confirms. */
  title: string | undefined;
  /** useAHP's leaveModel: resolves once the decision is gone locally; rejects, changing nothing, on a refusal. */
  onLeave: () => Promise<void>;
  /** Told the decision's name after a successful Leave, for the Decisions page's notice. */
  onLeft?: (name: string) => void;
}

/**
 * Leave decision (v0.21.7, A-01 C): the button, its confirm, and a refusal, which is always shown.
 * Offered by SharingSection only to a member who is not the decision's `owner` field, and never in local storage.
 */
export default function LeaveDecision({ title, onLeave, onLeft }: LeaveDecisionProps) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const name = leaveName(title);

  const handleConfirm = async () => {
    setBusy(true);
    setError(null);
    try {
      await onLeave();
      onLeft?.(name);
    } catch (err) {
      console.error('[LeaveDecision] leave refused:', err);
      setError(leaveRefusalText(name, err));
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2">
      {error && (
        <div role="alert" className={PANEL_RED}>
          {error}
        </div>
      )}
      {confirming ? (
        <div role="alertdialog" aria-labelledby={titleId} className={PANEL_AMBER}>
          <p id={titleId} className="font-medium">{LEAVE_CONFIRM_TITLE}</p>
          <p>{leaveConfirmBody(name)}</p>
          <div className="flex gap-2 flex-wrap">
            <button type="button" onClick={() => { void handleConfirm(); }} disabled={busy} className={BTN_DANGER}>
              {LEAVE_BUTTON}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={busy} className={BTN_PLAIN}>
              {LEAVE_CANCEL}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => { setError(null); setConfirming(true); }}
          className={BTN_DANGER}
        >
          {LEAVE_BUTTON}
        </button>
      )}
    </div>
  );
}
