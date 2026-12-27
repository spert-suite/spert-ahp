// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * A tab open since before v0.23.7, beside one that runs this release: what the changelog's "reload it" is for. Two copies
 * of the sign-in code share one browser: its storage, its Firebase session and the server. The old tab's copy is given
 * v0.23.6's own `consent.ts` (fixtures/terms, byte for byte at f318b8c). The one other difference in the sign-in code,
 * what is stored when the record cannot be read (O8, AuthContext.tsx), plays no part here: every read succeeds.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { authModule, authState, emitAuth, fakeAuthInstance, makeUser } from '../fakes/fakeAuth';
import { firestoreModule, readDoc, seedDoc, type FakeDb } from '../fakes/fakeFirestore';
import { callablesModule } from '../fakes/fakeCallables';
import { freshPage, flush, seedAdopted } from './harness';
import type { AuthContextType } from '../../contexts/AuthContext';

const OLD = '10-26-2026';
const CURRENT = '12-31-2026';

interface Tab {
  auth: () => AuthContextType;
  close: () => void;
}

/** A tab: its own copy of the app's modules, and its own Firestore instance. */
async function openTab(release: 'v0.23.6' | 'this one'): Promise<Tab> {
  vi.resetModules();
  const newDb = (): FakeDb => ({ n: 0, ended: false });
  let db = newDb();
  vi.doMock('firebase/auth', () => authModule);
  vi.doMock('firebase/firestore', () => firestoreModule);
  vi.doMock('../../lib/callables', () => callablesModule);
  vi.doMock('../../lib/firebase', () => ({
    auth: fakeAuthInstance,
    getDb: () => db,
    replaceFirestoreInstance: async () => {
      const before = db;
      db = newDb();
      await firestoreModule.terminate(before);
    },
    functions: null,
    isFirebaseAvailable: true,
    INVITE_CLAIM_SETTLED_EVENT: 'spert:invite-claim-settled',
  }));
  if (release === 'v0.23.6') vi.doMock('../../lib/consent', () => import('../fixtures/terms/consent-v0.23.6'));
  else vi.doUnmock('../../lib/consent');
  const { AuthProvider, useAuth } = await import('../../contexts/AuthContext');
  expect((await import('../../lib/consent')).TOS_VERSION).toBe(release === 'v0.23.6' ? OLD : CURRENT); // the premise
  const seen: { auth?: AuthContextType } = {};
  function Probe() {
    const auth = useAuth();
    return <output ref={() => { seen.auth = auth; }}>{auth.status}</output>;
  }
  const page = render(<AuthProvider><Probe /></AuthProvider>);
  await flush();
  return { auth: () => seen.auth!, close: () => page.unmount() };
}

/** Signs Ana in from `tab`, ticking the Terms where they are shown. Returns whether they were. */
async function signIn(tab: Tab): Promise<boolean> {
  authState.nextPopup = { user: makeUser('ana') };
  let done: Promise<unknown> = Promise.resolve();
  await act(async () => { done = tab.auth().requestSignIn('google'); });
  const terms = screen.queryByRole('dialog', { name: 'Enable Cloud Storage' });
  if (terms) {
    fireEvent.click(within(terms).getByRole('checkbox'));
    await act(async () => fireEvent.click(within(terms).getByRole('button', { name: 'Enable Cloud Storage' })));
  }
  await act(async () => { await done; });
  await flush();
  return terms !== null;
}

beforeEach(() => {
  freshPage();
  seedAdopted('cloud');
  seedDoc('users/ana', { tosVersion: OLD, privacyPolicyVersion: OLD, appId: 'spert-ahp' });
});
afterEach(() => {
  cleanup();
  vi.doUnmock('../../lib/consent');
  vi.unstubAllGlobals();
});

describe('T16: a tab left open from v0.23.6 beside this release', () => {
  it("once the record holds '12-31-2026', it signs the browser out after each sign-in in the new tab, until it is closed", async () => {
    seedDoc('users/ana', { tosVersion: CURRENT, privacyPolicyVersion: CURRENT, appId: 'spert-ahp' });
    const oldTab = await openTab('v0.23.6');
    const newTab = await openTab('this one');
    for (let i = 0; i < 2; i++) {
      expect(await signIn(newTab)).toBe(true); // asked each time: the sign-out also removes this browser's acceptance
      expect(authState.currentUser).toBeNull();
      expect(authState.signOuts).toBe(i + 1);
      expect(newTab.auth()).toMatchObject({ status: 'signedOut', notice: { kind: 'elsewhere' } });
      expect(oldTab.auth()).toMatchObject({ status: 'signedOut', notice: { kind: 'terms' } });
      expect(readDoc('users/ana')).toMatchObject({ tosVersion: CURRENT, privacyPolicyVersion: CURRENT });
    }
    oldTab.close();
    await signIn(newTab);
    expect(newTab.auth().status).toBe('signedIn');
    expect(authState.signOuts).toBe(2);
    expect(readDoc('users/ana')).toMatchObject({ tosVersion: CURRENT });
  });

  it('at the sign-in that first accepts them, it can read the record before that is written, and then nobody is signed out', async () => {
    const oldTab = await openTab('v0.23.6'); // its listener is first, so here its read is too; a real browser may do either
    const newTab = await openTab('this one');
    expect(await signIn(newTab)).toBe(true);
    expect(newTab.auth().status).toBe('signedIn');
    expect(oldTab.auth().status).toBe('signedIn');
    expect(readDoc('users/ana')).toMatchObject({ tosVersion: CURRENT, privacyPolicyVersion: CURRENT });
  });

  it("a sign-in made IN the old tab writes '10-26-2026' over '12-31-2026', so this release asks again", async () => {
    seedDoc('users/ana', { tosVersion: CURRENT, privacyPolicyVersion: CURRENT, appId: 'spert-ahp' });
    const oldTab = await openTab('v0.23.6');
    expect(await signIn(oldTab)).toBe(true);
    expect(oldTab.auth().status).toBe('signedIn');
    expect(readDoc('users/ana')).toMatchObject({ tosVersion: OLD });
    const newTab = await openTab('this one');
    await act(async () => emitAuth(makeUser('ana'))); // the new tab finds the session
    await flush();
    expect(newTab.auth()).toMatchObject({ status: 'signedOut', notice: { kind: 'terms' } });
    expect(oldTab.auth()).toMatchObject({ status: 'signedOut', notice: { kind: 'elsewhere' } });
  });
});
