// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26, §6.3 `spert/setup-failed` (it replaces v0.22.0's consent-failure sign-out, AuthContext.tsx:185-190 at 8620192):
 *  - an interactive sign-in whose acceptance-record write fails leaves the person SIGNED IN;
 *  - the Account dialog shows signInErrorMessage(SETUP_FAILED, …);
 *  - `ahp/tos-write-pending` still holds that uid;
 *  - the next settle passes the Terms check WITHOUT reading `users/{uid}`, and retries the write unawaited.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { accountDialog, chip, flush, freshPage, makeUser, mountApp, restore, seedAdopted, signInInteractive } from './harness';
import { fake, readDoc, releaseUsersRead } from '../fakes/fakeFirestore';
import { SETUP_FAILED, plainText, signInErrorMessage } from '../../lib/spert-account';
import { AHP_WORDS } from '../../account/words';
import { TOS_VERSION } from '../../lib/consent';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

describe('spert/setup-failed: a failed acceptance write never signs anyone out (§6.3)', () => {
  it('stays signed in, says so, keeps the pending write, and the next settle retries it without reading first', async () => {
    seedAdopted('local');
    mountApp();
    await flush();
    vi.spyOn(console, 'error').mockImplementation(() => {});

    fake.writes = 'fail'; // the users/ana write is refused (offline, say)
    await signInInteractive(makeUser('ana'));
    await flush();

    expect(chip().getAttribute('aria-label')).toBe('Signed in as Person. Open account.');
    expect(within(accountDialog()!).getByRole('alert').textContent).toBe(
      plainText(signInErrorMessage(SETUP_FAILED, 'google', AHP_WORDS)!),
    );
    expect(JSON.parse(localStorage.getItem('ahp/tos-write-pending')!)).toEqual({ uid: 'ana', version: TOS_VERSION }); // K6
    expect(readDoc('users/ana')).toBeUndefined();

    // The next load: a restore. Any read of users/ana is held, so a check that awaited one could not settle.
    cleanup();
    fake.writes = 'ok';
    fake.holdUsersReads = true;
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(chip().getAttribute('aria-label')).toBe('Signed in as Person. Open account.');
    expect(readDoc('users/ana')).toBeUndefined(); // the retry is under way, not awaited

    await act(async () => releaseUsersRead());
    await flush();
    expect(readDoc('users/ana')?.['tosVersion']).toBe(TOS_VERSION);
    expect(localStorage.getItem('ahp/tos-write-pending')).toBeNull();
  });
});
