// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T5, §7.2: the upload offer opens by itself after an interactive sign-in only for candidates probably the
 * person's (made or edited in this page while signed out, or held for them), never for other people's leftovers alone;
 * and once for D10, the first visit after the release of a browser that was signed in with local storage.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, fireEvent, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { flush, freshPage, makeUser, mountApp, restore, seedAcceptance, seedAccountDecision, seedAdopted, seedBrowserDecision, signInInteractive, signOutViaDialog, tileTitles, uploadDialog } from './harness';
import { fake, readDoc } from '../fakes/fakeFirestore';
import { fingerprint, putHeld, putRecord } from '../../account/records';
import { INVITE_SESSION_KEY } from '../../lib/captureInviteTokenFromUrl';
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

  /** The first visit after the release, as the boot phase leaves it for a browser signed in with local storage. */
  function firstVisit(uid = 'ana'): void {
    seedAdopted('local-signed-in');
    seedAcceptance(uid);
    localStorage.setItem('ahp/acct/hint', '1');
  }

  it('R5-a: D10’s record is consumed at the first signed-in settle even with nothing to offer', async () => {
    firstVisit();
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(uploadDialog()).toBeNull();
    expect(localStorage.getItem('ahp/acct/oldMode')).toBeNull();
    cleanup();
    await seedBrowserDecision('Laptop');
    localStorage.setItem('ahp/acct/hint', '1');
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(uploadDialog()).toBeNull();
  });

  it('R5-b: with an invitation token waiting, D10 neither opens nor is consumed; the next settle opens it', async () => {
    firstVisit();
    await seedBrowserDecision('Laptop');
    sessionStorage.setItem(INVITE_SESSION_KEY, 'tok-1');
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(uploadDialog()).toBeNull();
    expect(localStorage.getItem('ahp/acct/oldMode')).toBe('local-signed-in');
    cleanup();
    sessionStorage.clear();
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(uploadDialog()?.textContent).toContain(plainText(firstVisitText(AHP_WORDS)));
  });

  it('R5-c: at most once per browser, across two accounts', async () => {
    firstVisit();
    await seedBrowserDecision('Laptop');
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(uploadDialog()?.textContent).toContain(plainText(firstVisitText(AHP_WORDS)));
    cleanup();
    seedAcceptance('ben');
    localStorage.setItem('ahp/acct/hint', '1');
    mountApp();
    await restore(makeUser('ben'));
    await flush();
    expect(uploadDialog()).toBeNull();
  });

  it('R5-d: a v0.23.0/1 "shown" marker for any account means it was already shown in this browser', async () => {
    firstVisit();
    await seedBrowserDecision('Laptop');
    localStorage.setItem('ahp/acct/d10/ben', '1');
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(uploadDialog()).toBeNull();
  });

  it('-01: two people, one tab, no reload: the first person’s edits never open the offer for the second', async () => {
    seedAdopted('local');
    mountApp();
    await flush();
    await new LocalStorageAdapter().createModel('made-by-ana', createModelDoc('Ana’s', '', 'user-local-1'), createStructureDoc());
    await signInInteractive(makeUser('ana'));
    await flush();
    expect(uploadDialog()).not.toBeNull();
    fireEvent.click(within(uploadDialog()!).getByRole('button', { name: 'Not now' }));
    await flush();
    await signOutViaDialog();
    await signInInteractive(makeUser('ben'));
    await flush();
    expect(uploadDialog()).toBeNull();
  });

  it('-01 (unreachable): when the settle never read the set, the sign-out still forgets it', async () => {
    seedAdopted('local');
    mountApp();
    await flush();
    await new LocalStorageAdapter().createModel('made-by-ana', createModelDoc('Ana’s', '', 'user-local-1'), createStructureDoc());
    fake.offline = true; // Ana's account cannot be reached: the per-account phase never runs for her
    await signInInteractive(makeUser('ana'));
    await flush();
    fake.offline = false;
    await signOutViaDialog();
    await signInInteractive(makeUser('ben'));
    await flush();
    expect(uploadDialog()).toBeNull();
  });

  it('D10 opens only for the restore the boot phase hinted at: an interactive first settle does not open it', async () => {
    seedAdopted('local-signed-in');
    seedAcceptance('ana');
    await seedBrowserDecision('Left by someone');
    mountApp(); // no hint: the boot phase's session did not survive
    await flush();
    await signInInteractive(makeUser('ana'));
    await flush();
    expect(uploadDialog()).toBeNull();
    expect(localStorage.getItem('ahp/acct/oldMode')).toBeNull(); // consumed all the same (R5)
  });

  it('A3: dismissed candidates, made here or held, never open it by themselves', async () => {
    seedAdopted('local');
    putHeld('ana', { heldId: 'h1', sourceId: 'acct-1', title: 'Held', shared: false, heldAt: 1, bundle: { meta: createModelDoc('Held', '', 'ana'), structure: createStructureDoc(), collaborators: [], responses: {}, synthesis: null } });
    localStorage.setItem('ahp/acct/dismissed/ana', JSON.stringify(['held:h1', 'made-here']));
    mountApp();
    await flush();
    await new LocalStorageAdapter().createModel('made-here', createModelDoc('Made here', '', 'user-local-1'), createStructureDoc());
    await signInInteractive(makeUser('ana'));
    await flush();
    expect(uploadDialog()).toBeNull();
  });

  it('A3: a decision that may already be in the account never opens D10', async () => {
    firstVisit();
    localStorage.setItem('ahp/workspaceId', 'ws-account');
    const id = await seedBrowserDecision('Laptop');
    for (const k of [`ahp/models/${id}/meta`, 'ahp/modelIndex']) {
      const v = JSON.parse(localStorage.getItem(k)!);
      const set = (o: { createdAt?: number; _originRef?: string }) => { o.createdAt = 1_700_000_000_000; if (k.endsWith('meta')) o._originRef = 'ws-account'; };
      if (Array.isArray(v)) v.forEach(set); else set(v);
      localStorage.setItem(k, JSON.stringify(v));
    }
    seedAccountDecision('acct-1', 'Laptop', 'ana');
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    expect(uploadDialog()).toBeNull();
    expect(document.querySelector('[data-account-notice="candidates"]')).toBeNull(); // uncounted, so no line either
  });

  it('m30, -05: a move interrupted before its create completes at the next sign-in, and the decision is listed', async () => {
    seedAdopted('cloud');
    seedAcceptance('ana');
    const id = await seedBrowserDecision('Laptop');
    putRecord('ana', id, { accountId: 'model-1-resumed', at: 1, fp: fingerprint(id), state: 'pending' });
    localStorage.setItem('ahp/acct/hint', '1');
    mountApp();
    await restore(makeUser('ana'));
    await flush();
    await flush();
    expect(readDoc('spertahp_projects/model-1-resumed')?.['owner']).toBe('ana');
    expect(Object.keys(localStorage).some((k) => k.startsWith(`ahp/models/${id}/`))).toBe(false);
    expect(tileTitles()).toContain('Laptop');
    expect(uploadDialog()).toBeNull(); // D21: no result screen
    expect(fake.log.filter((l) => l.startsWith('set spertahp_projects/'))).toEqual(['set spertahp_projects/model-1-resumed']);
  });
});
