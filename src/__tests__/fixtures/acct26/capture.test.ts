// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T12 fixture capture. Runs ONCE, against v0.22.0's own code (8620192), and is deleted by the adoption commit:
 * the JSON it writes stays, and git history keeps this file beside the code it drove (README.md here).
 *
 * Each state is produced by the release's own modules in jsdom, against the rules-faithful fake Firestore:
 * LocalStorageAdapter, uploadLocalToCloud, performSignOutWithCleanup, recordLocalAcceptance / setWritePending,
 * captureInviteTokenFromUrl, dismissUploadOffers, useSession. Three values are written as literals, each the exact
 * value the old code writes: `ahp/storageMode` (StorageContext.tsx:84, 120, whose provider needs a signed-in React
 * tree), and the per-device preferences `spert-theme` and `spert_firstRun_seen`. Nothing comes from a real browser or
 * from Firestore.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderHook } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../../fakes/fakeAuth')).authModule);
vi.mock('../../../lib/firebase', async () => (await import('../../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../../lib/callables', () => ({
  callRevokeInvite: vi.fn(),
  callResendInvite: vi.fn(),
  callUpdateInvite: vi.fn(),
  callSendInvitationEmail: vi.fn(),
  callClaimPendingInvitations: vi.fn(),
}));

import { fake, resetFake } from '../../fakes/fakeFirestore';
import { emitAuth, makeUser, resetAuth } from '../../fakes/fakeAuth';
import { LocalStorageAdapter } from '../../../storage/LocalStorageAdapter';
import { FirestoreAdapter } from '../../../storage/FirestoreAdapter';
import { uploadLocalToCloud, uploadOneModel } from '../../../storage/migration';
import { performSignOutWithCleanup } from '../../../lib/performSignOutWithCleanup';
import { recordConfirmedCloudIds } from '../../../storage/confirmedCloudIds';
import { recordLocalAcceptance, setWritePending } from '../../../lib/consent';
import { captureInviteTokenFromUrl } from '../../../lib/captureInviteTokenFromUrl';
import { dismissUploadOffers } from '../../../storage/uploadOfferDismissals';
import { useSession, getOrCreateWorkspaceId } from '../../../hooks/useSession';
import { registerSignOutCleanup, clearSignOutCleanupRegistry } from '../../../lib/signOutCleanupRegistry';
import { createModelDoc, createStructureDoc, createCollaboratorDoc, createResponseDoc } from '../../../core/models/AHPModel';
import { generateModelId } from '../../../storage/importModel';

const OUT = dirname(fileURLToPath(import.meta.url));
const U = 'uid-u';
const V = 'uid-v';

function dump(store: Storage): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i)!;
    out[k] = store.getItem(k)!;
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

function save(name: string, description: string): void {
  const account: Record<string, unknown> = {};
  for (const [path, data] of fake.docs) if (path.startsWith('spertahp_projects/')) account[path] = data;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(
    join(OUT, `${name}.json`),
    JSON.stringify(
      { name, description, capturedAt: '8620192 (v0.22.0)', local: dump(localStorage), session: dump(sessionStorage), account },
      null,
      2,
    ) + '\n',
  );
}

/** A decision as v0.22.0's useAHP.createModel makes it, on the browser store. */
async function makeLocalDecision(title: string): Promise<string> {
  const { result } = renderHook(() => useSession());
  const sid = result.current.userId;
  const id = generateModelId();
  const local = new LocalStorageAdapter();
  await local.createModel(id, createModelDoc(title, `Goal of ${title}`, sid), createStructureDoc());
  await local.addCollaborator(id, createCollaboratorDoc(sid, 'owner', true));
  await local.createResponse(id, createResponseDoc(sid));
  await local.saveComparisons(id, sid, 'criteria', {});
  return id;
}

function prefs(): void {
  localStorage.setItem('spert-theme', 'dark');
  localStorage.setItem('spert_firstRun_seen', 'true');
  localStorage.setItem('ahp/suppressLocalStorageWarning', 'true');
  localStorage.setItem('ahp/exportAttribution', JSON.stringify({ name: 'Ana Ruiz', identifier: 'S1234' }));
  getOrCreateWorkspaceId();
}

function signIn(uid: string): void {
  emitAuth(makeUser(uid));
  recordLocalAcceptance();
}

async function upload(uid: string): Promise<void> {
  const { result } = renderHook(() => useSession());
  const res = await uploadLocalToCloud(new LocalStorageAdapter(), new FirestoreAdapter(uid), result.current.userId, uid);
  expect(res.errors).toEqual([]);
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetFake();
  resetAuth();
  clearSignOutCleanupRegistry();
  // StorageContext.tsx:83-86's registered callback: a sign-out resets the mode to local.
  registerSignOutCleanup(() => localStorage.setItem('ahp/storageMode', 'local'));
});

