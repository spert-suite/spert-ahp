// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import {
  aggregateIJ,
  kendallW,
  computeDisagreement,
  cosineSimilarity,
  computeSynthesisConfidenceLevel,
} from '../core/math/aggregation';
import { consistencyRatio } from '../core/math/consistency';
import { synthesize } from '../core/math/synthesis';
import { llsmWeights, buildMatrix, comparisonsWithin, ConnectivityError } from '../core/math/matrix';
import { principalEigenvector } from '../core/math/eigenvector';
import { inListOrder, orderOf } from '../core/answerOrder';
import { hashObject } from './hashObject';
import { MAX_COMPARISON_ITEMS, ERROR_CODES, exceedsComparisonLimit } from '../core/models/constants';
import type {
  CollaboratorDoc,
  ComparisonMap,
  ConcordanceInterpretation,
  ConsistencyResult,
  ModelDoc,
  PairCoverageDiagnostic,
  ResponseDoc,
  StorageAdapter,
  StructureDoc,
  StructuredItem,
  SynthesisBundle,
  VotingMember,
} from '../types/ahp';

/**
 * William's words (v0.23.4, sentence 5). The pairs a run uses connect every item (`pairsForTier`), or it was refused for
 * the pair no one answered. So what does not connect is one voter's own: someone who votes has not finished.
 */
const UNFINISHED =
  "Synthesis can't run yet: someone who votes hasn't finished comparing. Ask everyone to open the Compare tab and fill in " +
  'any pair marked “Not set”, under Decision Factors and under each factor. Then run the synthesis again. If someone ' +
  "won't be comparing, turn off their Voting on the Manage tab, under Sharing.";

/**
 * `aggregateIJ` for one layer, with its unanswered-pair error in plain words (v0.21.2, FRAME26 follow-up A3; William's
 * words W3a and W3b, 2026-11-28). The maths names a pair by its matrix indices ("No voters have comparison for pair
 * 0,1"), which is what its tests and logs read; the Results tab shows the message, so here the pair becomes the two
 * items' own labels, and, for alternatives, the factor they were being compared for.
 */
function aggregateLayer(
  args: Parameters<typeof aggregateIJ>,
  items: StructuredItem[],
  factor: StructuredItem | null,
): ReturnType<typeof aggregateIJ> {
  try {
    return aggregateIJ(...args);
  } catch (err) {
    const coded = err as Error & { code?: string; pair?: [number, number] };
    if (coded.code !== ERROR_CODES.INSUFFICIENT_OVERLAP || !coded.pair) throw err;
    const [i, j] = coded.pair;
    const forFactor = factor ? ` for "${factor.label}"` : '';
    throw new Error(
      `Synthesis can't run yet: no one has compared "${items[i]!.label}" with "${items[j]!.label}"${forFactor}. ` +
        'Compare them on the Compare tab, then click Run Synthesis again.',
      { cause: err },
    );
  }
}

/**
 * A run's id: what its answers, its voters and its list were. Unchanged since v0.1.0, because it is made again to tell
 * whether results from before v0.23.4 still stand beside their own items (useShownResults).
 */
export const synthesisIdOf = (inputs: {
  votingMemberIds: string[];
  voterTimestamps: Record<string, number>;
  isVotingSnapshot: Record<string, boolean>;
  structureVersion: number;
  completionTier: ModelDoc['completionTier'];
}): Promise<string> => hashObject({ ...inputs, aggregationMethod: 'AIJ' });

export interface ComputeSynthesisInputs {
  modelId: string;
  structure: StructureDoc;
  model: ModelDoc;
  storage: StorageAdapter;
  /** Given the people and the answers the run read, once it has them all (v0.23.6). */
  used?: { collaborators: CollaboratorDoc[]; responses: Record<string, ResponseDoc> };
}

export interface ComputeSynthesisResult {
  synthesisId: string;
  bundle: SynthesisBundle;
}

/**
 * Orchestrates the synthesis math pipeline:
 *   1. Gathers every collaborator's comparisons from storage.
 *   2. Aggregates criteria and alternative judgments with AIJ.
 *   3. Computes criteria weights, per-criterion local priorities, and global
 *      scores.
 *   4. Computes per-voter priorities, alternative scores, and incomplete-
 *      criterion lists.
 *   5. Computes confidence signals: Kendall W, disagreement CVs, avg CR,
 *      pairwise cosine similarity.
 *   6. Hashes the voter set + timestamps into a stable synthesisId.
 *
 * Pure with respect to side effects beyond `storage.getCollaborators` and
 * `storage.getResponse`. Does NOT persist the result — callers write via `storage.saveSynthesis` + `storage.updateModel`.
 */
