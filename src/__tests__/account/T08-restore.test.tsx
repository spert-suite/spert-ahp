// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T8, I10, §9.1: with the hint, no browser decision renders before settled, with an ASYNCHRONOUS Terms check;
 * the frame is drawn and the chip says Restoring. Without the hint, this browser's decisions render at once, and a late
 * settle runs §6.2's steps (an open browser decision's edit to the browser store, the collection screen, the account's
 * list). The wait is bounded at 8 s.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);

import { chip, emitAuth, flush, freshPage, h1, makeUser, mountApp, openTile, seedAccountDecision, seedAcceptance, seedAdopted, seedBrowserDecision, signInInteractive, tileTitles } from './harness';
import { fake, releaseUsersRead } from '../fakes/fakeFirestore';
import { RESTORE_TIMEOUT_MS } from '../../contexts/AuthContext';
import { INVITE_SESSION_KEY } from '../../lib/captureInviteTokenFromUrl';

beforeEach(freshPage);
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('T8: the wrong list is never shown first (I10)', () => {
  it('with the hint and an asynchronous Terms check: nothing of the browser’s renders until settled', async () => {
    seedAdopted('cloud');
    await seedBrowserDecision('Browser decision');
    seedAccountDecision('acct-1', 'Account decision', 'ana');
    seedAcceptance('ana');
    localStorage.setItem('ahp/acct/hint', '1');
    fake.holdUsersReads = true; // no local acceptance: the check reads users/ana, and that read waits
    mountApp();
    await act(async () => emitAuth(makeUser('ana')));
    await flush();
    expect(screen.queryByText('Browser decision')).toBeNull();
    expect(tileTitles()).toEqual([]);
    expect(document.querySelector('[data-account-body="loading"]')).not.toBeNull();
    expect(chip().textContent).toBe('Account');
    await act(async () => releaseUsersRead());
    await flush();
    expect(tileTitles()).toEqual(['Account decision']);
    expect(screen.queryByText('Browser decision')).toBeNull();
  });

  it('without the hint: the browser’s render at once; a late settle saves the open edit to the browser and shows the account’s', async () => {
    seedAdopted('local');
    const id = await seedBrowserDecision('Browser decision');
    seedAccountDecision('acct-1', 'Account decision', 'ana');
    seedAcceptance('ana');
    mountApp();
    await flush();
    expect(tileTitles()).toEqual(['Browser decision']);
    await openTile('Browser decision');
    const title = screen.getByLabelText('Title');
    fireEvent.focus(title);
    fireEvent.change(title, { target: { value: 'Browser decision, edited' } });
    await act(async () => emitAuth(makeUser('ana')));
    await flush();
    expect(JSON.parse(localStorage.getItem('ahp/models/' + id + '/meta')!).title).toBe('Browser decision, edited');
    expect(h1()).toBe('Decisions');
    expect(tileTitles()).toEqual(['Account decision']);
  });

  it('the wait is bounded: past 8 s, "Couldn’t check your sign-in." with Try again and Continue without signing in', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    seedAdopted('cloud');
    localStorage.setItem('ahp/acct/hint', '1');
    mountApp();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS + 10);
    });
    expect(document.querySelector('[data-account-body="timeout"]')?.textContent).toContain("Couldn't check your sign-in.");
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue without signing in' }));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(chip().getAttribute('aria-label')).toBe('Sign in');
  });

  it('-03 (v0.23.2, blind PR review M1): "Continue without signing in" keeps the invitation token (§9.1, §10)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    seedAdopted('cloud');
    localStorage.setItem('ahp/acct/hint', '1');
    sessionStorage.setItem(INVITE_SESSION_KEY, 'tok-1');
    mountApp();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS + 10);
    });
    expect(sessionStorage.getItem(INVITE_SESSION_KEY)).toBe('tok-1'); // control: present before
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue without signing in' }));
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(chip().getAttribute('aria-label')).toBe('Sign in'); // the choice ran: signed out
    expect(sessionStorage.getItem(INVITE_SESSION_KEY)).toBe('tok-1');
  });

  it('C1 (v0.23.2): a restore the person ends during a slow Terms read never settles afterwards', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    seedAdopted('cloud');
    seedAccountDecision('acct-1', 'Account decision', 'ana');
    seedAcceptance('ana');
    localStorage.setItem('ahp/acct/hint', '1');
    fake.holdUsersReads = true; // the Terms read is in flight when the person gives up
    mountApp();
    await act(async () => {
      emitAuth(makeUser('ana'));
      await vi.advanceTimersByTimeAsync(RESTORE_TIMEOUT_MS + 10);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Continue without signing in' }));
      await vi.advanceTimersByTimeAsync(10);
    });
    await act(async () => {
      releaseUsersRead(); // the read answers late: "current"
      await vi.advanceTimersByTimeAsync(10);
    });
    expect(chip().getAttribute('aria-label')).toBe('Sign in');
    expect(localStorage.getItem('ahp/acct/hint')).toBeNull();
    expect(localStorage.getItem('ahp/tos-accepted-version')).toBeNull();
    expect(screen.queryByText('Account decision')).toBeNull();
    // The handler is not stuck: the next sign-in in this tab settles.
    vi.useRealTimers();
    fake.holdUsersReads = false;
    await signInInteractive(makeUser('ana'));
    expect(chip().getAttribute('aria-label')).toMatch(/^Signed in as /);
  });
});
