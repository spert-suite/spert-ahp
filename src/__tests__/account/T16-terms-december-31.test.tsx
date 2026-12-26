// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The December 31, 2026 editions (v0.23.7), through the real app: who is asked to accept the Terms again now that the
 * version has moved, and what is written to the shared `users/{uid}` record. The versions are written out on purpose:
 * with TOS_VERSION imported, every case would pass whatever the constant said.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { accountDialog, authState, chip, flush, freshPage, makeUser, mountApp, restore, seedAccountDecision, seedAdopted, signInInteractive, tileTitles } from './harness';
import { fake, readDoc, seedDoc } from '../fakes/fakeFirestore';
import { termsSignOutNotice } from '../../lib/spert-account';
import { AHP_WORDS } from '../../account/words';

const OLD = '10-26-2026';
const CURRENT = '12-31-2026';
const ACCEPTED = 'ahp/tos-accepted-version';
const OWED = 'ahp/tos-write-pending';
const TERMS = termsSignOutNotice(AHP_WORDS);

beforeEach(freshPage);
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const termsDialog = () => screen.queryByRole('dialog', { name: 'Enable Cloud Storage' });
const recordWrites = () => fake.log.filter((l) => / users\//.test(l));

/** Ana's shared record, as another app of the suite wrote it. */
function seedRecord(version: string): Record<string, unknown> {
  seedDoc('users/ana', { tosVersion: version, privacyPolicyVersion: version, appId: 'spert-scheduler', authProvider: 'microsoft.com', acceptedAt: 1_700_000_000_000 });
  return readDoc('users/ana')!;
}

/** What this browser holds for a session begun before this release: the hint, and the acceptance it stored then. */
function seedOldSession(owed?: string | { uid: string; version: string }): void {
  seedAdopted('cloud');
  seedAccountDecision('acct-1', 'Plan', 'ana');
  localStorage.setItem('ahp/acct/hint', '1');
  localStorage.setItem(ACCEPTED, OLD);
  if (owed !== undefined) localStorage.setItem(OWED, typeof owed === 'string' ? owed : JSON.stringify(owed));
}

/** One page load on which Firebase restores Ana's session. */
async function load(): Promise<void> {
  cleanup();
  authState.listeners = [];
  mountApp();
  await restore(makeUser('ana'));
  await flush();
}

function expectAsked(): void {
  expect(chip().getAttribute('aria-label')).toBe('Sign in');
  expect(screen.getByText(TERMS)).toBeTruthy();
}
function expectLetIn(): void {
  expect(chip().getAttribute('aria-label')).toMatch(/^Signed in as /);
  expect(screen.queryByText(TERMS)).toBeNull();
  expect(termsDialog()).toBeNull();
}

describe('T16: the Terms version moves to 12-31-2026', () => {
  it("a person whose record holds '10-26-2026' is asked again, and accepting records '12-31-2026'", async () => {
    const before = seedRecord(OLD);
    seedOldSession();
    await load();
    expectAsked();
    expect(readDoc('users/ana')).toEqual(before); // signed out; nothing recorded for them

    authState.nextPopup = { user: makeUser('ana') };
    fireEvent.click(chip());
    await act(async () => fireEvent.click(within(accountDialog()!).getByRole('button', { name: 'Sign in with Google' })));
    const terms = termsDialog();
    expect(terms).not.toBeNull();
    expect(authState.popups).toEqual([]); // the popup waits for the answer
    fireEvent.click(within(terms!).getByRole('checkbox'));
    await act(async () => fireEvent.click(within(terms!).getByRole('button', { name: 'Enable Cloud Storage' })));
    await flush();
    expect(chip().getAttribute('aria-label')).toMatch(/^Signed in as /);
    expect(readDoc('users/ana')).toMatchObject({ tosVersion: CURRENT, privacyPolicyVersion: CURRENT, appId: 'spert-scheduler' });
    expect(localStorage.getItem(ACCEPTED)).toBe(CURRENT);
  });

  it("a person who accepted '12-31-2026' in another app is not asked again, and that record is not overwritten", async () => {
    const before = seedRecord(CURRENT);
    seedOldSession();
    await load();
    expectLetIn();
    expect(tileTitles()).toEqual(['Plan']);
    expect(recordWrites()).toEqual([]);
    expect(readDoc('users/ana')).toEqual(before);
  });

  it("signing in here after accepting '12-31-2026' in another app leaves that record as it is", async () => {
    const before = seedRecord(CURRENT);
    seedAdopted('local');
    mountApp();
    await flush();
    await signInInteractive(makeUser('ana'));
    expect(chip().getAttribute('aria-label')).toMatch(/^Signed in as /);
    expect(recordWrites()).toEqual([]);
    expect(readDoc('users/ana')).toEqual(before);
  });
});

describe('T16: a record that cannot be read says nothing about what the person accepted (O8)', () => {
  it('they are let in, nothing is stored as accepted, and the next load that can read it asks', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const before = seedRecord(OLD);
    seedOldSession();
    fake.offline = true;
    await load();
    expect(chip().getAttribute('aria-label')).toMatch(/^Signed in as /);
    expect(localStorage.getItem(ACCEPTED)).toBe(OLD);
    expect(recordWrites()).toEqual([]);
    expect(readDoc('users/ana')).toEqual(before);
    fake.offline = false;
    await load();
    expectAsked();
    expect(recordWrites()).toEqual([]);
    expect(readDoc('users/ana')).toEqual(before);
  });

  it("control: a record that can be read, and holds '12-31-2026', is stored, so the next load passes without reading it", async () => {
    seedRecord(CURRENT);
    seedOldSession();
    await load();
    expect(localStorage.getItem(ACCEPTED)).toBe(CURRENT);
    fake.events = [];
    await load();
    expectLetIn();
    // The profile and claim steps never read users/ana, so a read of it here would be the Terms check's.
    expect(fake.events.filter((e) => e.startsWith('get users/'))).toEqual([]);
  });
});

