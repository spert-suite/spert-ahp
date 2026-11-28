// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { AuthContext } from '../../../contexts/AuthContext';
import { StorageContext } from '../../../contexts/StorageContext';
import type { CollaboratorDoc, CollaboratorRole, UseAHPReturn } from '../../../types/ahp';

// Sharing talks to Firestore and has its own owner gate; it is not what this file tests.
vi.mock('../SharingSection', () => ({ default: () => null }));

import ManagePanel from '../ManagePanel';

/**
 * v0.21.2 (FRAME26 follow-up A1): the Danger Zone, and its Delete Decision button, shows only to the decision's owner
 * in cloud storage, because the Firestore rules let only the owner delete. Local storage is unchanged.
 */
afterEach(() => cleanup());

const ME = 'me';

function collaborators(myRole: CollaboratorRole): CollaboratorDoc[] {
  return myRole === 'owner'
    ? [{ userId: ME, role: 'owner', isVoting: true }]
    : [{ userId: 'the-owner', role: 'owner', isVoting: true }, { userId: ME, role: myRole, isVoting: true }];
}

function setup(mode: 'cloud' | 'local', collabs: CollaboratorDoc[]) {
  const ahpState = {
    modelId: 'm1',
    model: { title: 'T', status: 'open', completionTier: 4, synthesisStatus: 'none', disagreementConfig: null },
    collaborators: collabs,
    updateModel: vi.fn(async () => {}),
    deleteModel: vi.fn(async () => {}),
  } as unknown as UseAHPReturn;
  const auth = { user: mode === 'cloud' ? { uid: ME } : null, loading: false, firebaseAvailable: false };
  const storageCtx = { mode, isCloudAvailable: mode === 'cloud', cloudDataLoaded: true, setCloudDataLoaded: () => {} };
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AuthContext.Provider value={auth as never}>
        <StorageContext.Provider value={storageCtx as never}>{children}</StorageContext.Provider>
      </AuthContext.Provider>
    );
  }
  render(<ManagePanel ahpState={ahpState} />, { wrapper: Wrapper });
}

const dangerZone = () => screen.queryByText('Danger Zone');
const deleteButton = () => screen.queryByRole('button', { name: 'Delete Decision' });

describe('the Danger Zone', () => {
  it('cloud, owner: shown, with Delete Decision', () => {
    setup('cloud', collaborators('owner'));
    expect(dangerZone()).not.toBeNull();
    expect(deleteButton()).not.toBeNull();
  });

  it.each(['editor', 'viewer'] as const)('cloud, %s: not shown', (role) => {
    setup('cloud', collaborators(role));
    expect(screen.getByText('Decision Settings')).toBeTruthy();
    expect(dangerZone()).toBeNull();
    expect(deleteButton()).toBeNull();
  });

  it('local, no collaborators: shown', () => {
    setup('local', []);
    expect(deleteButton()).not.toBeNull();
  });

  it('local, even if the list names someone else as owner: shown (local storage is unchanged)', () => {
    setup('local', collaborators('viewer'));
    expect(deleteButton()).not.toBeNull();
  });
});
