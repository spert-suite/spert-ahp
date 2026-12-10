// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useAccount } from '../../contexts/accountContextValue';
import { countable } from '../../account/upload';
import { clearMovedLine, readMovedLine } from '../../account/records';
import { AHP_WORDS } from '../../account/words';
import {
  DONT_SHOW_AGAIN,
  GOT_IT,
  REVIEW,
  UNSENT_KEPT_ADDENDUM,
  UNSENT_LOST_ADDENDUM,
  candidatesText,
  movedLine,
  signedOutElsewhereNotice,
  termsSignOutNotice,
} from '../../lib/spert-account';

/** Notices 3 and 4 of §11.1: the Terms sign-out (§8.2) and the sign-out this page did not start (§8.3). */
export function SignOutNotice() {
  const { notice, dismissNotice, status } = useAuth();
  if (!notice || status === 'signedIn') return null;
  const text = notice.kind === 'terms' ? termsSignOutNotice(AHP_WORDS) : signedOutElsewhereNotice(AHP_WORDS);
  return (
    <div className="sf-notice sf-notice--info" role="status" data-account-notice={notice.kind}>
      <p>
        {text}
        {notice.held && <> {UNSENT_KEPT_ADDENDUM}</>}
        {notice.lost && <> {UNSENT_LOST_ADDENDUM}</>}
      </p>
      <button type="button" onClick={dismissNotice} className="sf-notice-dismiss">
        {GOT_IT}
      </button>
    </div>
  );
}

/** Notice 6 of §11.1: signed out, after a move took decisions out of this browser (§7.4, P3). Names no item and no account. */
export function MovedLineNotice() {
  const { status } = useAuth();
  const [line, setLine] = useState(readMovedLine);
  const [lastStatus, setLastStatus] = useState(status);
  if (lastStatus !== status) {
    setLastStatus(status);
    setLine(readMovedLine());
  }
  if (status !== 'signedOut' || !line) return null;
  return (
    <div className="sf-notice sf-notice--info" role="status">
      <p>{movedLine(line.n, new Date(line.at).toLocaleDateString(), AHP_WORDS)}</p>
      <button
        type="button"
        onClick={() => {
          clearMovedLine();
          setLine(null);
        }}
        className="sf-notice-dismiss"
      >
        {GOT_IT}
      </button>
    </div>
  );
}

/** Notice 7 of §11.1: signed in, on the collection screen only, while countable candidates exist (§7.2). */
export function CandidatesLine() {
  const { status } = useAuth();
  const { candidates, openUpload, dismissCandidates } = useAccount();
  const shown = countable(candidates);
  if (status !== 'signedIn' || shown.length === 0) return null;
  return (
    <div className="sf-notice sf-notice--info" role="status" data-account-notice="candidates">
      <p>
        {candidatesText(shown.length, AHP_WORDS)}{' '}
        <button type="button" onClick={openUpload} className="underline">
          {REVIEW}
        </button>
      </p>
      <button type="button" onClick={() => dismissCandidates(shown.map((c) => c.key))} className="sf-notice-dismiss">
        {DONT_SHOW_AGAIN}
      </button>
    </div>
  );
}
