// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect } from 'vitest';
import { computeSynthesis } from '../synthesisPipeline';
import { ERROR_CODES } from '../../core/models/constants';
import type { ComparisonMap, ModelDoc, StorageAdapter, StructureDoc } from '../../types/ahp';

/**
 * v0.21.2 (FRAME26 follow-up A3; William's words W3a and W3b, 2026-11-28): when no voter has answered a pair the tier
 * requires, synthesis stops with a message naming the two items, and for alternatives the factor, by their own labels.
 * Until then the Results tab showed the maths' own "No voters have comparison for pair 0,1".
 *
 * Three factors, so the unanswered factor pair is "1,2" and not the first: the labels must come from the pair's own
 * indices, in order.
 */
const item = (id: string, label: string) => ({ id, label, description: '' });
const STRUCTURE: StructureDoc = {
  criteria: [item('c0', 'Cost'), item('c1', 'Quality'), item('c2', 'Time')],
  alternatives: [item('a0', 'Vendor A'), item('a1', 'Vendor B')],
  structureVersion: 1,
};
const MODEL = { completionTier: 4 } as unknown as ModelDoc; // Complete: every pair

function storageWith(criteria: ComparisonMap, alternatives: Record<string, ComparisonMap>): StorageAdapter {
  return {
    getCollaborators: async () => [{ userId: 'me', role: 'owner', isVoting: true }],
    getResponse: async () => ({ userId: 'me', status: 'in_progress', lastModifiedAt: 1 }),
    getComparisons: async (_m: string, _u: string, layer: string) =>
      layer === 'criteria' ? criteria : (alternatives[layer] ?? {}),
  } as unknown as StorageAdapter;
}

async function messageFor(storage: StorageAdapter): Promise<Error> {
  try {
    await computeSynthesis({ modelId: 'm1', structure: STRUCTURE, model: MODEL, storage });
  } catch (err) {
    return err as Error;
  }
  throw new Error('computeSynthesis did not stop');
}

describe('a pair no voter answered', () => {
  it('W3a, factors: names the two factors, in the pair’s order', async () => {
    const err = await messageFor(storageWith({ '0,1': 3, '0,2': 2 }, {}));
    expect(err.message).toBe(
      'Synthesis can\'t run yet: no one has compared "Quality" with "Time". Compare them on the Compare tab, then click Run Synthesis again.',
    );
    expect((err.cause as { code?: string }).code).toBe(ERROR_CODES.INSUFFICIENT_OVERLAP);
  });

  it('W3b, alternatives: names the two alternatives and the factor they are compared for', async () => {
    const full = { '0,1': 3, '0,2': 2, '1,2': 1 };
    const err = await messageFor(storageWith(full, { c0: { '0,1': 5 }, c1: { '0,1': 2 } }));
    expect(err.message).toBe(
      'Synthesis can\'t run yet: no one has compared "Vendor A" with "Vendor B" for "Time". Compare them on the Compare tab, then click Run Synthesis again.',
    );
  });

  it('a decision with every pair answered still synthesizes', async () => {
    const full = { '0,1': 3, '0,2': 2, '1,2': 1 };
    const alts = { c0: { '0,1': 5 }, c1: { '0,1': 2 }, c2: { '0,1': 0.5 } };
    const { bundle } = await computeSynthesis({ modelId: 'm1', structure: STRUCTURE, model: MODEL, storage: storageWith(full, alts) });
    expect(bundle.summary.globalScores).toHaveLength(2);
  });
});
