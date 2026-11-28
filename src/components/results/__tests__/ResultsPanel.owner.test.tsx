// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { AuthContext } from '../../../contexts/AuthContext';
import { StorageContext } from '../../../contexts/StorageContext';
import ResultsPanel from '../ResultsPanel';
import type { CollaboratorDoc, CollaboratorRole, UseAHPReturn } from '../../../types/ahp';

/**
 * v0.21.2 (FRAME26 follow-up A1): with no synthesis yet, Run Synthesis shows only to the decision's owner in cloud
 * storage, because the Firestore rules let only the owner write a synthesis. A collaborator's click failed, and on the
 * way marked the decision out of date. Other collaborators read "The owner of this decision runs the synthesis."
 * (William, 2026-11-28, W1). Local storage is unchanged, whatever its collaborator list holds.
 */
afterEach(() => cleanup());

const ME = 'me';
const OWNER = 'the-owner';

function collaborators(myRole: CollaboratorRole): CollaboratorDoc[] {
  return myRole === 'owner'
    ? [{ userId: ME, role: 'owner', isVoting: true }]
    : [{ userId: OWNER, role: 'owner', isVoting: true }, { userId: ME, role: myRole, isVoting: true }];
}

function setup(mode: 'cloud' | 'local', collabs: CollaboratorDoc[]) {
  const runSynthesis = vi.fn(async () => {});
  const ahpState = {
    modelId: 'm1',
    model: { title: 'T', synthesisStatus: 'none' },
    structure: { criteria: [], alternatives: [] },
    synthesis: null,
    collaborators: collabs,
    loading: false,
    error: null,
    runSynthesis,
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
  render(<ResultsPanel ahpState={ahpState} userId={ME} />, { wrapper: Wrapper });
  return { runSynthesis };
}

const runButton = () => screen.queryByRole('button', { name: 'Run Synthesis' });
const ownerLine = () => screen.queryByText('The owner of this decision runs the synthesis.');

describe('Run Synthesis, before the first synthesis', () => {
  it('cloud, owner: the button, and no owner line', () => {
    setup('cloud', collaborators('owner'));
    expect(screen.getByText('No synthesis results yet.')).toBeTruthy();
    expect(runButton()).not.toBeNull();
    expect(ownerLine()).toBeNull();
  });

  it.each(['editor', 'viewer'] as const)('cloud, %s: no button, and the owner line in its place', (role) => {
    setup('cloud', collaborators(role));
    expect(screen.getByText('No synthesis results yet.')).toBeTruthy();
    expect(runButton()).toBeNull();
    expect(ownerLine()).not.toBeNull();
  });

  it('local, no collaborators: the button', () => {
    setup('local', []);
    expect(runButton()).not.toBeNull();
    expect(ownerLine()).toBeNull();
  });

  it('local, even if the list names someone else as owner: the button (local storage is unchanged)', () => {
    setup('local', collaborators('editor'));
    expect(runButton()).not.toBeNull();
    expect(ownerLine()).toBeNull();
  });
});
