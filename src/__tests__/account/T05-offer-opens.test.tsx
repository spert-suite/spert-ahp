// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T5, §7.2: the upload offer opens by itself after an interactive sign-in only for candidates probably the
 * person's (made or edited in this page while signed out, or held for them), never for other people's leftovers alone;
 * and once for D10, the first visit after the release of a browser that was signed in with local storage.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { flush, freshPage, makeUser, mountApp, restore, seedAcceptance, seedAdopted, seedBrowserDecision, signInInteractive, uploadDialog } from './harness';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { createModelDoc, createStructureDoc } from '../../core/models/AHPModel';
import { firstVisitText, plainText } from '../../lib/spert-account';
import { AHP_WORDS } from '../../account/words';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

describe('T5: when the offer opens by itself', () => {
  it('after an interactive sign-in, for a decision made in this page: every candidate listed, none ticked', async () => {
    seedAdopted('local');
    await seedBrowserDecision('Someone’s leftover');
    mountApp();
    await flush();
    await new LocalStorageAdapter().createModel('made-here', createModelDoc('Made here', '', 'user-local-1'), createStructureDoc());
    await signInInteractive(makeUser('ana'));
    await flush();
    const d = uploadDialog();
    expect(d).not.toBeNull();
    const boxes = within(d!).getAllByRole('checkbox');
    expect(boxes.map((b) => (b as HTMLInputElement).checked).every((c) => !c)).toBe(true);
    expect(within(d!).getByText('Made here')).toBeTruthy();
    expect(within(d!).getByText('Someone’s leftover')).toBeTruthy();
  });

  it('never for other people’s leftovers alone: only the candidates line says so', async () => {
    seedAdopted('local');
    await seedBrowserDecision('Someone’s leftover');
    mountApp();
    await flush();
    await signInInteractive(makeUser('ana'));
    await flush();
    expect(uploadDialog()).toBeNull();
    expect(document.querySelector('[data-account-notice="candidates"]')?.textContent).toContain(
      "This browser has 1 decision that isn't in your account.",
    );
  });

  it('D10: opens once, with its line, on the first visit after the release; not on the next load', async () => {
    seedAdopted('local-signed-in');
    await seedBrowserDecision('Laptop');
    seedAcceptance('ana');
    localStorage.setItem('ahp/acct/hint', '1');
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(uploadDialog()?.textContent).toContain(plainText(firstVisitText(AHP_WORDS)));
    cleanup();
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(uploadDialog()).toBeNull();
  });
});
