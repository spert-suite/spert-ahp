// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T12, I1-I3 and the adoption (ACCOUNT-CONTRACT §3.4, §14), on stored states produced by v0.22.0's own code
 * (src/__tests__/fixtures/acct26, F1-F12; never a real browser, never Firestore). Both phases:
 *  - boot: runs once; records the old mode; retires only the identified keys; deletes nothing unidentified (I1);
 *  - signed out, the page shows exactly this browser's decisions (I2);
 *  - per account: the copies v0.22.0's upload left are recognised for THAT account only, and stay candidates for any
 *    other (I3: work reaches only its own account; AHP has no account-keyed store of work to hold).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { emitAuth, flush, freshPage, makeUser, mountApp, restore, seedAcceptance, signOutViaDialog, tileTitles } from './harness';
import { seedDoc } from '../fakes/fakeFirestore';
import { runBootPhase } from '../../account/keys';

interface Fixture {
  name: string;
  local: Record<string, string>;
  session: Record<string, string>;
  account: Record<string, Record<string, unknown>>;
}

const DIR = join(process.cwd(), 'src', '__tests__', 'fixtures', 'acct26');
const FIXTURES: Fixture[] = readdirSync(DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as Fixture);

const OLD_MODE: Record<string, string> = {
  F1: 'local', F2: 'local-signed-in', F3: 'cloud', F4: 'cloud', F5: 'cloud', F6: 'local', F7: 'local', F8: 'local',
  F9: 'local', F10: 'cloud', F11: 'local', F12: 'local',
};
const RETIRED = ['ahp/storageMode', 'ahp/hasUploadedToCloud'];

function load(fx: Fixture): void {
  for (const [k, v] of Object.entries(fx.local)) localStorage.setItem(k, v);
  for (const [k, v] of Object.entries(fx.session)) sessionStorage.setItem(k, v);
  for (const [path, data] of Object.entries(fx.account)) seedDoc(path, data);
}

const modelKeys = (src: Record<string, string>) =>
  Object.fromEntries(Object.entries(src).filter(([k]) => k.startsWith('ahp/models/') || k === 'ahp/modelIndex'));
const liveModelKeys = () => modelKeys(Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)!])));
const indexTitles = (fx: Fixture) =>
  (JSON.parse(fx.local['ahp/modelIndex'] ?? '[]') as { title: string }[]).map((e) => e.title || 'Untitled decision').sort();

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

