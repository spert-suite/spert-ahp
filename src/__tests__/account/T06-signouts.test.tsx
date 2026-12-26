// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T6, §8: the four paths. By choice: no "signed out elsewhere" notice. Terms changed: its notice, but not when a
 * pending acceptance write is present. A change of person: no notice; the second person is signed in with the hint and
 * their acceptance in place; the first person's unsent edit is held for the first person only and never sent under
 * the second's session. Not started by this page: its notice. A cold load never shows one.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { emitAuth, chip, flush, freshPage, makeUser, mountApp, openTile, restore, seedAccountDecision, seedAcceptance, seedAdopted, signInInteractive, signOutViaDialog, decisionOrSettingsWrites } from './harness';
import { fake, readDoc, seedDoc } from '../fakes/fakeFirestore';
import { signedOutAnnouncement, signedOutElsewhereNotice, termsSignOutNotice } from '../../lib/spert-account';
import { AHP_WORDS } from '../../account/words';
import { INVITE_SESSION_KEY } from '../../lib/captureInviteTokenFromUrl';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

const ELSEWHERE = signedOutElsewhereNotice(AHP_WORDS);
const TERMS = termsSignOutNotice(AHP_WORDS);

async function signedIn(uid = 'ana'): Promise<void> {
  seedAdopted('cloud');
  seedAccountDecision('acct-1', 'Plan', uid, { ben: 'editor' });
  seedAcceptance(uid);
  mountApp();
  await flush();
  await signInInteractive(makeUser(uid));
  await flush();
}

describe('T6: the kinds of sign-out', () => {
  it('by choice: signed out, announced, and no "signed out elsewhere" notice (even when Firebase reports it twice)', async () => {
    await signedIn();
    await signOutViaDialog();
    await act(async () => emitAuth(null));
    await flush();
    expect(screen.queryByText(ELSEWHERE)).toBeNull();
    expect(document.querySelector('[data-account-announcement]')?.textContent).toBe(signedOutAnnouncement(AHP_WORDS));
    expect(chip().getAttribute('aria-label')).toBe('Sign in');
  });

  it('the Terms changed: signed out with the Terms notice', async () => {
    seedAdopted('cloud');
    seedDoc('users/ana', { tosVersion: '01-01-2020' });
    localStorage.setItem('ahp/acct/hint', '1');
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(screen.getByText(TERMS)).toBeTruthy();
    expect(chip().getAttribute('aria-label')).toBe('Sign in');
  });

  it('…but not when this browser holds a pending acceptance write for that account', async () => {
    seedAdopted('cloud');
    seedDoc('users/ana', { tosVersion: '01-01-2020' });
    localStorage.setItem('ahp/acct/hint', '1');
    localStorage.setItem('ahp/tos-write-pending', JSON.stringify({ uid: 'ana', version: '12-31-2026' }));
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(screen.queryByText(TERMS)).toBeNull();
    expect(chip().getAttribute('aria-label')).toBe('Signed in as Person. Open account.');
  });

  it('a change of person: no notice; the second is signed in with hint and acceptance; the first’s edit is held for the first only', async () => {
    await signedIn('ana');
    await openTile('Plan');
    const title = screen.getByLabelText('Title');
    fireEvent.focus(title);
    fireEvent.change(title, { target: { value: 'Plan, edited by Ana' } });
    fake.log = [];
    // Ben signed in in another tab, which recorded his acceptance and set its pending write; the record is not written
    // yet. A change of person must keep both (never step 4), or Ben's Terms check would find no record.
    localStorage.setItem('ahp/tos-write-pending', JSON.stringify({ uid: 'ben', version: '12-31-2026' }));
    await act(async () => emitAuth(makeUser('ben')));
    await flush();
    expect(screen.queryByText(ELSEWHERE)).toBeNull();
    expect(chip().getAttribute('aria-label')).toBe('Signed in as Person. Open account.');
    expect(localStorage.getItem('ahp/acct/hint')).toBe('1');
    expect(localStorage.getItem('ahp/tos-accepted-version')).not.toBeNull();
    const held = Object.keys(localStorage).filter((k) => k.startsWith('ahp/acct/held/'));
    expect(held.length).toBe(1);
    expect(held[0]!.startsWith('ahp/acct/held/ana/')).toBe(true);
    expect(JSON.parse(localStorage.getItem(held[0]!)!).bundle.meta.title).toBe('Plan, edited by Ana');
    expect(decisionOrSettingsWrites()).toEqual([]);
  });

  it('not started by this page (another tab, a revoked token): the notice', async () => {
    await signedIn();
    await act(async () => emitAuth(null));
    await flush();
    expect(screen.getByText(ELSEWHERE)).toBeTruthy();
  });

  it('a cold load never shows one', async () => {
    seedAdopted('cloud');
    mountApp();
    await act(async () => emitAuth(null));
    await flush();
    expect(screen.queryByText(ELSEWHERE)).toBeNull();
    expect(screen.queryByText(TERMS)).toBeNull();
    cleanup();
  });
});

