// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { useEffect } from 'react';
import type { User } from 'firebase/auth';
import { act, fireEvent, render, screen } from '@testing-library/react';

// v0.21.6 (A-01 E part 4). In cloud mode, on load, every decision saved in this browser whose id is not in the
// person's cloud is offered for upload again WHATEVER the "already uploaded" flag says; each is an explicit choice and
// nothing uploads by default; a decision the cloud holds is never offered; a failed server read offers nothing.
// The REAL AuthProvider and StorageProvider; Firebase is mocked and the adapter's network methods are stubbed.

const { mockOnAuthStateChanged, authCb } = vi.hoisted(() => ({
  mockOnAuthStateChanged: vi.fn(),
  authCb: { current: null as ((u: User | null) => Promise<void>) | null },
}));

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: mockOnAuthStateChanged,
  signOut: vi.fn(() => Promise.resolve()),
  signInWithPopup: vi.fn(),
  OAuthProvider: vi.fn(),
  GoogleAuthProvider: vi.fn(),
}));

vi.mock('../../../lib/firebase', () => ({
  auth: { __mock: true },
  db: null,
  functions: null,
  isFirebaseAvailable: true,
  INVITE_CLAIM_SETTLED_EVENT: 'spert:invite-claim-settled',
}));

vi.mock('../../../lib/callables', () => ({
  callClaimPendingInvitations: vi.fn(() => Promise.resolve({ claimed: [] })),
}));

vi.mock('../../../lib/profileWrites', () => ({
  writeSpertahpProfile: vi.fn(),
  writeSpertsuiteProfile: vi.fn(),
}));

vi.mock('../../../lib/featureFlags', () => ({ INVITATIONS_ENABLED: false }));

import { AuthProvider } from '../../../contexts/AuthContext';
import { StorageProvider, useStorage } from '../../../contexts/StorageContext';
import { LocalStorageAdapter } from '../../../storage/LocalStorageAdapter';
import { FirestoreAdapter } from '../../../storage/FirestoreAdapter';
import { getDismissedUploadOffers } from '../../../storage/uploadOfferDismissals';
import { TOS_VERSION } from '../../../lib/consent';
import { createModelDoc, createStructureDoc, createCollaboratorDoc } from '../../../core/models/AHPModel';
import { OFFER_BODY, OFFER_HEADING } from '../../settings/uploadWording';
import LocalUploadOffer from '../LocalUploadOffer';

const user = { uid: 'u1', email: 'a@b.edu', displayName: 'Pat Example', providerData: [] } as unknown as User;

async function seedLocal(id: string, title: string): Promise<void> {
  const local = new LocalStorageAdapter();
  await local.createModel(id, createModelDoc(title, 'Goal', 'session-1'), createStructureDoc());
  await local.addCollaborator(id, createCollaboratorDoc('session-1', 'owner', true));
}

/** Stands in for DashboardPanel's mount-time list load, which opens the cloudDataLoaded gate once per adapter. */
function CloudLoaded() {
  const { mode, adapter, setCloudDataLoaded } = useStorage();
  useEffect(() => {
    if (mode === 'cloud') setCloudDataLoaded(true);
  }, [mode, adapter, setCloudDataLoaded]);
  return <p>mode: {mode}</p>;
}

const onUploaded = vi.fn();

function app() {
  return render(
    <AuthProvider>
      <StorageProvider>
        <CloudLoaded />
        <LocalUploadOffer onUploaded={onUploaded} />
      </StorageProvider>
    </AuthProvider>,
  );
}

async function signIn() {
  await act(async () => {
    await authCb.current!(user);
  });
}

