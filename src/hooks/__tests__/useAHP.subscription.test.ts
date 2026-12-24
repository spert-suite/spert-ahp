// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * Regression tests for the Firestore subscription decode path in useAHP.
 * Uses a stub StorageAdapter so we can fire synthetic subscription callbacks
 * that simulate Firestore onSnapshot payloads.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React from 'react';
import { useAHP } from '../useAHP';
import { TestProvidersWithAdapter } from '../../__tests__/test-utils';
import type {
  CollaboratorDoc,
  ComparisonMap,
  ModelDoc,
  ResponseDoc,
  StorageAdapter,
  StructureDoc,
  SynthesisBundle,
} from '../../types/ahp';

function makeMeta(overrides: Partial<ModelDoc> = {}): ModelDoc {
  return {
    title: 'Subscription Test',
    goal: 'Goal',
    createdBy: 'alice',
    createdAt: 1_700_000_000_000,
    status: 'open',
    completionTier: 4,
    synthesisStatus: null,
    disagreementConfig: { preset: 'standard', thresholds: { agreement: 0.15, mild: 0.35 } },
    publishedSynthesisId: null,
    _originRef: 'ws-origin',
    _changeLog: [],
    resultsVisibility: { showAggregatedToVoters: false, showOwnRankingsToVoters: true },
    ...overrides,
  };
}

function makeStructure(): StructureDoc {
  return {
    criteria: [{ id: 'c1', label: 'C1', description: '' }],
    alternatives: [{ id: 'a1', label: 'A1', description: '' }],
    structureVersion: 1,
  };
}

interface Fixture {
  adapter: StorageAdapter;
  fireSubscription: (rawDoc: Record<string, unknown>) => void;
}

function buildStubAdapter(initialMeta: ModelDoc, initialStructure: StructureDoc): Fixture {
  let subscriptionCallback: ((data: unknown) => void) | null = null;
  const adapter: StorageAdapter = {
    createModel: async () => {},
    createModelFromBundle: async () => {},
    replaceModelFromBundle: async () => {},
    getModel: async () => ({ meta: initialMeta, structure: initialStructure }),
    updateModel: async () => {},
    deleteModel: async () => {},
    listModels: async () => [],
    getStructure: async () => initialStructure,
    updateStructure: async () => {},
    addCollaborator: async () => {},
    getCollaborators: async () => [],
    updateCollaborator: async () => {},
    removeCollaborator: async () => {},
    leaveModel: async () => {},
    getResponse: async () => null,
    createResponse: async () => {},
    updateResponse: async () => {},
    saveComparisons: async (_m: string, _u: string, _l: string, _c: ComparisonMap) => {},
    saveSynthesis: async (_m: string, _id: string, _d: Partial<SynthesisBundle>) => {},
    getSynthesis: async () => null,
    subscribeModel: (_id, cb) => {
      subscriptionCallback = cb;
      return () => {
        subscriptionCallback = null;
      };
    },
    // The rest of the interface (v0.20.0: the stub had fallen 8 methods behind, unseen while `tsc -b` skipped tests).
    reorderModels: async () => {},
    listPendingInvites: async () => [],
    revokeInvite: async () => {},
    resendInvite: async () => {},
    updateInvite: async () => {},
    hasLocalProjects: async () => false,
  };
  return {
    adapter,
    fireSubscription: (rawDoc) => {
      if (!subscriptionCallback) throw new Error('No active subscription');
      subscriptionCallback(rawDoc);
    },
  };
}

