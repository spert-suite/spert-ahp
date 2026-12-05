// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.21.7 (A-01 C), through the real App: after a Leave the decision's view is left for Decisions, which shows
 * "You left “‹name›”." and reloads its one-shot list (listModels), so the decision is gone from it. The cloud delete is
 * never called. The notice goes at the next navigation. A refused Leave leaves the person where they were.
 *
 * ManagePanel is a stub here: the button, gate and confirm are SharingSection.leave.test.tsx's. The stub calls
 * exactly what SharingSection's LeaveDecision calls: ahpState.leaveModel, then onLeft(name).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComparisonMap, ModelDoc, ModelIndexEntry, StorageAdapter, SynthesisBundle, UseAHPReturn } from '../types/ahp';

vi.mock('../components/settings/ManagePanel', () => ({
  default: ({ ahpState, onLeft }: { ahpState: UseAHPReturn; onLeft?: (name: string) => void }) => (
    <button
      type="button"
      onClick={() => {
        ahpState.leaveModel().then(
          () => onLeft?.(ahpState.model?.title ?? ''),
          () => {},
        );
      }}
    >
      Stub leave
    </button>
  ),
}));

import App from '../App';
import { TestProvidersWithAdapter } from './test-utils';

const meta: ModelDoc = {
  title: 'Pick a vendor',
  goal: '',
  createdBy: 'owner',
  createdAt: 1,
  status: 'open',
  completionTier: 4,
  synthesisStatus: null,
  disagreementConfig: { preset: 'standard', thresholds: { agreement: 0.15, mild: 0.35 } },
  publishedSynthesisId: null,
  _originRef: 'ws',
  _changeLog: [],
};
const entry: ModelIndexEntry = { modelId: 'm1', title: 'Pick a vendor', status: 'open', createdAt: 1, role: 'editor' };

function makeAdapter(leave: () => Promise<void>) {
  let left = false;
  const deleteModel = vi.fn(async () => {});
  const listModels = vi.fn(async () => (left ? [] : [entry]));
  const leaveModel = vi.fn(async () => {
    await leave();
    left = true;
  });
  const adapter: StorageAdapter = {
    createModel: async () => {},
    createModelFromBundle: async () => {},
    replaceModelFromBundle: async () => {},
    getModel: async () => ({ meta, structure: { criteria: [], alternatives: [], structureVersion: 1 } }),
    updateModel: async () => {},
    deleteModel,
    listModels,
    getStructure: async () => null,
    updateStructure: async () => {},
    addCollaborator: async () => {},
    getCollaborators: async () => [],
    updateCollaborator: async () => {},
    removeCollaborator: async () => {},
    leaveModel,
    getResponse: async () => null,
    createResponse: async () => {},
    updateResponse: async () => {},
    saveComparisons: async (_m: string, _u: string, _l: string, _c: ComparisonMap) => {},
    getComparisons: async () => ({}) as ComparisonMap,
    saveSynthesis: async (_m: string, _id: string, _d: Partial<SynthesisBundle>) => {},
    getSynthesis: async () => null,
    subscribeModel: () => () => {},
    reorderModels: async () => {},
    listPendingInvites: async () => [],
    revokeInvite: async () => {},
    resendInvite: async () => {},
    updateInvite: async () => {},
    hasLocalProjects: async () => false,
  };
  return { adapter, deleteModel, listModels, leaveModel };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
    dispatchEvent: () => false,
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const navRow = () => screen.getByRole('navigation');
const go = (label: string) => fireEvent.click(within(navRow()).getByRole('button', { name: label }));
const h1 = () => screen.getByRole('heading', { level: 1 }).textContent;
const notice = () => screen.queryByText('You left “Pick a vendor”.');

async function openAndManage(adapter: StorageAdapter) {
  render(<TestProvidersWithAdapter adapter={adapter}><App /></TestProvidersWithAdapter>);
  fireEvent.click(await screen.findByText('Pick a vendor'));
  await waitFor(() => expect(within(navRow()).queryByRole('button', { name: 'Manage' })).not.toBeNull());
  go('Manage');
  await waitFor(() => expect(h1()).toBe('Pick a vendor'));
}

describe('after a Leave', () => {
  it('returns to Decisions, says "You left", reloads the list without the decision, and never deletes', async () => {
    const f = makeAdapter(async () => {});
    await openAndManage(f.adapter);
    const listsBefore = f.listModels.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Stub leave' }));

    await waitFor(() => expect(h1()).toBe('Decisions'));
    const status = await screen.findByRole('status');
    expect(status.textContent).toBe('You left “Pick a vendor”.');
    expect(f.listModels.mock.calls.length).toBeGreaterThan(listsBefore);
    await waitFor(() => expect(screen.queryByText('Pick a vendor')).toBeNull());
    expect(within(navRow()).queryByRole('button', { name: 'Manage' })).toBeNull();
    expect(f.leaveModel).toHaveBeenCalledWith('m1');
    expect(f.deleteModel).not.toHaveBeenCalled();
  });

  it('the notice goes at the next navigation', async () => {
    const f = makeAdapter(async () => {});
    await openAndManage(f.adapter);
    fireEvent.click(screen.getByRole('button', { name: 'Stub leave' }));
    await waitFor(() => expect(notice()).not.toBeNull());
    go('Settings');
    go('Decisions');
    expect(notice()).toBeNull();
  });
});

describe('a refused Leave', () => {
  it('stays on the decision; no notice, no reload, no delete', async () => {
    const f = makeAdapter(async () => {
      throw Object.assign(new Error('x'), { code: 'permission-denied' });
    });
    await openAndManage(f.adapter);
    fireEvent.click(screen.getByRole('button', { name: 'Stub leave' }));
    await waitFor(() => expect(f.leaveModel).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(h1()).toBe('Pick a vendor');
    expect(notice()).toBeNull();
    expect(f.deleteModel).not.toHaveBeenCalled();
  });
});
