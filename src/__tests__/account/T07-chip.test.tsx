// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T7, §4: the chip's three states and names; never hidden; Signed out at once with no Firebase in the build;
 * it opens the Account dialog and never navigates.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);
const build = vi.hoisted(() => ({ firebase: true }));
vi.mock('../../lib/firebase', async () => {
  const f = (await import('../fakes/fakeAuth')).firebaseLibModule;
  return {
    get auth() { return build.firebase ? f.auth : null; },
    getDb: () => (build.firebase ? f.getDb() : null),
    replaceFirestoreInstance: () => f.replaceFirestoreInstance(),
    functions: null,
    get isFirebaseAvailable() { return build.firebase; },
    INVITE_CLAIM_SETTLED_EVENT: f.INVITE_CLAIM_SETTLED_EVENT,
  };
});

import { accountDialog, chip, flush, freshPage, h1, makeUser, mountApp, restore, seedAcceptance, seedAdopted } from './harness';

beforeEach(() => {
  freshPage();
  build.firebase = true;
});
afterEach(() => vi.unstubAllGlobals());

describe('T7: the Account dialog’s keyboard (§5: held here, not by frame-check)', () => {
  it('focus starts on the title, Tab stays inside, Escape closes and focus returns to the chip', async () => {
    seedAdopted('local');
    mountApp();
    await flush();
    chip().focus();
    fireEvent.click(chip());
    await flush();
    const d = accountDialog()!;
    expect(document.activeElement?.textContent).toBe('Sign in');
    expect(d.contains(document.activeElement)).toBe(true);
    const focusable = Array.from(d.querySelectorAll<HTMLElement>('button:not([disabled])'));
    focusable.at(-1)!.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(focusable[0]);
    fireEvent.keyDown(document, { key: 'Escape' });
    await flush();
    expect(accountDialog()).toBeNull();
    expect(document.activeElement).toBe(chip());
  });
});

describe('T7: the chip', () => {
  it('Restoring: "Account", named "Account, checking sign-in", aria-disabled, never hidden; then Signed in', async () => {
    seedAdopted('cloud');
    seedAcceptance('ana');
    localStorage.setItem('ahp/acct/hint', '1');
    mountApp();
    expect(chip()).not.toBeNull();
    expect(chip().textContent).toBe('Account');
    expect(chip().getAttribute('aria-label')).toBe('Account, checking sign-in');
    expect(chip().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(chip());
    expect(accountDialog()).toBeNull();
    await restore(makeUser('ana', 'Ruiz, Ana Maria'));
    expect(chip().getAttribute('aria-label')).toBe('Signed in as Ana. Open account.');
    expect(chip().getAttribute('aria-haspopup')).toBe('dialog');
    expect(chip().textContent).toBe('AAna');
  });

  it('Signed out: "Local only │ Sign in", named "Sign in"; opens the Account dialog and never navigates', async () => {
    seedAdopted('local');
    mountApp();
    await flush();
    expect(chip().getAttribute('aria-label')).toBe('Sign in');
    expect(chip().textContent).toBe('Local onlySign in');
    expect(chip().getAttribute('data-sf-account')).toBe('1');
    const page = h1();
    fireEvent.click(chip());
    expect(accountDialog()).not.toBeNull();
    expect(h1()).toBe(page);
  });

  it('No Firebase in the build: Signed out at once, both buttons disabled, and the module line', async () => {
    build.firebase = false;
    localStorage.setItem('ahp/acct/hint', '1'); // even with a stale hint, nothing waits
    mountApp();
    expect(chip().getAttribute('aria-label')).toBe('Sign in');
    fireEvent.click(chip());
    const d = accountDialog()!;
    const buttons = Array.from(d.querySelectorAll('button')).filter((b) => /Sign in with/.test(b.textContent ?? ''));
    expect(buttons.map((b) => b.disabled)).toEqual([true, true]);
    expect(d.textContent).toContain("Sign-in isn't available in this build.");
  });
});
