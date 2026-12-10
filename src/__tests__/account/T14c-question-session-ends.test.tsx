// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T14c (v0.23.2, blind PR review -01 and -03; ported from Rev-ACCT-AHPPR-C's revc-01 and revc-03). A sign-out
 * by choice is this page's own only once it tells Firebase. A session that ends elsewhere (another tab, a revoked
 * token) while the flush runs or while I9's question is open is §8.3: the unsent edit is held for its person, the
 * shared steps run (the instance ends, the hint and the acceptance go), the notice says so, and the question closes.
 * After "Stay signed in", a later sign-out elsewhere is §8.3 too. Held changes to a decision shared with the person say
 * so when offered back (§7.3).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import {
  accountDialog,
  chip,
  emitAuth,
  flush,
  freshPage,
  makeUser,
  mountApp,
  openTile,
  seedAccountDecision,
  seedAcceptance,
  seedAdopted,
  signInInteractive,
  uploadDialog,
} from './harness';
import { currentFakeDb, fake } from '../fakes/fakeFirestore';
import { fromSharedItem, signedOutAnnouncement, signedOutElsewhereNotice } from '../../lib/spert-account';
import { FLUSH_TIMEOUT_MS } from '../../contexts/AuthContext';
import { AHP_WORDS } from '../../account/words';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

const KEPT = "Changes made in this tab that hadn't reached your account are kept in this browser for you.";
const heldFor = (uid: string) => Object.keys(localStorage).filter((k) => k.startsWith(`ahp/acct/held/${uid}/`));
const notice = () => document.querySelector('[data-account-notice]')?.textContent ?? '';

/** Ana signed in, the decision open, its title edited while offline (the write never settles). */
async function editedOffline(owner = 'ana', members: Record<string, 'editor' | 'viewer'> = {}): Promise<void> {
  seedAdopted('cloud');
  seedAccountDecision('acct-1', 'Plan', owner, members);
  seedAcceptance('ana');
  mountApp();
  await flush();
  await signInInteractive(makeUser('ana'));
  await openTile('Plan');
  fake.writes = 'hang';
  const title = screen.getByLabelText('Title');
  fireEvent.focus(title);
  fireEvent.change(title, { target: { value: 'Plan, unsent' } });
  fireEvent.blur(title);
  await flush();
}

async function clickSignOut(): Promise<void> {
  fireEvent.click(chip());
  await act(async () => fireEvent.click(within(accountDialog()!).getByRole('button', { name: 'Sign out' })));
}

/** §8.3 ran in full for ana: held, notice with the kept line, instance ended, hint and acceptance gone, signed out. */
function expectElsewhereRanFor(instanceBefore: unknown): void {
  expect(heldFor('ana')).toHaveLength(1);
  expect(JSON.parse(localStorage.getItem(heldFor('ana')[0]!)!).bundle.meta.title).toBe('Plan, unsent');
  expect(notice()).toContain(signedOutElsewhereNotice(AHP_WORDS));
  expect(notice()).toContain(KEPT);
  expect(currentFakeDb()).not.toBe(instanceBefore);
  expect(localStorage.getItem('ahp/acct/hint')).toBeNull();
  expect(localStorage.getItem('ahp/tos-accepted-version')).toBeNull();
  expect(chip().getAttribute('aria-label')).toBe('Sign in');
}

