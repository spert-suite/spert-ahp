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

// The v0.21.6 notice panels' classes (UploadNotices.tsx), so the confirm reads as the app's other confirms.
const PANEL_AMBER =
  'p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-md text-xs text-amber-900 dark:text-amber-100 space-y-2';
const PANEL_RED =
  'p-2 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded text-xs text-red-900 dark:text-red-200';
const BTN_DANGER =
  'px-3 py-1.5 bg-white dark:bg-gray-800 border border-red-300 dark:border-red-700 text-xs text-red-700 dark:text-red-300 rounded-md hover:bg-red-50 dark:hover:bg-red-900/30 disabled:opacity-50';
const BTN_PLAIN =
  'px-3 py-1.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-xs text-gray-900 dark:text-gray-100 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50';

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
