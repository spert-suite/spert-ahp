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

/**
 * The write guard (§6.2, §8.3): `run` only while Firebase's signed-in user is `uid`; otherwise a `spert/wrong-user`
 * refusal, and nothing is sent. Every account write goes through it: FirestoreAdapter's, and since v0.23.2 the Export
 * Attribution write (blind PR review -04), so a change of person never sends one person's write under another's session.
 */
export function guardWrite<T>(uid: string, run: () => Promise<T>): Promise<T> {
  const cur = currentUid();
  if (cur !== undefined && cur !== uid) {
    return Promise.reject(Object.assign(new Error('Signed-in user changed'), { code: 'spert/wrong-user' }));
  }
  return run();
}