let serverIds: string[] | Error;
let createSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  authCb.current = null;
  serverIds = [];
  localStorage.setItem('ahp/sessionUserId', 'session-1');
  localStorage.setItem('ahp/tos-accepted-version', TOS_VERSION);
  mockOnAuthStateChanged.mockImplementation((_a: unknown, cb: (u: User | null) => Promise<void>) => {
    authCb.current = cb;
    return () => {};
  });
  vi.spyOn(FirestoreAdapter.prototype, 'listModelIdsFromServer').mockImplementation(async () => {
    if (serverIds instanceof Error) throw serverIds;
    return serverIds;
  });
  vi.spyOn(FirestoreAdapter.prototype, 'getModel').mockResolvedValue(null);
  createSpy = vi.spyOn(FirestoreAdapter.prototype, 'createModelFromBundle').mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('LocalUploadOffer (A-01 E part 4)', () => {
  it('offers a local decision absent from the cloud even with the flag set, and uploads nothing until asked', async () => {
    localStorage.setItem('ahp/storageMode', 'cloud');
    localStorage.setItem('ahp/hasUploadedToCloud', 'true');
    await seedLocal('m-local', 'Left behind');
    app();
    await signIn();

    const offer = screen.getByRole('region', { name: OFFER_HEADING });
    expect(offer.textContent).toContain('Left behind');
    expect(offer.textContent).toContain(OFFER_BODY);
    expect(createSpy).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Upload to my account: Left behind' }));
    });

    expect(createSpy).toHaveBeenCalledTimes(1);
    expect(createSpy.mock.calls[0]![0]).toBe('m-local');
    expect(onUploaded).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('region', { name: OFFER_HEADING })).toBeNull();
  });

  it('the must-catch route: cloud selected while signed out, a decision made locally, then sign-in', async () => {
    localStorage.setItem('ahp/storageMode', 'cloud'); // left by an invite landing or a lapsed session
    app();
    await act(async () => {
      await authCb.current!(null); // the signed-out load
    });
    expect(screen.getByText('mode: local')).toBeTruthy();
    await seedLocal('m-new', 'Made while signed out'); // saved to this browser: the effective mode is local
    localStorage.setItem('ahp/tos-accepted-version', TOS_VERSION); // the startup null cleared it; sign-in accepts again

    await signIn();

    expect(screen.getByText('mode: cloud')).toBeTruthy();
    expect(screen.getByRole('region', { name: OFFER_HEADING }).textContent).toContain('Made while signed out');
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('never offers a decision the cloud already holds', async () => {
    localStorage.setItem('ahp/storageMode', 'cloud');
    await seedLocal('m-held', 'Already uploaded');
    serverIds = ['m-held'];
    app();
    await signIn();

    expect(screen.queryByRole('region', { name: OFFER_HEADING })).toBeNull();
    expect(screen.queryByText('Already uploaded')).toBeNull();
  });

  it('offers nothing when the cloud cannot be read from the server (offline)', async () => {
    localStorage.setItem('ahp/storageMode', 'cloud');
    await seedLocal('m-local', 'Maybe uploaded');
    serverIds = new Error('offline');
    app();
    await signIn();

    expect(screen.queryByRole('region', { name: OFFER_HEADING })).toBeNull();
  });

  it('"Keep on this browser" hides it for this tab and uploads nothing', async () => {
    localStorage.setItem('ahp/storageMode', 'cloud');
    await seedLocal('m-local', 'Kept here');
    app();
    await signIn();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Keep on this browser: Kept here' }));
    });

    expect(screen.queryByRole('region', { name: OFFER_HEADING })).toBeNull();
    expect(getDismissedUploadOffers('u1')).toEqual(new Set(['m-local']));
    expect(createSpy).not.toHaveBeenCalled();
    expect(localStorage.getItem('ahp/models/m-local/meta')).not.toBeNull();
  });

  it("a decision another account holds is shown as such and not offered again in this tab", async () => {
    localStorage.setItem('ahp/storageMode', 'cloud');
    await seedLocal('m-theirs', 'Previous user');
    createSpy.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }));
    app();
    await signIn();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Upload to my account: Previous user' }));
    });

    expect(screen.getByRole('alert').textContent).toContain('This usually means it is already in another person’s account.');
    expect(getDismissedUploadOffers('u1')).toEqual(new Set(['m-theirs']));
    expect(onUploaded).not.toHaveBeenCalled();
  });

  it('is absent in local mode', async () => {
    await seedLocal('m-local', 'Local only');
    app();
    await signIn();

    expect(screen.getByText('mode: local')).toBeTruthy();
    expect(screen.queryByRole('region', { name: OFFER_HEADING })).toBeNull();
  });
});
