// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { AuthContextType } from '../contexts/AuthContext';
import type { StorageContextType } from '../contexts/StorageContext';
import type { StorageAdapter } from '../types/ahp';

/** A signed-out, settled AuthContext value (ACCT26 shape), with overrides. */
export function authValue(overrides: Partial<AuthContextType> = {}): AuthContextType {
  return {
    user: null,
    status: 'signedOut',
    loading: false,
    firebaseAvailable: false,
    restoreTimedOut: false,
    retryRestore: () => {},
    continueWithoutSigningIn: async () => {},
    requestSignIn: async () => ({ cancelled: true }),
    signingIn: null,
    setupFailed: false,
    clearSetupFailed: () => {},
    signOutByChoice: async () => 'done',
    unsent: null,
    resolveUnsent: async () => {},
    signingOut: false,
    notice: null,
    dismissNotice: () => {},
    announcement: '',
    interactiveSignIns: 0,
    settledByRestoreWithHint: false,
    ...overrides,
  };
}

/** A StorageContext value on the given adapter, signed out (local) unless overridden. */
export function storageValue(adapter: StorageAdapter, overrides: Partial<StorageContextType> = {}): StorageContextType {
  return {
    adapter,
    mode: 'local',
    isCloudAvailable: false,
    cloudDataLoaded: true,
    setCloudDataLoaded: () => {},
    accountLoad: 'none',
    accountEntries: [],
    retryAccountLoad: () => {},
    markUnreachable: () => {},
    ...overrides,
  };
}