describe('T6 (v0.23.2): the Firestore instance ends before the hint and acceptance go, and before the next person reads (P2, -06)', () => {
  /** Every localStorage removal, into the fake's event log, so its order against `end#n` can be read. */
  function logRemovals(): void {
    const original = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key: string) {
      fake.events.push(`remove ${key}`);
      return original.call(this, key);
    });
  }
  afterEach(() => vi.restoreAllMocks());

  it('a sign-out by choice: the instance ends before the acceptance and the hint are removed', async () => {
    await signedIn();
    logRemovals();
    fake.events = [];
    await signOutViaDialog();
    const ended = fake.events.findIndex((e) => e.startsWith('end#'));
    expect(ended).toBeGreaterThanOrEqual(0);
    expect(fake.events.indexOf('remove ahp/tos-accepted-version')).toBeGreaterThan(ended);
    expect(fake.events.indexOf('remove ahp/acct/hint')).toBeGreaterThan(ended);
  });

  it('a change of person: the first person’s instance ends before the second person’s first read', async () => {
    await signedIn('ana');
    fake.events = [];
    await act(async () => emitAuth(makeUser('ben')));
    await flush();
    const ended = fake.events.find((e) => e.startsWith('end#'));
    expect(ended).toBeDefined();
    const endedN = Number(ended!.slice(4));
    const reads = fake.events.filter((e) => e.startsWith('get ') || e.startsWith('list '));
    expect(reads.length).toBeGreaterThan(0);
    expect(fake.events.indexOf(ended!)).toBeLessThan(fake.events.indexOf(reads[0]!));
    for (const r of reads) expect(Number(r.split('#')[1])).toBeGreaterThan(endedN);
  });

  it('m20 (Story Map review -05): a sign-out by choice clears the invitation token', async () => {
    await signedIn();
    sessionStorage.setItem(INVITE_SESSION_KEY, 'tok-1');
    expect(sessionStorage.getItem(INVITE_SESSION_KEY)).toBe('tok-1'); // control: present before
    await signOutViaDialog();
    expect(sessionStorage.getItem(INVITE_SESSION_KEY)).toBeNull();
  });

  it('-03 (v0.23.2, blind PR review M3): a change of person drops the first person’s invitation token (§6.2)', async () => {
    await signedIn('ana');
    seedAcceptance('ben');
    sessionStorage.setItem(INVITE_SESSION_KEY, 'tok-ana');
    expect(sessionStorage.getItem(INVITE_SESSION_KEY)).toBe('tok-ana'); // control: present before
    await act(async () => emitAuth(makeUser('ben')));
    await flush();
    expect(chip().getAttribute('aria-label')).toMatch(/^Signed in as /); // ben settled
    expect(sessionStorage.getItem(INVITE_SESSION_KEY)).toBeNull();
  });
});

describe('T6 (v0.23.2): a pending acceptance write is for one Terms version (K6)', () => {
  it('a pending write recorded for an older version is no pass: the check reads, signs out, and never writes it as current', async () => {
    seedAdopted('cloud');
    seedAccountDecision('acct-1', 'Plan', 'ana');
    seedDoc('users/ana', { tosVersion: 'an-older-version', appId: 'spert-ahp' });
    localStorage.setItem('ahp/acct/hint', '1');
    localStorage.setItem('ahp/tos-write-pending', JSON.stringify({ uid: 'ana', version: 'an-older-version' }));
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(screen.getByText(TERMS)).toBeTruthy();
    expect(readDoc('users/ana')?.['tosVersion']).toBe('an-older-version');
  });

  it('a bare uid left by v0.23.0/1 is the version those releases wrote: since v0.23.7 an old one, no pass and never written', async () => {
    seedAdopted('cloud');
    seedAccountDecision('acct-1', 'Plan', 'ana');
    localStorage.setItem('ahp/acct/hint', '1');
    localStorage.setItem('ahp/tos-write-pending', 'ana');
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(screen.getByText(TERMS)).toBeTruthy();
    expect(readDoc('users/ana')).toBeUndefined();
  });
});

describe('T6 (v0.23.2): a list read of the first person never marks the second person’s account unreachable (-07)', () => {
  it('a reload in flight at a change of person rejects, and the second person sees their list, not §9.4', async () => {
    await signedIn('ana');
    seedAccountDecision('acct-ben', 'Ben’s plan', 'ben');
    fake.holdListReads = true;
    window.dispatchEvent(new CustomEvent('spert:models-changed')); // a reload of Ana's list, now in flight
    await flush();
    fake.holdListReads = false;
    await act(async () => emitAuth(makeUser('ben')));
    await flush();
    await flush();
    expect(document.querySelector('[data-account-body="unreachable"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Load decision: Ben’s plan' })).toBeTruthy();
  });
});

describe('T6 (v0.23.2): the §8.3 notice names what could not be kept (D20, K8)', () => {
  it('a delete still unsent when the session ends elsewhere: "Some changes in this tab weren’t saved."', async () => {
    await signedIn();
    vi.stubGlobal('confirm', () => true);
    fake.writes = 'hang';
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete decision: Plan' })));
    await flush();
    await act(async () => emitAuth(null));
    await flush();
    expect(screen.getByText(ELSEWHERE, { exact: false }).textContent).toContain("Some changes in this tab weren't saved.");
  });
});

describe('T6 (v0.23.2): C1 at a change of person: the generation is taken after the first person\u2019s session ends (-02)', () => {
  it('the second person, whose Terms check must read, still settles', async () => {
    await signedIn('ana');
    seedAcceptance('ben');
    localStorage.setItem('ahp/tos-accepted-version', 'an-older-version'); // nothing local passes for Ben: he is read
    localStorage.removeItem('ahp/tos-write-pending');
    fake.events = [];
    await act(async () => emitAuth(makeUser('ben')));
    await flush();
    expect(fake.events.some((e) => e.startsWith('get users/ben'))).toBe(true);
    expect(chip().getAttribute('aria-label')).toMatch(/^Signed in as /);
  });
});
