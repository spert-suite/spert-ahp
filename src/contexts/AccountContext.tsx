// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AccountContext, type AccountContextType, type UploadOfferState } from './accountContextValue';
import { useAuth } from './AuthContext';
import { useStorage } from './StorageContext';
import { FirestoreAdapter } from '../storage/FirestoreAdapter';
import { BOOT_KEY, D10_PREFIX, OLD_MODE_KEY, lsGet, lsKeys, lsRemove, readOldMode } from '../account/keys';
import { addDismissed, forgetTouched, touchedThisPage } from '../account/records';
import { computeCandidates, recognise, resolveRecords, type Candidate } from '../account/upload';
import { getSessionUserId } from '../hooks/useSession';
import { INVITE_SESSION_KEY } from '../lib/captureInviteTokenFromUrl';

/**
 * The account's per-account phase and its dialogs (ACCT26, ACCOUNT-CONTRACT §3.4, §5, §7.2; v0.23.2 ports Story Map
 * v0.62.0's `AccountProvider` and `perAccount.ts` where they apply).
 *
 * Once per settle signed in, after the first account load has read the account from the server:
 *  1. the recogniser marks this browser's earlier uploads as kept copies for this account (§3.4 (a)), under the lock;
 *  2. this account's records are resolved under the lock, with no network wait (R1, P5); then each interrupted move is
 *     resumed, each under the lock (D21). If one moved, the Decisions page reads the list again (design review -05);
 *  3. the candidates are computed (K4, P6);
 *  4. the upload offer opens by itself (§7.2) at most once per settle:
 *     - D10 (K2, R5): at the first signed-in settle after the boot marker exists, the recorded old mode is consumed
 *       whether or not the offer opens, except while an invitation token waits (then it is neither opened nor
 *       consumed). It opens only for a browser the boot phase found signed in with local storage, with something to
 *       offer, never shown here before for any account, and only for the restore of the session the boot phase hinted
 *       at (Story Map's C2-07 tightening);
 *     - after an interactive sign-in, only for candidates probably the person's: decisions created or edited in THIS
 *       page while signed out, and changes held for this account; never dismissed ones, never other people's leftovers,
 *       and not while an invitation token waits (the claim result shows first).
 *  5. the page forgets what it saw touched (§7.2, Story Map's review -01).
 */

function inviteTokenPresent(): boolean {
  try {
    return sessionStorage.getItem(INVITE_SESSION_KEY) !== null;
  } catch {
    return false;
  }
}

/** Something the offer may open for by itself: counted, or held and not dismissed (§7.1, A3). */
function offerable(c: Candidate): boolean {
  return c.counted || (c.kind === 'held' && !c.dismissed);
}

/**
 * Step 4's D10 (K2, R5). Consumes `ahp/acct/oldMode` BEFORE deciding, except with no boot marker or with an invitation
 * token waiting. Any `ahp/acct/d10/*` marker (written by v0.23.0/1) means the offer was already shown in this browser.
 */
function d10(list: readonly Candidate[], settledByRestoreWithHint: boolean): boolean {
  if (lsGet(BOOT_KEY) === null || inviteTokenPresent()) return false;
  const oldMode = readOldMode();
  if (lsGet(OLD_MODE_KEY) === null) return false;
  lsRemove(OLD_MODE_KEY);
  if (oldMode !== 'local-signed-in') return false;
  if (lsKeys(D10_PREFIX).length > 0) return false;
  if (!list.some(offerable)) return false;
  return settledByRestoreWithHint;
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const { user, status, interactiveSignIns, settledByRestoreWithHint } = useAuth();
  const { adapter, accountLoad, accountEntries } = useStorage();
  const uid = status === 'signedIn' && user ? user.uid : null;

  const [dialogOpen, setDialogOpen] = useState(false);
  const [upload, setUpload] = useState<UploadOfferState>({ open: false, d10: false, opening: 0 });
  const [found, setFound] = useState<{ uid: string; list: Candidate[] } | null>(null);
  const [listVersion, setListVersion] = useState(0);
  const chipRef = useRef<HTMLButtonElement | null>(null);
  /** The interactive sign-in count this provider has already acted on. */
  const handledInteractiveRef = useRef(0);
  /** The account adapter the phase last ran for: once per settle. */
  const phaseForRef = useRef<FirestoreAdapter | null>(null);
  const latest = useRef({ uid, interactiveSignIns, settledByRestoreWithHint });
  useEffect(() => {
    latest.current = { uid, interactiveSignIns, settledByRestoreWithHint };
  });

  const candidates = found && uid && found.uid === uid ? found.list : [];

  const refreshCandidates = useCallback(async () => {
    if (!uid) return;
    const list = await computeCandidates(uid, accountEntries);
    setFound({ uid, list });
  }, [uid, accountEntries]);

  useEffect(() => {
    if (!uid || accountLoad !== 'ready' || !(adapter instanceof FirestoreAdapter)) return;
    if (phaseForRef.current === adapter) return;
    phaseForRef.current = adapter;
    void (async () => {
      await recognise(uid, new Set(accountEntries.map((e) => e.modelId)));
      const { resumed } = await resolveRecords(uid, adapter, getSessionUserId());
      if (resumed > 0) setListVersion((n) => n + 1);
      const list = await computeCandidates(uid, accountEntries);
      if (latest.current.uid !== uid) return; // signed out, or another person, meanwhile
      setFound({ uid, list });
      const { interactiveSignIns: interactiveNow, settledByRestoreWithHint: byRestore } = latest.current;
      const interactive = interactiveNow > handledInteractiveRef.current;
      handledInteractiveRef.current = interactiveNow;
      const openD10 = d10(list, byRestore);
      const touched = touchedThisPage();
      const probablyTheirs = list.some(
        (c) => !c.dismissed && (c.kind === 'held' || (c.counted && touched.has(c.key))),
      );
      forgetTouched();
      if (openD10 || (interactive && probablyTheirs && !inviteTokenPresent())) {
        setDialogOpen(false);
        setUpload((u) => ({ open: true, d10: openD10, opening: u.opening + 1 }));
      }
    })();
  }, [uid, accountLoad, adapter, accountEntries]);

  // Signed out (or another person), nothing of the account's offer stays open.
  const [prevUid, setPrevUid] = useState<string | null>(uid);
  if (prevUid !== uid) {
    setPrevUid(uid);
    setUpload((u) => ({ ...u, open: false, d10: false }));
  }

  const value: AccountContextType = {
    dialogOpen,
    openAccountDialog: () => setDialogOpen(true),
    closeAccountDialog: () => {
      setDialogOpen(false);
      chipRef.current?.focus();
    },
    upload,
    openUpload: () => {
      setDialogOpen(false);
      setUpload((u) => ({ open: true, d10: false, opening: u.opening + 1 }));
    },
    closeUpload: () => {
      setUpload((u) => ({ ...u, open: false, d10: false }));
      chipRef.current?.focus();
    },
    candidates,
    refreshCandidates,
    dismissCandidates: (keys) => {
      if (!uid) return;
      addDismissed(uid, keys);
      void refreshCandidates();
    },
    chipRef,
    listVersion,
    bumpList: () => setListVersion((n) => n + 1),
  };

  return <AccountContext.Provider value={value}>{children}</AccountContext.Provider>;
}