describe('T12: adoption of every stored state v0.22.0 can leave', () => {
  it('there are twelve fixtures (a missing file cannot pass silently)', () => {
    expect(FIXTURES.map((f) => f.name.split('-')[0])).toEqual(['F1', 'F10', 'F11', 'F12', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9']);
  });

  for (const fx of FIXTURES) {
    const tag = fx.name.split('-')[0]!;
    it(`${fx.name}: boot once, nothing unidentified deleted, signed out shows exactly this browser's decisions`, async () => {
      load(fx);
      mountApp();
      await act(async () => emitAuth(null)); // any session v0.22.0 had has lapsed by now
      await flush();

      expect(localStorage.getItem('ahp/acct/boot')).toBe('1');
      expect(localStorage.getItem('ahp/acct/oldMode')).toBe(OLD_MODE[tag]);
      // P8 (v0.23.2): the recording run deletes nothing; the retired keys go on a later load (below).
      for (const k of RETIRED) expect(localStorage.getItem(k), k).toBe(fx.local[k] ?? null);
      // I1: every other key v0.22.0 left is untouched, decisions included; only the acceptance goes (§9.3, I8).
      for (const [k, v] of Object.entries(fx.local)) {
        if (RETIRED.includes(k) || k === 'ahp/tos-accepted-version') continue;
        expect(localStorage.getItem(k), k).toBe(v);
      }
      expect(liveModelKeys()).toEqual(modelKeys(fx.local));
      if (fx.session['spert:pendingInviteToken']) expect(sessionStorage.getItem('spert:pendingInviteToken')).toBe(fx.session['spert:pendingInviteToken']);
      // I2
      expect(tileTitles().sort()).toEqual(indexTitles(fx));

      // The next load: the boot phase does not run again (a mode key written now is not identified again), and the
      // retired keys, identified by the earlier run, go (P8).
      cleanup();
      localStorage.setItem('ahp/storageMode', 'cloud');
      mountApp();
      await flush();
      expect(localStorage.getItem('ahp/acct/oldMode')).toBe(OLD_MODE[tag]);
      for (const k of RETIRED) expect(localStorage.getItem(k), k).toBeNull();
      if (fx.local['ahp/tos-write-pending'] === 'true') expect(localStorage.getItem('ahp/tos-write-pending')).toBeNull();
      expect(Object.keys(sessionStorage).filter((k) => k.startsWith('ahp/uploadOfferKept/'))).toEqual([]);
    });
  }

  it('F3: the copies the old upload left are recognised for uid-u only, and stay candidates for anyone else', async () => {
    const fx = FIXTURES.find((f) => f.name.startsWith('F3-'))!;
    load(fx);
    const ids = Object.keys(fx.account).map((p) => p.split('/')[1]!);
    // The fixture's own acceptance ('10-26-2026') is what v0.22.0 stored, so it stays; since v0.23.7 it is an old
    // version, and this person gets in by their record, which holds the current one.
    seedAcceptance('uid-u');
    mountApp();
    await restore(makeUser('uid-u'));
    await flush();
    for (const id of ids) expect(JSON.parse(localStorage.getItem(`ahp/acct/upload/uid-u/${id}`)!).state).toBe('kept');
    expect(document.querySelector('[data-account-notice="candidates"]')).toBeNull();

    await signOutViaDialog();
    seedAcceptance('uid-w');
    localStorage.setItem('ahp/tos-accepted-version', '12-31-2026');
    await restore(makeUser('uid-w'));
    await flush();
    expect(Object.keys(localStorage).filter((k) => k.startsWith('ahp/acct/upload/uid-w/'))).toEqual([]);
    expect(document.querySelector('[data-account-notice="candidates"]')?.textContent).toContain(
      "This browser has 2 decisions that aren't in your account.",
    );
  });

  it('F8: a copy another account uploaded and shared is recognised for the member it was shared with', async () => {
    const fx = FIXTURES.find((f) => f.name.startsWith('F8-'))!;
    load(fx);
    const id = Object.keys(fx.account)[0]!.split('/')[1]!;
    seedAcceptance('uid-u');
    localStorage.setItem('ahp/tos-accepted-version', '12-31-2026');
    mountApp();
    await restore(makeUser('uid-u'));
    await flush();
    expect(JSON.parse(localStorage.getItem(`ahp/acct/upload/uid-u/${id}`)!).state).toBe('kept');
  });
});

describe('T12 (v0.23.2): the boot phase records only where absent, marker first, and deletes only on a later load (P8)', () => {
  it('a second run (another tab, or a retry) never changes what the first recorded', () => {
    localStorage.clear();
    localStorage.setItem('ahp/storageMode', 'cloud');
    runBootPhase();
    expect(localStorage.getItem('ahp/acct/oldMode')).toBe('cloud');
    localStorage.removeItem('ahp/acct/boot'); // as a tab that read before the first one wrote its marker
    localStorage.setItem('ahp/storageMode', 'local');
    runBootPhase();
    expect(localStorage.getItem('ahp/acct/oldMode')).toBe('cloud');
  });

  it('a marker that cannot be written stops the run before any record; the next load records', () => {
    localStorage.clear();
    localStorage.setItem('ahp/storageMode', 'cloud');
    const original = Storage.prototype.setItem;
    const spy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) {
      if (k === 'ahp/acct/boot') throw new Error('QuotaExceededError');
      return original.call(this, k, v);
    });
    expect(() => runBootPhase()).not.toThrow();
    expect(localStorage.getItem('ahp/acct/oldMode')).toBeNull();
    spy.mockRestore();
    runBootPhase();
    expect(localStorage.getItem('ahp/acct/oldMode')).toBe('cloud');
  });

  it('the recording run deletes nothing; the next one deletes the retired keys', () => {
    localStorage.clear();
    localStorage.setItem('ahp/storageMode', 'local');
    localStorage.setItem('ahp/hasUploadedToCloud', 'true');
    runBootPhase();
    expect(localStorage.getItem('ahp/storageMode')).toBe('local');
    expect(localStorage.getItem('ahp/hasUploadedToCloud')).toBe('true');
    runBootPhase();
    expect(localStorage.getItem('ahp/storageMode')).toBeNull();
    expect(localStorage.getItem('ahp/hasUploadedToCloud')).toBeNull();
  });
});
