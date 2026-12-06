// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.21.7 (A-01 C): useAHP's side of Leave decision.
 *  - `membership` (`owner`, `members`) comes from the cloud subscription; it is what the button is gated on.
 *  - After the write the decision is gone locally (RESET, the confirmed-ids record, its load notice), WITHOUT the cloud
 *    delete; a refused write rejects and changes nothing locally.
 *  - THE ORDER: the leaver's own subscription reports permission-denied (spert:access-revoked) either before or after
 *    the write's ack. While the Leave of that id is in flight the event is ignored, and the Leave decides.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import React from 'react';
import { useAHP } from '../useAHP';
import { TestProvidersWithAdapter } from '../../__tests__/test-utils';
import { clearConfirmedCloudIds, getConfirmedCloudIds, recordConfirmedCloudIds } from '../../storage/confirmedCloudIds';
import { isGuardedLoad, reportGuardedLoad } from '../../lib/cloudLoadNotices';
import type { ComparisonMap, ModelDoc, StorageAdapter, StructureDoc, SynthesisBundle } from '../../types/ahp';

const ME = 'member';
const OWNER = 'owner';
const ID = 'm1';

const meta: ModelDoc = {
  title: 'Shared decision',
  goal: 'Goal',
  createdBy: OWNER,
  createdAt: 1,
  status: 'open',
  completionTier: 4,
  synthesisStatus: null,
  disagreementConfig: { preset: 'standard', thresholds: { agreement: 0.15, mild: 0.35 } },
  publishedSynthesisId: null,
  _originRef: 'ws',
  _changeLog: [],
};
const structure: StructureDoc = { criteria: [], alternatives: [], structureVersion: 1 };

function rawDoc(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ...meta,
    criteria: [],
    alternatives: [],
    structureVersion: 1,
    collaborators: [
      { userId: OWNER, role: 'owner', isVoting: true },
      { userId: ME, role: 'editor', isVoting: true },
    ],
    responses: {},
    synthesis: null,
    owner: OWNER,
    members: { [OWNER]: 'owner', [ME]: 'editor' },
    ...extra,
  };
}

function build() {
  let fire: ((d: unknown) => void) | null = null;
  let settle: { resolve: () => void; reject: (e: unknown) => void } | null = null;
  const leaveModel = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        settle = { resolve, reject };
      }),
  );
  const deleteModel = vi.fn(async () => {});
  const adapter: StorageAdapter = {
    createModel: async () => {},
    createModelFromBundle: async () => {},
    replaceModelFromBundle: async () => {},
    getModel: async () => ({ meta, structure }),
    updateModel: async () => {},
    deleteModel,
    listModels: async () => [],
    getStructure: async () => structure,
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
    subscribeModel: (_id, cb) => {
      fire = cb;
      return () => {
        fire = null;
      };
    },
    reorderModels: async () => {},
    listPendingInvites: async () => [],
    revokeInvite: async () => {},
    resendInvite: async () => {},
    updateInvite: async () => {},
    hasLocalProjects: async () => false,
  };
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(TestProvidersWithAdapter, { adapter, children });
  const hook = renderHook(() => useAHP(ME), { wrapper });
  return {
    hook,
    leaveModel,
    deleteModel,
    fireSnapshot: (d: Record<string, unknown>) => {
      if (!fire) throw new Error('no subscription');
      fire(d);
    },
    ack: () => settle!.resolve(),
    refuse: (e: unknown) => settle!.reject(e),
  };
}

const revoke = (modelId = ID) =>
  window.dispatchEvent(new CustomEvent('spert:access-revoked', { detail: { modelId } }));

async function openShared(f: ReturnType<typeof build>) {
  await act(async () => {
    await f.hook.result.current.loadModel(ID);
  });
  act(() => f.fireSnapshot(rawDoc()));
}

beforeEach(() => {
  localStorage.clear();
  clearConfirmedCloudIds();
});

describe('membership comes from the subscription', () => {
  it('holds the raw owner field and members map', async () => {
    const f = build();
    await openShared(f);
    expect(f.hook.result.current.membership).toEqual({ owner: OWNER, members: { [OWNER]: 'owner', [ME]: 'editor' } });
  });

  it('is null until a snapshot arrives (local storage never sends one), and after RESET', async () => {
    const f = build();
    await act(async () => {
      await f.hook.result.current.loadModel(ID);
    });
    expect(f.hook.result.current.membership).toBeNull();
    act(() => f.fireSnapshot(rawDoc()));
    act(() => f.hook.result.current.closeModel());
    expect(f.hook.result.current.membership).toBeNull();
  });

  it('is null when the document carries no owner field', async () => {
    const f = build();
    await act(async () => {
      await f.hook.result.current.loadModel(ID);
    });
    act(() => f.fireSnapshot(rawDoc({ owner: undefined })));
    expect(f.hook.result.current.membership).toBeNull();
  });
});

describe('leaveModel', () => {
  it('success: the decision is gone locally, with no cloud delete', async () => {
    const f = build();
    await openShared(f);
    recordConfirmedCloudIds([ID, 'other']);
    reportGuardedLoad(ID, ['model.title'], true);

    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel();
    });
    expect(f.leaveModel).toHaveBeenCalledWith(ID);
    await act(async () => {
      f.ack();
      await p;
    });

    expect(f.hook.result.current.modelId).toBeNull();
    expect(f.hook.result.current.model).toBeNull();
    expect(f.hook.result.current.membership).toBeNull();
    expect(f.deleteModel).not.toHaveBeenCalled();
    expect(getConfirmedCloudIds()).toEqual(new Set(['other']));
    expect(isGuardedLoad(ID)).toBe(false);
  });

  it('refusal: rejects, and nothing local changes', async () => {
    const f = build();
    await openShared(f);
    recordConfirmedCloudIds([ID]);

    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel();
    });
    const refusal = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
    await act(async () => {
      f.refuse(refusal);
      await expect(p).rejects.toBe(refusal);
    });

    expect(f.hook.result.current.modelId).toBe(ID);
    expect(f.hook.result.current.model?.title).toBe('Shared decision');
    expect(f.hook.result.current.membership?.owner).toBe(OWNER);
    expect(getConfirmedCloudIds()).toEqual(new Set([ID]));
  });
});

