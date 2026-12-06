// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * Who Firebase says is signed in, for FirestoreAdapter's write guard (ACCT26, §6.2 change of person, §8.3). The
 * AuthProvider installs the source; until then it answers `undefined`, and the guard stands aside (unit tests that
 * construct an adapter with no auth at all).
 */
let source: () => string | null | undefined = () => undefined;

export function setCurrentUidSource(fn: () => string | null | undefined): void {
  source = fn;
}

export function currentUid(): string | null | undefined {
  return source();
}
