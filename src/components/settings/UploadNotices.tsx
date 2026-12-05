// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { UploadFailure } from '../../storage/migration';
import type { ModelIndexEntry } from '../../types/ahp';
import {
  SIGN_OUT_ALL_SAFE,
  SIGN_OUT_CANCEL,
  SIGN_OUT_DELETE,
  SIGN_OUT_NOW,
  SIGN_OUT_UPLOAD,
  SIGN_OUT_WARNING_CHECKED,
  SIGN_OUT_WARNING_UNCHECKED,
  untitled,
  uploadFailureText,
} from './uploadWording';

const PANEL_RED =
  'p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-md text-xs text-red-900 dark:text-red-200';
const PANEL_AMBER =
  'p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-md text-xs text-amber-900 dark:text-amber-100 space-y-2';
const BTN_PRIMARY =
  'px-3 py-1.5 bg-blue-600 text-white text-xs font-medium rounded-md hover:bg-blue-700 disabled:opacity-50';
const BTN_DANGER =
  'px-3 py-1.5 bg-white dark:bg-gray-800 border border-red-300 dark:border-red-700 text-xs text-red-700 dark:text-red-300 rounded-md hover:bg-red-50 dark:hover:bg-red-900/30 disabled:opacity-50';
const BTN_PLAIN =
  'px-3 py-1.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-xs text-gray-900 dark:text-gray-100 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50';

/** Each decision that failed to upload, by title, with the reason in plain words (v0.21.6, A-01 E part 2). */
export function UploadFailureList({ heading, failures }: { heading?: string; failures: UploadFailure[] }) {
  if (failures.length === 0) return null;
  return (
    <div role="alert" className={PANEL_RED}>
      {heading && <p className="mb-1">{heading}</p>}
      <ul className="list-disc pl-4 space-y-1">
        {failures.map((f) => (
          <li key={f.modelId}>
            <strong>{untitled(f.title)}</strong>: {uploadFailureText(f.reason, f.error)}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface SignOutWarningProps {
  models: ModelIndexEntry[];
  checked: boolean;
  failures: UploadFailure[];
  busy: boolean;
  onUpload: () => void;
  onSignOut: () => void;
  onCancel: () => void;
}

/**
 * Shown before the person's own sign-out in cloud mode deletes decisions that never reached their cloud
 * (v0.21.6, A-01 E, decision 11). Nothing is deleted until they choose "Sign out and delete them".
 */
export function SignOutWarning({ models, checked, failures, busy, onUpload, onSignOut, onCancel }: SignOutWarningProps) {
  const allSafe = models.length === 0;
  return (
    <div role="alertdialog" aria-label="Before you sign out" className={PANEL_AMBER}>
      {allSafe ? (
        <p>{SIGN_OUT_ALL_SAFE}</p>
      ) : (
        <>
          <p>{checked ? SIGN_OUT_WARNING_CHECKED : SIGN_OUT_WARNING_UNCHECKED}</p>
          <ul className="list-disc pl-4">
            {models.map((m) => (
              <li key={m.modelId}>{untitled(m.title)}</li>
            ))}
          </ul>
        </>
      )}
      <UploadFailureList failures={failures} />
      <div className="flex gap-2 flex-wrap">
        {!allSafe && (
          <button type="button" onClick={onUpload} disabled={busy} className={BTN_PRIMARY}>
            {SIGN_OUT_UPLOAD}
          </button>
        )}
        <button type="button" onClick={onSignOut} disabled={busy} className={allSafe ? BTN_PRIMARY : BTN_DANGER}>
          {allSafe ? SIGN_OUT_NOW : SIGN_OUT_DELETE}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} className={BTN_PLAIN}>
          {SIGN_OUT_CANCEL}
        </button>
      </div>
    </div>
  );
}
