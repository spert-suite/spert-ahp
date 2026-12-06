// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T3, I8 (ACCOUNT-CONTRACT §14): after an account load, at every kind of sign-out and at a cold boot that settles
 * signed out, no account decision id appears in browser storage outside the named places:
 *  - I8's exceptions: upload records, held changes (`ahp/acct/upload/`, `ahp/acct/held/`), and AHP's bookkeeping
 *    that records browser ids (`ahp/acct/dismissed/`);
 *  - browser-own decisions whose id equals an account id: the copies v0.22.0's upload left, which the recogniser marks
 *    as kept copies (`ahp/models/<id>/*` with a `kept` record).
 * AHP has no account cache. The hint and the stored acceptance are gone too. Positive control: a planted id is found.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { emitAuth, flush, freshPage, makeUser, mountApp, restore, seedAccountDecision, seedAcceptance, seedAdopted, seedBrowserDecision, signInInteractive, signOutViaDialog } from './harness';
import { seedDoc } from '../fakes/fakeFirestore';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

const ACCOUNT_IDS = ['acct-owned-1', 'acct-shared-2'];

const EXCEPTION_PREFIXES = ['ahp/acct/upload/', 'ahp/acct/held/', 'ahp/acct/dismissed/'];

/** This browser keeps `id` as a kept copy for some account (the recognised old-upload copy). */
function isKeptCopy(id: string): boolean {
  return Object.keys(localStorage).some(
    (k) => k.startsWith('ahp/acct/upload/') && k.endsWith('/' + id) && JSON.parse(localStorage.getItem(k)!).state === 'kept',
  );
}

/** The browser store's own keys for a kept copy whose id is an account id. */
function allowedOwnCopy(key: string, id: string): boolean {
  return (key.startsWith('ahp/models/' + id + '/') || key === 'ahp/modelIndex') && isKeptCopy(id);
}

function entries(): [string, string][] {
  const out: [string, string][] = [];
  for (const store of [localStorage, sessionStorage]) {
    for (let i = 0; i < store.length; i++) out.push([store.key(i)!, store.getItem(store.key(i)!) ?? '']);
  }
  return out;
}

/** Every (key, id) at which an account id appears outside the allowed places. */
function strayAccountIds(): string[] {
  return entries()
    .filter(([k]) => !EXCEPTION_PREFIXES.some((p) => k.startsWith(p)))
    .flatMap(([k, v]) => ACCOUNT_IDS.filter((id) => (k.includes(id) || v.includes(id)) && !allowedOwnCopy(k, id)).map((id) => k + ' ~ ' + id));
}

async function loadedAccount(): Promise<void> {
  seedAdopted('cloud');
  seedAccountDecision(ACCOUNT_IDS[0]!, 'Owned', 'ana');
  seedAccountDecision(ACCOUNT_IDS[1]!, 'Shared', 'ben', { ana: 'editor' });
  seedAcceptance('ana');
  // A copy v0.22.0's upload left, under the account's own id.
  await seedBrowserDecision('Owned', 'user-local-1', ACCOUNT_IDS[0]);
  mountApp();
  await flush();
  await signInInteractive(makeUser('ana'));
  await flush();
}

function expectClean(): void {
  expect(strayAccountIds()).toEqual([]);
  expect(localStorage.getItem('ahp/acct/hint')).toBeNull();
  expect(localStorage.getItem('ahp/tos-accepted-version')).toBeNull();
}

describe('T3: no account data stays in the browser (I8)', () => {
  it('positive control: the enumerator finds a planted account id', () => {
    localStorage.setItem('ahp/zz-planted', 'see ' + ACCOUNT_IDS[1]);
    expect(strayAccountIds()).toEqual(['ahp/zz-planted ~ ' + ACCOUNT_IDS[1]]);
  });

  it('the recognised old-upload copy is allowed only because it is a kept copy (control on the allowance)', async () => {
    await loadedAccount();
    for (const k of Object.keys(localStorage)) if (k.startsWith('ahp/acct/upload/')) localStorage.removeItem(k);
    expect(strayAccountIds().length).toBeGreaterThan(0);
  });

  it('sign-out by choice', async () => {
    await loadedAccount();
    await signOutViaDialog();
    expectClean();
  });

  it('a sign-out this page did not start (§8.3)', async () => {
    await loadedAccount();
    await act(async () => emitAuth(null));
    await flush();
    expectClean();
  });

  it('the Terms changed (§8.2)', async () => {
    await loadedAccount();
    cleanup();
    localStorage.removeItem('ahp/tos-accepted-version');
    seedDoc('users/ana', { tosVersion: '01-01-2020' });
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expectClean();
  });

  it('a change of person: the first person’s ids stay out (the hint and acceptance are the second’s)', async () => {
    await loadedAccount();
    seedAcceptance('cal');
    await act(async () => emitAuth(makeUser('cal')));
    await flush();
    expect(strayAccountIds()).toEqual([]);
  });

  it('a cold boot that settles signed out removes what a closed session left', async () => {
    seedAdopted('cloud');
    localStorage.setItem('ahp/acct/hint', '1');
    localStorage.setItem('ahp/tos-accepted-version', '10-26-2026');
    mountApp();
    await act(async () => emitAuth(null));
    await flush();
    expectClean();
  });
});