describe('T16: an acceptance still owed to the record counts only for its own person and its own edition', () => {
  const OWED_OLD: [string, string | { uid: string; version: string }][] = [
    ["a note for '10-26-2026' (v0.23.2 to v0.23.6)", { uid: 'ana', version: OLD }],
    ['a bare uid (v0.23.0 and v0.23.1)', 'ana'],
  ];

  for (const [name, owed] of OWED_OLD) {
    it(`${name}: asked again, and nothing is written`, async () => {
      const before = seedRecord(OLD);
      seedOldSession(owed);
      await load();
      expectAsked();
      expect(recordWrites()).toEqual([]);
      expect(readDoc('users/ana')).toEqual(before);
    });

    it(`${name}: a load offline does not turn it into an acceptance of '12-31-2026'; the next load asks`, async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const before = seedRecord(OLD);
      seedOldSession(owed);
      fake.offline = true;
      await load();
      expect(chip().getAttribute('aria-label')).toMatch(/^Signed in as /); // O8: an unreadable record lets the person in
      expect(localStorage.getItem(OWED)).toBe(typeof owed === 'string' ? owed : JSON.stringify(owed));
      fake.offline = false;
      await load();
      expectAsked();
      expect(recordWrites()).toEqual([]);
      expect(readDoc('users/ana')).toEqual(before);
    });
  }

  it("another person's note for '12-31-2026' is no pass for this one, and is written for neither", async () => {
    const before = seedRecord(OLD);
    seedOldSession({ uid: 'ben', version: CURRENT });
    await load();
    expectAsked();
    expect(recordWrites()).toEqual([]);
    expect(readDoc('users/ana')).toEqual(before);
    expect(readDoc('users/ben')).toBeUndefined();
  });

  it("control: this person's own note for '12-31-2026' lets them in, is written, and goes", async () => {
    seedRecord(OLD);
    seedOldSession({ uid: 'ana', version: CURRENT });
    await load();
    expectLetIn();
    expect(readDoc('users/ana')).toMatchObject({ tosVersion: CURRENT, privacyPolicyVersion: CURRENT });
    expect(localStorage.getItem(OWED)).toBeNull();
  });
});
