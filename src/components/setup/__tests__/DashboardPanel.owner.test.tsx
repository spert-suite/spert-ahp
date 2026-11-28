// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { AuthContext } from '../../../contexts/AuthContext';
import { StorageContext } from '../../../contexts/StorageContext';
import DashboardPanel from '../DashboardPanel';
import type { CollaboratorRole, ModelIndexEntry, UseAHPReturn } from '../../../types/ahp';

/**
 * v0.21.2 (FRAME26 follow-up A1): a decision tile's delete button shows only on the decisions you own in cloud
 * storage, because the Firestore rules let only the owner delete. In local storage every tile keeps it.
 */
afterEach(() => cleanup());

function tile(title: string, role: CollaboratorRole, order: number): ModelIndexEntry {
  return { modelId: `m-${title}`, title, status: 'open', createdAt: 1_790_000_000_000, order, role };
}

const MODELS = [tile('Owned', 'owner', 0), tile('Edited', 'editor', 1), tile('Viewed', 'viewer', 2)];

function setup(mode: 'cloud' | 'local', models: ModelIndexEntry[]) {
  const storage = {
    listModels: vi.fn(async () => models),
    reorderModels: vi.fn(async () => {}),
    deleteModel: vi.fn(async () => {}),
  };
  const ahpState = { storage, loadModel: vi.fn(async () => {}), createModel: vi.fn(async () => {}) } as unknown as UseAHPReturn;
  const auth = { user: mode === 'cloud' ? { uid: 'me' } : null, loading: false, firebaseAvailable: false };
  const storageCtx = { adapter: storage, mode, isCloudAvailable: mode === 'cloud', cloudDataLoaded: true, setCloudDataLoaded: () => {} };
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AuthContext.Provider value={auth as never}>
        <StorageContext.Provider value={storageCtx as never}>{children}</StorageContext.Provider>
      </AuthContext.Provider>
    );
  }
  render(<DashboardPanel ahpState={ahpState} userId="me" onDecisionOpened={() => {}} />, { wrapper: Wrapper });
}

const trash = (title: string) => screen.queryByRole('button', { name: `Delete decision: ${title}` });

describe('the tile’s delete button', () => {
  it('cloud: only on the tile you own, not on the ones you edit or view', async () => {
    setup('cloud', MODELS);
    await screen.findByRole('button', { name: 'Load decision: Owned' });
    expect(trash('Owned')).not.toBeNull();
    expect(trash('Edited')).toBeNull();
    expect(trash('Viewed')).toBeNull();
  });

  it('local: on every tile, whatever role the entry carries (local storage is unchanged)', async () => {
    setup('local', MODELS);
    await screen.findByRole('button', { name: 'Load decision: Owned' });
    expect(trash('Owned')).not.toBeNull();
    expect(trash('Edited')).not.toBeNull();
    expect(trash('Viewed')).not.toBeNull();
  });
});
