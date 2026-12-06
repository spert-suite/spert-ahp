// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AccountContext, type AccountContextType, type UploadOfferState } from './accountContextValue';
import { useAuth } from './AuthContext';
import { useStorage } from './StorageContext';
import { FirestoreAdapter } from '../storage/FirestoreAdapter';
import { readOldMode } from '../account/keys';
import { addDismissed, d10Shown, markD10Shown, touchedThisPage } from '../account/records';
import { computeCandidates, recognise, resolveRecords, type Candidate } from '../account/upload';
import { INVITE_SESSION_KEY } from '../lib/captureInviteTokenFromUrl';

/**
 * The account's per-account phase and its dialogs (ACCT26, ACCOUNT-CONTRACT §3.4, §5, §7.2).
 *
 * At every settle signed in, once the first account load has read the account from the server:
 *  1. the recogniser marks this browser's earlier uploads as kept copies for this account (§3.4 (a));
 *  2. this account's upload records are resolved (§7.1);
 *  3. the candidates are computed;
 *  4. the upload offer opens by itself (§7.2) at most once per settle:
 *     - D10: the first visit after the release, for a browser the boot phase found signed in with local storage, when
 *       there is anything to offer (marked shown per account);
 *     - after an interactive sign-in, only for candidates probably the person's: decisions created or edited in THIS
 *       page while signed out, and changes held for this account. Never for other people's leftovers alone, and not
 *       after a banner sign-in (the claim result shows first).
 */

function inviteTokenPresent(): boolean {
  try {
    return sessionStorage.getItem(INVITE_SESSION_KEY) !== null;
  } catch {
    return false;
  }
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const { user, status, interactiveSignIns } = useAuth();
  const { adapter, accountLoad, accountEntries } = useStorage();
  const uid = status === 'signedIn' && user ? user.uid : null;

  const [dialogOpen, setDialogOpen] = useState(false);
  const [upload, setUpload] = useState<UploadOfferState>({ open: false, d10: false });
  const [found, setFound] = useState<{ uid: string; list: Candidate[] } | null>(null);
  const [listVersion, setListVersion] = useState(0);
  const chipRef = useRef<HTMLButtonElement | null>(null);
  /** The interactive sign-in count this provider has already acted on. */
  const handledInteractiveRef = useRef(0);

  const candidates = found && uid && found.uid === uid ? found.list : [];

  const refreshCandidates = useCallback(async () => {
    if (!uid) return;
    const list = await computeCandidates(uid, accountEntries);
    setFound({ uid, list });
  }, [uid, accountEntries]);

  useEffect(() => {
    if (!uid || accountLoad !== 'ready' || !(adapter instanceof FirestoreAdapter)) return;
    let cancelled = false;
    const interactiveNow = interactiveSignIns;
    void (async () => {
      await recognise(uid, new Set(accountEntries.map((e) => e.modelId)));
      await resolveRecords(uid, adapter);
      const list = await computeCandidates(uid, accountEntries);
      if (cancelled) return;
      setFound({ uid, list });
      if (list.length > 0 && readOldMode() === 'local-signed-in' && !d10Shown(uid)) {
        markD10Shown(uid);
        handledInteractiveRef.current = interactiveNow;
        setDialogOpen(false);
        setUpload({ open: true, d10: true });
        return;
      }
      if (interactiveNow > handledInteractiveRef.current) {
        handledInteractiveRef.current = interactiveNow;
        const touched = touchedThisPage();
        const probablyTheirs = list.some((c) => c.kind === 'held' || touched.has(c.key));
        if (probablyTheirs && !inviteTokenPresent()) {
          setDialogOpen(false);
          setUpload({ open: true, d10: false });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [uid, accountLoad, adapter, accountEntries, interactiveSignIns]);

  // Signed out, nothing of the account's offer stays open.
  const [prevUid, setPrevUid] = useState<string | null>(uid);
  if (prevUid !== uid) {
    setPrevUid(uid);
    if (!uid) setUpload({ open: false, d10: false });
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
      setUpload({ open: true, d10: false });
    },
    closeUpload: () => {
      setUpload({ open: false, d10: false });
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
