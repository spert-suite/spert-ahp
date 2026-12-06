// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The ACCT26 tests' harness: the REAL App inside the REAL AuthProvider and StorageProvider, over the fake auth and the
 * rules-faithful fake Firestore. Each test file declares the mocks itself (vi.mock is hoisted per file):
 *
 *   vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
 *   vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
 *   vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
 *   vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);
 *
 * Nothing here signs in anywhere real: the popup is fakeAuth's `nextPopup`.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, vi } from 'vitest';
import App from '../../App';
import { AuthProvider } from '../../contexts/AuthContext';
import { StorageProvider } from '../../contexts/StorageContext';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { createCollaboratorDoc, createModelDoc, createResponseDoc, createStructureDoc } from '../../core/models/AHPModel';
import { generateModelId } from '../../storage/importModel';
import { resetTouchedForTests } from '../../account/records';
import { resetPendingWrites } from '../../account/pendingWrites';
import { resetNoticeStateForTests } from '../../lib/appNotices';
import { TOS_VERSION } from '../../lib/consent';
import { fake, resetFake, seedDoc } from '../fakes/fakeFirestore';
import { authState, emitAuth, makeUser, resetAuth, type FakeUser } from '../fakes/fakeAuth';


export const flush = () => act(async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
});

/** A fresh page: empty storage, fakes reset, module state reset, matchMedia stubbed. */
export function freshPage(): void {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  resetFake();
  resetAuth();
  resetTouchedForTests();
  resetPendingWrites();
  resetNoticeStateForTests();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
    dispatchEvent: () => false,
  }));
}

/** A decision on this browser, as v0.23.0 makes one (useAHP.createModel's three writes). */
export async function seedBrowserDecision(title: string, author = 'user-local-1', id = generateModelId()): Promise<string> {
  localStorage.setItem('ahp/sessionUserId', author);
  const local = new LocalStorageAdapter();
  await local.createModel(id, createModelDoc(title, `Goal of ${title}`, author), createStructureDoc());
  await local.addCollaborator(id, createCollaboratorDoc(author, 'owner', true));
  await local.createResponse(id, createResponseDoc(author));
  resetTouchedForTests(); // made by an earlier page, not this one
  return id;
}

/** A decision in the fake account. `owner` owns it; `members` adds others. */
export function seedAccountDecision(
  id: string,
  title: string,
  owner: string,
  members: Record<string, 'editor' | 'viewer'> = {},
): void {
  const collaborators = [
    { userId: owner, role: 'owner', isVoting: true },
    ...Object.entries(members).map(([u, r]) => ({ userId: u, role: r, isVoting: true })),
  ];
  const responses: Record<string, unknown> = {};
  for (const c of collaborators) responses[c.userId] = createResponseDoc(c.userId);
  seedDoc(`spertahp_projects/${id}`, {
    owner,
    members: { [owner]: 'owner', ...members },
    title,
    goal: '',
    createdBy: owner,
    createdAt: 1_700_000_000_000,
    updatedAt: '2026-12-01T00:00:00.000Z',
    status: 'draft',
    completionTier: 3,
    synthesisStatus: null,
    disagreementConfig: { preset: 'standard', thresholds: { agreement: 0.1, mild: 0.2 } },
    publishedSynthesisId: null,
    criteria: [],
    alternatives: [],
    structureVersion: 1,
    collaborators,
    responses,
    synthesis: null,
    order: 0,
    _originRef: 'ws-account',
    _changeLog: [],
    schemaVersion: 1,
  });
}

/** The person's Terms acceptance on record, as an earlier session left it. */
export function seedAcceptance(uid: string): void {
  seedDoc(`users/${uid}`, { tosVersion: TOS_VERSION, privacyPolicyVersion: TOS_VERSION, appId: 'spert-ahp' });
}

export function mountApp() {
  return render(
    <AuthProvider>
      <StorageProvider>
        <App />
      </StorageProvider>
    </AuthProvider>,
  );
}

export const chip = () => document.querySelector('[data-sf="chip"]') as HTMLButtonElement;
export const accountDialog = () => document.querySelector('[data-sf="account"]') as HTMLElement | null;
export const uploadDialog = () => document.querySelector('[data-sf="upload"]') as HTMLElement | null;
export const tileTitles = () =>
  Array.from(document.querySelectorAll('[data-sf="tiles"] [aria-label^="Load decision: "]')).map((e) =>
    (e.getAttribute('aria-label') ?? '').replace('Load decision: ', ''),
  );

/**
 * An interactive sign-in through the Account dialog: chip, Google, and (if no acceptance is stored here) the Terms
 * dialog. Returns once the page has settled.
 */
export async function signInInteractive(user: FakeUser): Promise<void> {
  authState.nextPopup = { user };
  fireEvent.click(chip());
  await waitFor(() => expect(accountDialog()).not.toBeNull());
  fireEvent.click(within(accountDialog()!).getByRole('button', { name: 'Sign in with Google' }));
  const terms = screen.queryByRole('dialog', { name: 'Enable Cloud Storage' });
  if (terms) {
    fireEvent.click(within(terms).getByRole('checkbox'));
    fireEvent.click(within(terms).getByRole('button', { name: 'Enable Cloud Storage' }));
  }
  await flush();
}

/** A restore: Firebase reports the persisted user, as at a page load with a live session. */
export async function restore(user: FakeUser): Promise<void> {
  await act(async () => {
    emitAuth(user);
  });
  await flush();
}

/** Every key and value in both stores, sorted. */
export function snapshotStorage(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const store of [localStorage, sessionStorage]) {
    const tag = store === localStorage ? 'local' : 'session';
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)!;
      out[`${tag}:${k}`] = store.getItem(k)!;
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

export { fake, emitAuth, makeUser, authState };

/** The Account dialog's "Sign out", and (when asked, §8.1) the chosen answer. */
export async function signOutViaDialog(answer?: 'Stay signed in' | 'Keep them in this browser and sign out' | 'Sign out anyway'): Promise<void> {
  fireEvent.click(chip());
  await waitFor(() => expect(accountDialog()).not.toBeNull());
  await act(async () => {
    fireEvent.click(within(accountDialog()!).getByRole('button', { name: 'Sign out' }));
  });
  await flush();
  if (answer) {
    const q = await screen.findByRole('alertdialog', {}, { timeout: 8000 });
    await act(async () => {
      fireEvent.click(within(q).getByRole('button', { name: answer }));
    });
    await flush();
  }
}

export async function openTile(title: string): Promise<void> {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: `Load decision: ${title}` }));
  });
  await flush();
}

/** All account documents' paths written since `from` (fake.log), filtered to decisions and settings. */
export function decisionOrSettingsWrites(): string[] {
  return fake.log.filter((l) => /spertahp_(projects|settings)\//.test(l));
}

/** The page's single h1 text. */
export function h1(): string {
  return screen.getAllByRole('heading', { level: 1 })[0]?.textContent ?? '';
}

/** Mark the browser as already adopted (both phases' prerequisites), as v0.23.0 leaves it after its first load. */
export function seedAdopted(oldMode: 'local' | 'local-signed-in' | 'cloud' = 'local'): void {
  localStorage.setItem('ahp/acct/boot', '1');
  localStorage.setItem('ahp/acct/oldMode', oldMode);
}