export async function computeSynthesis(
  inputs: ComputeSynthesisInputs,
): Promise<ComputeSynthesisResult> {
  const { modelId, structure, model, storage, used } = inputs;
  const n = structure.criteria.length;
  const numAlts = structure.alternatives.length;
  const completionTier = model.completionTier;
  if (exceedsComparisonLimit(n, completionTier) || exceedsComparisonLimit(numAlts, completionTier)) {
    throw new Error(`This decision has more than ${MAX_COMPARISON_ITEMS} decision factors or alternatives, which is more than can be synthesized at this completion tier.`);
  }

  const collabs = await storage.getCollaborators(modelId);
  const votingMembers: VotingMember[] = collabs.map((c) => ({
    userId: c.userId,
    isVoting: c.isVoting,
  }));

  // ── Gather: per-voter comparisons across all layers ─────────────
  const allCriteriaComparisons: Array<{ userId: string; comparisons: ComparisonMap }> = [];
  const allAlternativeComparisons: Record<string, Array<{ userId: string; comparisons: ComparisonMap }>> = {};
  const individualCR: Record<string, { criteria: ConsistencyResult }> = {};
  const voterTimestamps: Record<string, number> = {};
  const isVotingSnapshot: Record<string, boolean> = {};
  const responses: Record<string, ResponseDoc> = {};

  for (const collab of collabs) {
    const stored = await storage.getResponse(modelId, collab.userId);
    if (!stored) continue;
    responses[collab.userId] = stored;
    // By the positions of the list this run started with, whatever has happened to the list since (v0.23.4).
    const response = inListOrder(stored, structure);

    voterTimestamps[collab.userId] = response.lastModifiedAt;
    isVotingSnapshot[collab.userId] = collab.isVoting;

    // Only keys that fit each matrix reach the maths — see comparisonsWithin.
    const critComp = comparisonsWithin(n, response.criteriaMatrix);
    allCriteriaComparisons.push({ userId: collab.userId, comparisons: critComp });

    individualCR[collab.userId] = {
      criteria: consistencyRatio(n, critComp, completionTier),
    };

    for (const criterion of structure.criteria) {
      if (!allAlternativeComparisons[criterion.id]) {
        allAlternativeComparisons[criterion.id] = [];
      }
      const altComp = comparisonsWithin(numAlts, response.alternativeMatrices[criterion.id] ?? {});
      allAlternativeComparisons[criterion.id]!.push({
        userId: collab.userId,
        comparisons: altComp,
      });
    }
  }

  if (used) Object.assign(used, { collaborators: collabs, responses });

  // ── Aggregate criteria ──────────────────────────────────────────
  const { consensusComparisons: critConsensus, pairCoveragePercent } = aggregateLayer(
    [allCriteriaComparisons, null, votingMembers, n, completionTier],
    structure.criteria,
    null,
  );

  const criteriaWeights = weightsFor(n, completionTier, critConsensus);

  // ── Aggregate alternatives per criterion ────────────────────────
  const localPriorities: number[][] = Array.from(
    { length: numAlts },
    () => new Array<number>(n).fill(0),
  );

  for (let k = 0; k < structure.criteria.length; k++) {
    const criterion = structure.criteria[k]!;
    const altComps = allAlternativeComparisons[criterion.id] ?? [];

    const { consensusComparisons: altConsensus } = aggregateLayer(
      [altComps, null, votingMembers, numAlts, completionTier],
      structure.alternatives,
      criterion,
    );

    const altWeights = weightsFor(numAlts, completionTier, altConsensus);
    for (let a = 0; a < numAlts; a++) {
      localPriorities[a]![k] = altWeights[a]!;
    }
  }

  const globalScores = synthesize(criteriaWeights, localPriorities);

  // ── Per-voter priorities ────────────────────────────────────────
  // votingCollabs and criteriaVectors must share order — criteriaVectors[idx]
  // maps to votingCollabs[idx].
  const votingCollabs = allCriteriaComparisons.filter((c) =>
    votingMembers.find((m) => m.userId === c.userId && m.isVoting),
  );

  const criteriaVectors = votingCollabs.map((c) =>
    weightsFor(n, completionTier, c.comparisons),
  );

  const individualPriorities: Record<string, number[]> = {};
  votingCollabs.forEach((c, idx) => {
    individualPriorities[c.userId] = criteriaVectors[idx]!;
  });

  // Per-voter alternative rankings + global scores
  const individualAlternativeScores: Record<string, number[]> = {};
  const individualLocalPriorities: Record<string, number[][]> = {};
  const individualIncompleteCriteria: Record<string, string[]> = {};

  for (const collab of votingCollabs) {
    const voterLocalPriorities: number[][] = Array.from(
      { length: numAlts },
      () => new Array<number>(n).fill(0),
    );
    const incompleteCriteria: string[] = [];

    for (let k = 0; k < structure.criteria.length; k++) {
      const criterion = structure.criteria[k]!;
      const voterAltComps =
        allAlternativeComparisons[criterion.id]?.find((c) => c.userId === collab.userId)
          ?.comparisons ?? {};

      let voterAltWeights: number[];
      if (Object.keys(voterAltComps).length === 0) {
        voterAltWeights = new Array<number>(numAlts).fill(1 / numAlts);
        incompleteCriteria.push(criterion.id);
      } else {
        voterAltWeights = weightsFor(numAlts, completionTier, voterAltComps);
      }

      for (let a = 0; a < numAlts; a++) {
        voterLocalPriorities[a]![k] = voterAltWeights[a]!;
      }
    }

    individualLocalPriorities[collab.userId] = voterLocalPriorities;
    if (incompleteCriteria.length > 0) {
      individualIncompleteCriteria[collab.userId] = incompleteCriteria;
    }
    const voterWeights = individualPriorities[collab.userId];
    if (voterWeights) {
      individualAlternativeScores[collab.userId] = synthesize(voterWeights, voterLocalPriorities);
    }
  }

  // ── Confidence signals ──────────────────────────────────────────
  const voterWeightVectors = Object.values(individualPriorities);
  const W = voterWeightVectors.length > 1 ? kendallW(voterWeightVectors) : 1.0;

  const thresholds = model.disagreementConfig?.thresholds ?? { agreement: 0.15, mild: 0.35 };
  const disagreement = computeDisagreement(criteriaVectors, thresholds);
  const maxCV =
    disagreement.items.length > 0
      ? Math.max(...disagreement.items.map((d) => d.cv))
      : 0;

  const crValues = Object.values(individualCR)
    .map((cr) => cr.criteria?.cr)
    .filter((v): v is number => v !== null && v !== undefined);
  const avgCR = crValues.length > 0 ? crValues.reduce((a, b) => a + b, 0) / crValues.length : 0;

  const votingCount = votingMembers.filter((m) => m.isVoting).length;
  const confidence = computeSynthesisConfidenceLevel(
    votingCount,
    avgCR,
    W,
    maxCV,
    pairCoveragePercent,
  );

  const pairwiseAgreement: Record<string, number> = {};
  for (let i = 0; i < criteriaVectors.length; i++) {
    for (let j = i + 1; j < criteriaVectors.length; j++) {
      pairwiseAgreement[`${i},${j}`] = cosineSimilarity(criteriaVectors[i]!, criteriaVectors[j]!);
    }
  }

  const votingMemberIds = votingMembers
    .filter((m) => m.isVoting)
    .map((m) => m.userId)
    .sort();

  const synthesisId = await synthesisIdOf({
    votingMemberIds,
    voterTimestamps,
    isVotingSnapshot,
    structureVersion: structure.structureVersion,
    completionTier,
  });

  const concordanceInterpretation: ConcordanceInterpretation =
    W > 0.7 ? 'strong' : W > 0.5 ? 'moderate' : 'weak';
  const pairCoverageDiagnostic: PairCoverageDiagnostic =
    pairCoveragePercent >= 1.0 ? 'full' : pairCoveragePercent >= 0.7 ? 'partial' : 'low';

  const summary: SynthesisBundle['summary'] = {
    method: 'AIJ',
    aggregatedWeights: criteriaWeights,
    localPriorities,
    globalScores,
    concordance: { kendallW: W, interpretation: concordanceInterpretation },
    votersIncluded: votingMemberIds,
    votersExcluded: votingMembers
      .filter((m) => !m.isVoting)
      .map((m) => ({ userId: m.userId, reason: 'not voting' })),
    synthesizedAt: Date.now(),
    synthesisId,
    isVotingSnapshot,
    pairCoveragePercent,
    pairCoverageDiagnostic,
    confidence,
    itemOrder: orderOf(structure),
  };

  const individual: SynthesisBundle['individual'] = {
    individualPriorities,
    individualCR,
    individualAlternativeScores,
    individualLocalPriorities,
    individualIncompleteCriteria,
  };

  const diagnostics: SynthesisBundle['diagnostics'] = {
    disagreement,
    pairwiseAgreement,
  };

  return { synthesisId, bundle: { summary, individual, diagnostics } };
}

/**
 * Derive weight vector for a matrix of size `n` from its upper-triangle
 * comparisons. Tier 4 uses the principal eigenvector; lower tiers use LLSM
 * (log-least-squares method).
 */
function weightsFor(n: number, tier: ModelDoc['completionTier'], comps: ComparisonMap): number[] {
  if (tier === 4) {
    return principalEigenvector(buildMatrix(n, comps));
  }
  try {
    return llsmWeights(n, comps).weights;
  } catch (err) {
    if (err instanceof ConnectivityError) throw new Error(UNFINISHED, { cause: err });
    throw err;
  }
}