describe('T14c: a session that ends elsewhere during a sign-out by choice (-01)', () => {
  it('control: no sign-out elsewhere; "Keep them in this browser and sign out" holds the edit for ana', async () => {
    await editedOffline();
    await clickSignOut();
    const q = await screen.findByRole('alertdialog', {}, { timeout: 8000 });
    await act(async () => fireEvent.click(within(q).getByRole('button', { name: 'Keep them in this browser and sign out' })));
    await flush();
    expect(heldFor('ana')).toHaveLength(1);
    expect(notice()).not.toContain(signedOutElsewhereNotice(AHP_WORDS));
  }, 15000);

  it('the question is open, then a sign-out elsewhere: §8.3 holds and says so, and the question closes', async () => {
    await editedOffline();
    await clickSignOut();
    await screen.findByRole('alertdialog', {}, { timeout: 8000 });
    const instanceBefore = currentFakeDb();
    expect(heldFor('ana')).toHaveLength(0); // control: nothing held before the sign-out elsewhere
    await act(async () => emitAuth(null));
    await flush();
    expectElsewhereRanFor(instanceBefore);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  }, 15000);

  it('…and the next person to sign in in this tab is asked for the Terms (I8)', async () => {
    await editedOffline();
    await clickSignOut();
    await screen.findByRole('alertdialog', {}, { timeout: 8000 });
    await act(async () => emitAuth(null));
    await flush();
    fake.writes = 'ok';
    const { authState } = await import('../fakes/fakeAuth');
    const before = authState.popups.length;
    authState.nextPopup = { user: makeUser('ben') };
    await act(async () => fireEvent.click(within(accountDialog()!).getByRole('button', { name: 'Sign in with Google' })));
    expect(screen.getByRole('dialog', { name: 'Enable Cloud Storage' })).toBeTruthy();
    expect(authState.popups.length).toBe(before); // the popup waits for the Terms
  }, 15000);

  it('a sign-out elsewhere during the 5 s flush itself: §8.3, and no question afterwards', async () => {
    await editedOffline();
    const instanceBefore = currentFakeDb();
    await clickSignOut();
    await flush();
    expect(screen.queryByRole('alertdialog')).toBeNull(); // control: the flush is still waiting
    await act(async () => emitAuth(null));
    await flush();
    expectElsewhereRanFor(instanceBefore);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // The sign-out by choice gave up when the session ended: past the flush's bound it never completes as this page's.
    await act(async () => {
      await new Promise((r) => setTimeout(r, FLUSH_TIMEOUT_MS + 200));
    });
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.body.textContent).not.toContain(signedOutAnnouncement(AHP_WORDS));
  }, 15000);

  it('a change of person while the question is open: ana’s edit is held for ana, and the question closes (§6.2)', async () => {
    await editedOffline();
    seedAcceptance('ben');
    await clickSignOut();
    await screen.findByRole('alertdialog', {}, { timeout: 8000 });
    expect(heldFor('ana')).toHaveLength(0); // control
    fake.writes = 'ok';
    await act(async () => emitAuth(makeUser('ben')));
    await flush();
    expect(heldFor('ana')).toHaveLength(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(chip().getAttribute('aria-label')).toMatch(/^Signed in as /);
  }, 15000);

  it('-03: "Stay signed in", then a sign-out elsewhere later: held, and the notice says so', async () => {
    await editedOffline();
    await clickSignOut();
    const q = await screen.findByRole('alertdialog', {}, { timeout: 8000 });
    await act(async () => fireEvent.click(within(q).getByRole('button', { name: 'Stay signed in' })));
    await flush();
    expect(chip().getAttribute('aria-label')).not.toBe('Sign in'); // control: still signed in
    const instanceBefore = currentFakeDb();
    await act(async () => emitAuth(null));
    await flush();
    expectElsewhereRanFor(instanceBefore);
  }, 15000);
});

describe('T14c: held changes to a decision shared with the person (-03, M2; §7.3)', () => {
  for (const shared of [true, false]) {
    it(`${shared ? 'shared with ana' : 'control: ana’s own'}: offered back ${shared ? 'with' : 'without'} "${fromSharedItem(AHP_WORDS)}"`, async () => {
      await (shared ? editedOffline('ben', { ana: 'editor' }) : editedOffline());
      await act(async () => emitAuth(null)); // held by §8.3
      await flush();
      expect(heldFor('ana')).toHaveLength(1);
      fake.writes = 'ok';
      await signInInteractive(makeUser('ana'));
      const row = within(uploadDialog()!).getByRole('checkbox', { name: /Unsent changes to Plan, unsent/ });
      const line = row.closest('li')?.textContent ?? uploadDialog()!.textContent ?? '';
      if (shared) expect(line).toContain(fromSharedItem(AHP_WORDS));
      else expect(line).not.toContain(fromSharedItem(AHP_WORDS));
    }, 15000);
  }
});