describe('ACCT26 T12 fixtures, captured from v0.22.0 (8620192)', () => {
  it('F1 signed-out local', async () => {
    prefs();
    await makeLocalDecision('Laptop');
    await makeLocalDecision('Vendor');
    save('F1-signed-out-local', 'Never signed in; two decisions and every per-device preference.');
  });

  it('F2 signed-in local', async () => {
    prefs();
    await makeLocalDecision('Laptop');
    localStorage.setItem('ahp/storageMode', 'local');
    signIn(U);
    await makeLocalDecision('Made while signed in');
    save('F2-signed-in-local', 'Signed in as uid-u with local storage chosen; one decision from before and one made signed in.');
  });

  it('F3 cloud with copies kept after an upload (S1)', async () => {
    prefs();
    await makeLocalDecision('Laptop');
    await makeLocalDecision('Vendor');
    signIn(U);
    await upload(U);
    localStorage.setItem('ahp/storageMode', 'cloud');
    save('F3-cloud-after-upload', 'uid-u uploaded both (ids kept); the browser copies remain; signed in, cloud mode.');
  });

  it('F4 cloud first-load pending', async () => {
    prefs();
    await makeLocalDecision('Laptop');
    localStorage.setItem('ahp/storageMode', 'cloud');
    recordLocalAcceptance();
    setWritePending();
    save('F4-cloud-first-load-pending', 'Cloud mode, Terms accepted, the pre-popup flag set: the page died mid sign-in.');
  });

  it('F5 cloud mode signed out after an invite landing', async () => {
    window.history.replaceState({}, '', '/?invite=tok-123');
    captureInviteTokenFromUrl(true);
    localStorage.setItem('ahp/storageMode', 'cloud');
    await makeLocalDecision('Made after the invite link');
    save('F5-cloud-signed-out-invite', 'Invite pre-flip to cloud with no session; one decision made signed out.');
  });

  it('F6 after a voluntary cloud sign-out', async () => {
    prefs();
    await makeLocalDecision('Laptop');
    signIn(U);
    await upload(U);
    localStorage.setItem('ahp/storageMode', 'cloud');
    await performSignOutWithCleanup({ localModels: 'all' });
    save('F6-after-voluntary-signout', "The person's own cloud sign-out ('all'): browser decisions and attribution gone.");
  });

  it('F7 after an involuntary sign-out with a partial delete', async () => {
    prefs();
    const a = await makeLocalDecision('Uploaded');
    signIn(U);
    await upload(U);
    await makeLocalDecision('Never uploaded');
    localStorage.setItem('ahp/storageMode', 'cloud');
    recordConfirmedCloudIds([a]);
    emitAuth(null);
    await performSignOutWithCleanup();
    save('F7-after-involuntary-signout', "Revoked session ('confirmedInCloud'): the uploaded copy deleted, the other kept.");
  });

  it('F8 a copy another account uploaded and shared (S3)', async () => {
    const id = await makeLocalDecision('Shared plan');
    signIn(V);
    const { result } = renderHook(() => useSession());
    const out = await uploadOneModel(new LocalStorageAdapter(), new FirestoreAdapter(V), result.current.userId, V, id);
    expect(out.status).toBe('uploaded');
    // The owner shares it with uid-u (the invitation Cloud Function's Admin write, done here directly).
    const path = `spertahp_projects/${id}`;
    const doc = fake.docs.get(path)!;
    fake.docs.set(path, {
      ...doc,
      members: { ...(doc['members'] as object), [U]: 'editor' },
      collaborators: [...(doc['collaborators'] as object[]), { userId: U, role: 'editor', isVoting: true }],
    });
    localStorage.setItem('ahp/storageMode', 'cloud');
    emitAuth(null);
    await performSignOutWithCleanup();
    save('F8-copy-shared-by-another', "uid-v uploaded it here and shared it with uid-u; uid-v's session lapsed with no list read.");
  });

  it('F9 uploaded, switched to local, then signed out (S2a)', async () => {
    await makeLocalDecision('Laptop');
    signIn(U);
    await upload(U);
    localStorage.setItem('ahp/storageMode', 'local');
    await performSignOutWithCleanup({ localModels: 'all' });
    save('F9-upload-then-local-signout', 'Local mode at sign-out: nothing deleted, so the uploaded copy remains.');
  });

  it('F10 tab dismissals and an invite token', async () => {
    const id = await makeLocalDecision('Kept on this browser');
    signIn(U);
    localStorage.setItem('ahp/storageMode', 'cloud');
    dismissUploadOffers(U, [id]);
    window.history.replaceState({}, '', '/?invite=tok-456');
    captureInviteTokenFromUrl(true);
    save('F10-session-dismissals-invite', '"Keep on this browser" in this tab, and a pending invite token.');
  });

  it('F11 an index entry whose meta is missing', async () => {
    const id = await makeLocalDecision('Half written');
    localStorage.removeItem(`ahp/models/${id}/meta`);
    await makeLocalDecision('Whole');
    save('F11-missing-meta', 'One decision lost its meta key (a quota failure, say); the index still names it.');
  });

  it('F12 an unknown ahp key', async () => {
    await makeLocalDecision('Laptop');
    localStorage.setItem('ahp/futureFeature', '{"v":1}');
    save('F12-unknown-key', 'A key no release of AHP before v0.23.0 wrote: unidentified (I1).');
  });
});
