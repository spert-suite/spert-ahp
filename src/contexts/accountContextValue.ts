// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { createContext, useContext, type RefObject } from 'react';
import type { Candidate } from '../account/upload';

/** The account dialogs' and the per-account phase's state (ACCT26): the provider is AccountContext.tsx. */
export interface UploadOfferState {
  open: boolean;
  d10: boolean;
  /** Rises at every opening: the dialog's state is keyed by it and the account, so it never outlives either (-03). */
  opening: number;
}

export interface AccountContextType {
  dialogOpen: boolean;
  openAccountDialog: () => void;
  closeAccountDialog: () => void;
  upload: UploadOfferState;
  openUpload: () => void;
  closeUpload: () => void;
  candidates: readonly Candidate[];
  refreshCandidates: () => Promise<void>;
  dismissCandidates: (keys: readonly string[]) => void;
  chipRef: RefObject<HTMLButtonElement | null>;
  /** Bumped when the browser store or the account list changed under the Decisions page (after a move). */
  listVersion: number;
  bumpList: () => void;
}

export const AccountContext = createContext<AccountContextType | null>(null);


/** Outside an AccountProvider (a component rendered alone in a test): nothing open, nothing offered. */
const NO_ACCOUNT: AccountContextType = {
  dialogOpen: false,
  openAccountDialog: () => {},
  closeAccountDialog: () => {},
  upload: { open: false, d10: false, opening: 0 },
  openUpload: () => {},
  closeUpload: () => {},
  candidates: [],
  refreshCandidates: async () => {},
  dismissCandidates: () => {},
  chipRef: { current: null },
  listVersion: 0,
  bumpList: () => {},
};

export function useAccount(): AccountContextType {
  return useContext(AccountContext) ?? NO_ACCOUNT;
}