describe('useAHP subscription handler — meta reconstruction', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('preserves resultsVisibility when replacing meta (regression)', async () => {
    const initialMeta = makeMeta();
    const { adapter, fireSubscription } = buildStubAdapter(initialMeta, makeStructure());

    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(TestProvidersWithAdapter, { adapter, children });

    const { result } = renderHook(() => useAHP('alice'), { wrapper });

    await act(async () => {
      await result.current.loadModel('stub-model');
    });

    // Fire a subscription update where the remote doc sets resultsVisibility
    // to explicit non-default values.
    await act(async () => {
      fireSubscription({
        title: 'Subscription Test',
        goal: 'Goal',
        createdBy: 'alice',
        createdAt: 1_700_000_000_000,
        status: 'open',
        completionTier: 4,
        synthesisStatus: null,
        disagreementConfig: initialMeta.disagreementConfig,
        publishedSynthesisId: null,
        _originRef: 'ws-origin',
        _changeLog: [],
        resultsVisibility: { showAggregatedToVoters: true, showOwnRankingsToVoters: false },
        criteria: [{ id: 'c1', label: 'C1', description: '' }],
        alternatives: [{ id: 'a1', label: 'A1', description: '' }],
        structureVersion: 1,
        collaborators: [] as CollaboratorDoc[],
        responses: {} as Record<string, ResponseDoc>,
        synthesis: null,
      });
    });

    expect(result.current.model?.resultsVisibility).toEqual({
      showAggregatedToVoters: true,
      showOwnRankingsToVoters: false,
    });
  });

  it('falls back to defaults when resultsVisibility is absent from the payload', async () => {
    const initialMeta = makeMeta();
    const { adapter, fireSubscription } = buildStubAdapter(initialMeta, makeStructure());

    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(TestProvidersWithAdapter, { adapter, children });

    const { result } = renderHook(() => useAHP('alice'), { wrapper });

    await act(async () => {
      await result.current.loadModel('stub-model');
    });

    await act(async () => {
      fireSubscription({
        title: 'Subscription Test',
        goal: 'Goal',
        createdBy: 'alice',
        createdAt: 1_700_000_000_000,
        status: 'open',
        completionTier: 4,
        synthesisStatus: null,
        disagreementConfig: initialMeta.disagreementConfig,
        publishedSynthesisId: null,
        _originRef: 'ws-origin',
        _changeLog: [],
        // resultsVisibility intentionally missing
        criteria: [{ id: 'c1', label: 'C1', description: '' }],
        alternatives: [{ id: 'a1', label: 'A1', description: '' }],
        structureVersion: 1,
        collaborators: [],
        responses: {},
        synthesis: null,
      });
    });

    expect(result.current.model?.resultsVisibility).toEqual({
      showAggregatedToVoters: false,
      showOwnRankingsToVoters: true,
    });
  });

  it('v0.23.6: an update that brings nothing new changes nothing: the page keeps every object it has, and is not drawn again', async () => {
    const { adapter, fireSubscription } = buildStubAdapter(makeMeta(), makeStructure());
    const wrapper = ({ children }: { children: React.ReactNode }) => React.createElement(TestProvidersWithAdapter, { adapter, children });
    let drawn = 0;
    const { result } = renderHook(() => { drawn++; return useAHP('alice'); }, { wrapper });
    await act(async () => { await result.current.loadModel('stub-model'); });
    const alice = { userId: 'alice', status: 'in_progress', criteriaMatrix: { '0,1': 3 }, alternativeMatrices: { c1: { '0,1': 5 } }, cr: {}, lastModifiedAt: 1 };
    const update = (order: (x: object) => object, goal = 'Goal') => order({
      ...makeMeta({ goal }), ...makeStructure(), members: { alice: 'owner' }, owner: 'alice', synthesis: null,
      collaborators: [order({ userId: 'alice', role: 'owner', isVoting: true })], responses: { alice: order(alice) },
    }) as Record<string, unknown>;
    const reversed = (x: object) => Object.fromEntries(Object.entries(x).reverse());
    await act(async () => { fireSubscription(update((x) => x)); });
    const [before, times] = [result.current, drawn];
    await act(async () => { fireSubscription(update(reversed)); });
    expect(drawn).toBe(times);
    expect(result.current).toBe(before);
    await act(async () => { fireSubscription(update(reversed, 'Another')); });
    expect(result.current.model!.goal).toBe('Another');
    for (const part of ['structure', 'responses', 'storedResponses', 'collaborators', 'membership'] as const) expect(result.current[part], part).toBe(before[part]);
  });

  it('I2: dispatches RESET when spert:access-revoked fires for the open model', async () => {
    const meta = makeMeta();
    const structure = makeStructure();
    const { adapter } = buildStubAdapter(meta, structure);

    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(TestProvidersWithAdapter, { adapter, children });

    const { result } = renderHook(() => useAHP('user-a'), { wrapper });

    await act(async () => { await result.current.loadModel('model-1'); });
    expect(result.current.modelId).toBe('model-1');

    act(() => {
      window.dispatchEvent(
        new CustomEvent('spert:access-revoked', { detail: { modelId: 'model-1' } }),
      );
    });

    expect(result.current.modelId).toBeNull();
    expect(result.current.model).toBeNull();
  });

  it('I2: ignores spert:access-revoked for a different model', async () => {
    const meta = makeMeta();
    const structure = makeStructure();
    const { adapter } = buildStubAdapter(meta, structure);

    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(TestProvidersWithAdapter, { adapter, children });

    const { result } = renderHook(() => useAHP('user-a'), { wrapper });

    await act(async () => { await result.current.loadModel('model-1'); });
    expect(result.current.modelId).toBe('model-1');

    act(() => {
      window.dispatchEvent(
        new CustomEvent('spert:access-revoked', { detail: { modelId: 'other-model' } }),
      );
    });

    // State must be unchanged
    expect(result.current.modelId).toBe('model-1');
  });
});
