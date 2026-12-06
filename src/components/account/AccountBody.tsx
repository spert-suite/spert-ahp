// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useAuth } from '../../contexts/AuthContext';
import { useStorage } from '../../contexts/StorageContext';
import { AHP_WORDS } from '../../account/words';
import {
  CONTINUE_WITHOUT_SIGNING_IN,
  RESTORE_TIMEOUT_TEXT,
  TRY_AGAIN,
  unreachableText,
} from '../../lib/spert-account';
import Segments from './Segments';

const BTN = 'px-4 py-2 text-sm rounded-md border border-gray-300 dark:border-gray-600 text-gray-800 dark:text-gray-200';

/**
 * The body while the account is not yet shown (§9.1): the frame is drawn, only the body waits. "Loading…" is AHP's
 * existing word (W1, Orch). Past 8 s: "Couldn't check your sign-in." with Try again and Continue without signing in.
 */
export function WaitingBody() {
  const { restoreTimedOut, retryRestore, continueWithoutSigningIn } = useAuth();
  if (restoreTimedOut) {
    return (
      <div className="sf-below space-y-3" role="alert" data-account-body="timeout">
        <p className="text-sm text-gray-800 dark:text-gray-200">{RESTORE_TIMEOUT_TEXT}</p>
        <div className="flex gap-2">
          <button type="button" onClick={retryRestore} className={BTN}>
            {TRY_AGAIN}
          </button>
          <button type="button" onClick={() => void continueWithoutSigningIn()} className={BTN}>
            {CONTINUE_WITHOUT_SIGNING_IN}
          </button>
        </div>
      </div>
    );
  }
  return (
    <p className="sf-below text-sm text-gray-600 dark:text-gray-400" role="status" data-account-body="loading">
      Loading…
    </p>
  );
}

/** Signed in, settled, and the first account load failed (§9.4, I11): never an empty list. */
export function UnreachableBody() {
  const { retryAccountLoad } = useStorage();
  return (
    <div className="sf-below sf-notice sf-notice--error" role="alert" data-account-body="unreachable">
      <p>
        <Segments value={unreachableText(AHP_WORDS)} />
      </p>
      <button type="button" onClick={retryAccountLoad} className="sf-notice-dismiss">
        {TRY_AGAIN}
      </button>
    </div>
  );
}
