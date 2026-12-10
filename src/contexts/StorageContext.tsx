// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { LocalStorageAdapter } from '../storage/LocalStorageAdapter';
import { FirestoreAdapter } from '../storage/FirestoreAdapter';
import { isFirebaseAvailable } from '../lib/firebase';
import { attributionLoadedFor, loadAccountAttribution } from '../account/attribution';
import { useAuth } from './AuthContext';
import { sessionGeneration } from '../account/sessionEnd';
import { AccountProvider } from './AccountContext';
import type { ModelIndexEntry, StorageAdapter } from '../types/ahp';

/**
 * Where decisions are read and written (ACCT26, ACCOUNT-CONTRACT §3.1, D1): signed in (settled), the account's
 * (`FirestoreAdapter`); otherwise this browser's (`LocalStorageAdapter`). There is no storage mode and no switch.
 * `mode` survives as a name for that one fact: 'cloud' exactly when signed in.
 *
 * The first account load reads FROM THE SERVER (§9.4, I11): with `memoryLocalCache` the cache is empty at a cold load,
 * so a cache answer could present an empty list as the person's account. If the server cannot be reached the account
 * is 'unreachable' and the page says so, retrying every 15 s and on "Try again".
 */

export type StorageMode = 'local' | 'cloud';
export type AccountLoadState = 'none' | 'loading' | 'ready' | 'unreachable';

export interface StorageContextType {
  adapter: StorageAdapter;
  /** 'cloud' exactly when signed in (settled). */
  mode: StorageMode;
  /** Whether Firebase is configured for this build. */
  isCloudAvailable: boolean;
  /** True once the Decisions page's first list has resolved; always true signed out. */
  cloudDataLoaded: boolean;
  setCloudDataLoaded: (loaded: boolean) => void;
  /** The first account load: 'none' signed out. */
  accountLoad: AccountLoadState;
  /** The account's decisions as the first load read them from the server ([] until 'ready'). */
  accountEntries: readonly ModelIndexEntry[];
  retryAccountLoad: () => void;
  /**
   * A later list load of `adapter`, started in session `gen`, failed (K7, §9.4): the account is shown as unreachable and
   * R3's retry runs. Nothing happens unless both are still current (v0.23.2, design review -07).
   */
  markUnreachable: (adapter: StorageAdapter, gen: number) => void;
}

export const StorageContext = createContext<StorageContextType | null>(null);

const RETRY_MS = 15000;

interface LoadResult {
  uid: string;
  attempt: number;
  state: 'ready' | 'unreachable';
  entries: ModelIndexEntry[];
}

export function StorageProvider({ children }: { children: ReactNode }) {
  const { user, status } = useAuth();
  const uid = status === 'signedIn' && user ? user.uid : null;

  const adapter = useMemo<StorageAdapter>(
    () => (uid ? new FirestoreAdapter(uid) : new LocalStorageAdapter()),
    [uid],
  );

  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<LoadResult | null>(null);
  const [loadedFor, setLoadedFor] = useState<string | null>(null);

  useEffect(() => {
    if (!uid || !(adapter instanceof FirestoreAdapter)) return;
    let cancelled = false;
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    adapter.listModelsFromServer().then(
      (entries) => {
        if (cancelled) return;
        const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - t0);
        console.info(`[spert-account] first account load in ${ms} ms (${entries.length} items)`);
        setResult({ uid, attempt, state: 'ready', entries });
      },
      (err: unknown) => {
        if (cancelled) return;
        console.error('[spert-account] account unreachable:', (err as { code?: string }).code ?? 'unknown');
        setResult({ uid, attempt, state: 'unreachable', entries: [] });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [uid, adapter, attempt]);

  const current = result && uid && result.uid === uid ? result : null;
  const accountLoad: AccountLoadState = !uid ? 'none' : current === null || current.attempt !== attempt ? 'loading' : current.state;

  // Export Attribution: the account's value, read once per account once the account can be reached (-06). A retry of
  // the list never reads it again, so a value being edited is never reset. Until it is read the field is the account's,
  // empty and read-only, from the settle on (AuthContext's `beginAccountAttribution`, blind PR review -02).
  useEffect(() => {
    if (uid && accountLoad === 'ready' && attributionLoadedFor() !== uid) void loadAccountAttribution(uid);
  }, [uid, accountLoad]);

  const markUnreachable = useCallback(
    (from: StorageAdapter, gen: number) => {
      if (!uid || from !== adapter || gen !== sessionGeneration()) return;
      setResult({ uid, attempt, state: 'unreachable', entries: [] });
    },
    [uid, adapter, attempt],
  );

  // "‹Title› will keep trying" (§9.4).
  useEffect(() => {
    if (accountLoad !== 'unreachable') return;
    const t = setTimeout(() => setAttempt((n) => n + 1), RETRY_MS);
    return () => clearTimeout(t);
  }, [accountLoad]);

  const retryAccountLoad = useCallback(() => setAttempt((n) => n + 1), []);
  const setCloudDataLoaded = useCallback((loaded: boolean) => setLoadedFor(loaded ? uid : null), [uid]);

  const value: StorageContextType = {
    adapter,
    mode: uid ? 'cloud' : 'local',
    isCloudAvailable: isFirebaseAvailable,
    cloudDataLoaded: !uid || loadedFor === uid,
    setCloudDataLoaded,
    accountLoad,
    accountEntries: accountLoad === 'ready' && current ? current.entries : [],
    retryAccountLoad,
    markUnreachable,
  };

  return (
    <StorageContext.Provider value={value}>
      <AccountProvider>{children}</AccountProvider>
    </StorageContext.Provider>
  );
}

export function useStorage(): StorageContextType {
  const ctx = useContext(StorageContext);
  if (!ctx) throw new Error('useStorage must be used within StorageProvider');
  return ctx;
}
