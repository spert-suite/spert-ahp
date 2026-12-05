// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { User } from 'firebase/auth';
import { act, fireEvent, render, screen } from '@testing-library/react';

// v0.21.6 (A-01 E). Settings' upload and sign-out:
//  - part 2/3: a decision that fails to upload is shown by title with the reason; the flag stays unset and storage
//    does not switch to cloud (until v0.21.6: a green "Uploaded" banner, the flag set, the mode switched, and the
//    failed decision deleted at the next cloud sign-out);
//  - P3a: "Skip" keeps the listed decisions on this browser for this tab, so the Decisions page does not offer them;
//  - decision 11: in cloud mode, the person's own Sign out first names any decision not in their cloud and offers the
//    upload; nothing is deleted until they choose "Sign out and delete them".
// The REAL AuthProvider and cleanup; Firebase is mocked and the Firestore adapter's network methods are stubbed.

const { mockOnAuthStateChanged, mockFirebaseSignOut, authCb } = vi.hoisted(() => ({
  mockOnAuthStateChanged: vi.fn(),
  mockFirebaseSignOut: vi.fn(() => Promise.resolve()),
  authCb: { current: null as ((u: User | null) => Promise<void>) | null },
}));

vi.mock('firebase/auth', () => ({
  onAuthStateChanged: mockOnAuthStateChanged,
  signOut: mockFirebaseSignOut,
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
import { StorageContext, type StorageMode } from '../../../contexts/StorageContext';
import { LocalStorageAdapter } from '../../../storage/LocalStorageAdapter';
import { FirestoreAdapter } from '../../../storage/FirestoreAdapter';
import { getDismissedUploadOffers } from '../../../storage/uploadOfferDismissals';
import { TOS_VERSION } from '../../../lib/consent';
import { createModelDoc, createStructureDoc, createCollaboratorDoc } from '../../../core/models/AHPModel';
import { SIGN_OUT_DELETE, SIGN_OUT_WARNING_CHECKED, SIGN_OUT_WARNING_UNCHECKED } from '../uploadWording';
import StorageSection from '../StorageSection';
import type { StorageAdapter } from '../../../types/ahp';

const user = { uid: 'u1', email: 'a@b.edu', displayName: 'Pat Example', providerData: [] } as unknown as User;

async function seedLocal(id: string, title: string): Promise<void> {
  const local = new LocalStorageAdapter();
  await local.createModel(id, createModelDoc(title, 'Goal', 'session-1'), createStructureDoc());
  await local.addCollaborator(id, createCollaboratorDoc('session-1', 'owner', true));
}

async function renderSignedIn(mode: StorageMode, adapter: StorageAdapter, switchMode = vi.fn()) {
  render(
    <AuthProvider>
      <StorageContext.Provider
        value={{
          adapter,
          mode,
          isCloudAvailable: true,
          switchMode,
          cloudDataLoaded: true,
          setCloudDataLoaded: () => {},
        }}
      >
        <StorageSection />
      </StorageContext.Provider>
    </AuthProvider>,
  );
  await act(async () => {
    await authCb.current!(user);
  });
  return switchMode;
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.clearAllMocks();
  authCb.current = null;
  localStorage.setItem('ahp/sessionUserId', 'session-1');
  localStorage.setItem('ahp/tos-accepted-version', TOS_VERSION);
  mockOnAuthStateChanged.mockImplementation((_a: unknown, cb: (u: User | null) => Promise<void>) => {
    authCb.current = cb;
    return () => {};
  });
  vi.spyOn(FirestoreAdapter.prototype, 'getModel').mockResolvedValue(null);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('StorageSection — upload failures (A-01 E parts 2 and 3)', () => {
  it('a refused decision is shown by title, the flag stays unset, and the mode does not switch', async () => {
    await seedLocal('m-ok', 'Goes up');
    await seedLocal('m-bad', 'Gets refused');
    vi.spyOn(FirestoreAdapter.prototype, 'createModelFromBundle').mockImplementation(async (id: string) => {
      if (id === 'm-bad') throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    });
    const switchMode = await renderSignedIn('local', new LocalStorageAdapter());

    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /Cloud/ }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    });

    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Gets refused');
    expect(alert.textContent).toContain('This usually means it is already in another person’s account.');
    expect(alert.textContent).not.toContain('Goes up');
    expect(localStorage.getItem('ahp/hasUploadedToCloud')).toBeNull();
    expect(switchMode).not.toHaveBeenCalledWith('cloud');
  });

  it('when every decision uploads, the mode switches to cloud', async () => {
    await seedLocal('m-ok', 'Goes up');
    vi.spyOn(FirestoreAdapter.prototype, 'createModelFromBundle').mockResolvedValue(undefined);
    const switchMode = await renderSignedIn('local', new LocalStorageAdapter());

    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /Cloud/ }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    });

    expect(switchMode).toHaveBeenCalledWith('cloud');
    expect(localStorage.getItem('ahp/hasUploadedToCloud')).toBe('true');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('"Skip" keeps the listed decisions on this browser for this tab (P3a)', async () => {
    await seedLocal('m1', 'One');
    await renderSignedIn('local', new LocalStorageAdapter());

    await act(async () => {
      fireEvent.click(screen.getByRole('radio', { name: /Cloud/ }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    });

    expect(getDismissedUploadOffers('u1')).toEqual(new Set(['m1']));
  });
});

describe('StorageSection — the warning before sign-out (A-01 E, decision 11)', () => {
  function cloudAdapter(serverIds: string[] | Error): FirestoreAdapter {
    const adapter = new FirestoreAdapter('u1');
    vi.spyOn(adapter, 'listModelIdsFromServer').mockImplementation(async () => {
      if (serverIds instanceof Error) throw serverIds;
      return serverIds;
    });
    return adapter;
  }

  it('names a never-uploaded decision and deletes nothing until the person chooses', async () => {
    localStorage.setItem('ahp/storageMode', 'cloud');
    await seedLocal('m-local', 'Only on this browser');
    await renderSignedIn('cloud', cloudAdapter([]));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    });

    const warning = screen.getByRole('alertdialog');
    expect(warning.textContent).toContain(SIGN_OUT_WARNING_CHECKED);
    expect(warning.textContent).toContain('Only on this browser');
    expect(mockFirebaseSignOut).not.toHaveBeenCalled();
    expect(localStorage.getItem('ahp/models/m-local/meta')).not.toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: SIGN_OUT_DELETE }));
    });

    expect(mockFirebaseSignOut).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem('ahp/models/m-local/meta')).toBeNull();
  });

  it('Cancel keeps the person signed in and the decision on this browser', async () => {
    localStorage.setItem('ahp/storageMode', 'cloud');
    await seedLocal('m-local', 'Only on this browser');
    await renderSignedIn('cloud', cloudAdapter([]));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    });

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mockFirebaseSignOut).not.toHaveBeenCalled();
    expect(localStorage.getItem('ahp/models/m-local/meta')).not.toBeNull();
  });

  it('"Upload to my account" uploads the named decisions, then says they are safe', async () => {
    localStorage.setItem('ahp/storageMode', 'cloud');
    await seedLocal('m-local', 'Only on this browser');
    const serverIds: string[] = [];
    const adapter = new FirestoreAdapter('u1');
    vi.spyOn(adapter, 'listModelIdsFromServer').mockImplementation(async () => [...serverIds]);
    const create = vi.spyOn(adapter, 'createModelFromBundle').mockImplementation(async (id: string) => {
      serverIds.push(id);
    });
    await renderSignedIn('cloud', adapter);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Upload to my account' }));
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alertdialog').textContent).toContain('They are all in your cloud account now.');
    expect(mockFirebaseSignOut).not.toHaveBeenCalled();
  });

  it('every local decision already in the cloud: signs out with no warning', async () => {
    localStorage.setItem('ahp/storageMode', 'cloud');
    await seedLocal('m1', 'Uploaded earlier');
    await renderSignedIn('cloud', cloudAdapter(['m1', 'other']));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    });

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(mockFirebaseSignOut).toHaveBeenCalledTimes(1);
  });

  it('when the cloud cannot be checked (offline), names every local decision', async () => {
    localStorage.setItem('ahp/storageMode', 'cloud');
    await seedLocal('m1', 'Maybe uploaded');
    await renderSignedIn('cloud', cloudAdapter(new Error('offline')));

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    });

    const warning = screen.getByRole('alertdialog');
    expect(warning.textContent).toContain(SIGN_OUT_WARNING_UNCHECKED);
    expect(warning.textContent).toContain('Maybe uploaded');
    expect(mockFirebaseSignOut).not.toHaveBeenCalled();
  });
});