describe('THE ORDER: access-revoked relative to the write’s ack', () => {
  it('revoked BEFORE the ack: nothing is reset while the Leave is in flight; the success then resets', async () => {
    const f = build();
    await openShared(f);
    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel();
    });
    act(() => revoke());
    expect(f.hook.result.current.modelId, 'the event is the Leave’s own echo').toBe(ID);
    await act(async () => {
      f.ack();
      await p;
    });
    expect(f.hook.result.current.modelId).toBeNull();
  });

  it('revoked AFTER the ack: stays closed, no error', async () => {
    const f = build();
    await openShared(f);
    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel();
    });
    await act(async () => {
      f.ack();
      await p;
    });
    act(() => revoke());
    expect(f.hook.result.current.modelId).toBeNull();
    expect(f.hook.result.current.error).toBeNull();
  });

  it('revoked while in flight, then the Leave refused: nothing is reset', async () => {
    const f = build();
    await openShared(f);
    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel();
    });
    act(() => revoke());
    await act(async () => {
      f.refuse(Object.assign(new Error('x'), { code: 'permission-denied' }));
      await p.catch(() => {});
    });
    expect(f.hook.result.current.modelId).toBe(ID);
  });

  it('after a refused Leave, a later revocation is honoured again', async () => {
    const f = build();
    await openShared(f);
    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel();
    });
    await act(async () => {
      f.refuse(Object.assign(new Error('x'), { code: 'unavailable' }));
      await p.catch(() => {});
    });
    act(() => revoke());
    expect(f.hook.result.current.modelId).toBeNull();
  });

  it('after a Leave, reopening the same decision honours its revocation again', async () => {
    const f = build();
    await openShared(f);
    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel();
    });
    await act(async () => {
      f.ack();
      await p;
    });
    await openShared(f); // re-added by the owner, opened again
    act(() => revoke());
    expect(f.hook.result.current.modelId).toBeNull();
  });
});

describe('leaveModel(id): a Leave from a dashboard tile (v0.21.8)', () => {
  it('a decision that is NOT the open one: that id is written and its caches cleared; the open decision is untouched', async () => {
    const f = build();
    await openShared(f);
    recordConfirmedCloudIds([ID, 'other']);
    reportGuardedLoad('other', ['model.title'], true);

    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel('other');
    });
    expect(f.leaveModel).toHaveBeenCalledWith('other');
    await act(async () => {
      f.ack();
      await p;
    });

    expect(f.hook.result.current.modelId).toBe(ID);
    expect(f.hook.result.current.model?.title).toBe('Shared decision');
    expect(f.hook.result.current.membership?.owner).toBe(OWNER);
    expect(getConfirmedCloudIds()).toEqual(new Set([ID]));
    expect(isGuardedLoad('other')).toBe(false);
    expect(f.deleteModel).not.toHaveBeenCalled();
  });

  it('a decision that is NOT the open one: the open decision’s own revocation is still honoured during and after', async () => {
    const f = build();
    await openShared(f);
    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel('other');
    });
    act(() => revoke(ID));
    expect(f.hook.result.current.modelId, 'not muted by another id’s Leave').toBeNull();
    await act(async () => {
      f.ack();
      await p;
    });
  });

  it('a refused Leave of a non-open decision rejects and changes nothing', async () => {
    const f = build();
    await openShared(f);
    recordConfirmedCloudIds([ID, 'other']);
    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel('other');
    });
    const refusal = Object.assign(new Error('x'), { code: 'permission-denied' });
    await act(async () => {
      f.refuse(refusal);
      await expect(p).rejects.toBe(refusal);
    });
    expect(f.hook.result.current.modelId).toBe(ID);
    expect(getConfirmedCloudIds()).toEqual(new Set([ID, 'other']));
  });

  it('the OPEN decision by its id: exactly as before (echo muted in flight, then RESET and caches cleared)', async () => {
    const f = build();
    await openShared(f);
    recordConfirmedCloudIds([ID, 'other']);
    reportGuardedLoad(ID, ['model.title'], true);
    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel(ID);
    });
    expect(f.leaveModel).toHaveBeenCalledWith(ID);
    act(() => revoke());
    expect(f.hook.result.current.modelId, 'the event is the Leave’s own echo').toBe(ID);
    await act(async () => {
      f.ack();
      await p;
    });
    expect(f.hook.result.current.modelId).toBeNull();
    expect(f.hook.result.current.membership).toBeNull();
    expect(getConfirmedCloudIds()).toEqual(new Set(['other']));
    expect(isGuardedLoad(ID)).toBe(false);
    expect(f.deleteModel).not.toHaveBeenCalled();
  });

  it('with nothing open, a tile Leave still writes its id', async () => {
    const f = build();
    let p!: Promise<void>;
    act(() => {
      p = f.hook.result.current.leaveModel('other');
    });
    expect(f.leaveModel).toHaveBeenCalledWith('other');
    await act(async () => {
      f.ack();
      await p;
    });
    expect(f.hook.result.current.modelId).toBeNull();
  });
});
