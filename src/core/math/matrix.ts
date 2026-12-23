// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import {
  EPSILON,
  RAS_TOLERANCE,
  RAS_MAX_ITERATIONS,
  COMPARISON_TIERS,
  ERROR_CODES,
} from '../models/constants';
import type { ComparisonMap, ComparisonPair, CompletionTier, ConnectivityResult, LLSMResult } from '../../types/ahp';

export class ConnectivityError extends Error {
  code: string;
  missingLinks: ComparisonPair[];

  constructor(message: string, missingLinks: ComparisonPair[]) {
    super(message);
    this.name = 'ConnectivityError';
    this.code = ERROR_CODES.CONNECTIVITY_ERROR;
    this.missingLinks = missingLinks;
  }
}

/**
 * The comparisons that fit an n-item matrix: integer keys 0 <= i < j < n.
 *
 * Every function in this file indexes arrays by a key's i and j, so a key past
 * the end threw. A stored response is written by its own voter (or, while
 * project creation is unrestricted, by whoever created the project), and a
 * key from a larger structure is not part of this matrix anyway. Applied where
 * the maths is called (useMatrix, computeSynthesis); stored data is untouched.
 */
export function comparisonsWithin(n: number, comparisons: ComparisonMap): ComparisonMap {
  const out: ComparisonMap = {};
  for (const [key, value] of Object.entries(comparisons)) {
    const [i, j] = key.split(',').map(Number) as [number, number];
    if (Number.isInteger(i) && Number.isInteger(j) && i >= 0 && i < j && j < n) out[key] = value;
  }
  return out;
}

export function checkConnectivity(n: number, observedComparisons: ComparisonMap): ConnectivityResult {
  if (n <= 1) {
    return { connected: true, missingLinks: [] };
  }

  const adj: number[][] = Array.from({ length: n }, () => []);
  for (const key of Object.keys(observedComparisons)) {
    const [i, j] = key.split(',').map(Number) as [number, number];
    adj[i]!.push(j);
    adj[j]!.push(i);
  }

  const visited = new Array<boolean>(n).fill(false);
  const queue: number[] = [0];
  visited[0] = true;

  while (queue.length > 0) {
    const node = queue.shift()!;
    for (const neighbor of adj[node]!) {
      if (!visited[neighbor]) {
        visited[neighbor] = true;
        queue.push(neighbor);
      }
    }
  }

  const allVisited = visited.every(Boolean);
  if (allVisited) {
    return { connected: true, missingLinks: [] };
  }

  const componentAssigned = new Array<boolean>(n).fill(false);
  const missingLinks: ComparisonPair[] = [];

  for (let start = 0; start < n; start++) {
    if (visited[start] || componentAssigned[start]) continue;

    const compQueue: number[] = [start];
    componentAssigned[start] = true;

    while (compQueue.length > 0) {
      const node = compQueue.shift()!;
      for (const neighbor of adj[node]!) {
        if (!visited[neighbor] && !componentAssigned[neighbor]) {
          componentAssigned[neighbor] = true;
          compQueue.push(neighbor);
        }
      }
    }

    missingLinks.push([0, start]);
  }

  return { connected: false, missingLinks };
}

export function buildMatrix(n: number, comparisons: ComparisonMap): number[][] {
  for (const key of Object.keys(comparisons)) {
    const [i, j] = key.split(',').map(Number) as [number, number];
    if (j <= i) {
      throw new Error(`Invalid comparison key '${key}': j must be greater than i`);
    }
  }

  const matrix: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(1));

  for (let i = 0; i < n; i++) {
    matrix[i]![i] = 1.0;
    for (let j = i + 1; j < n; j++) {
      const key = `${i},${j}`;
      let value: number;
      if (key in comparisons) {
        value = comparisons[key]!;
      } else {
        console.warn(`buildMatrix: missing key '${key}', defaulting to 1.0`);
        value = 1.0;
      }
      value = Math.max(1 / 9, Math.min(9, value));
      matrix[i]![j] = value;
      matrix[j]![i] = 1 / value;
    }
  }

  return matrix;
}

export function selectComparisonsForTier(n: number, tier: CompletionTier, anchorIndex = 0): ComparisonPair[] {
  if (n <= 1) return [];

  const targetCount = Math.min(COMPARISON_TIERS[tier].comparisonsFor(n), (n * (n - 1)) / 2);

  const starPairs: ComparisonPair[] = [];
  for (let k = 0; k < n; k++) {
    if (k === anchorIndex) continue;
    const i = Math.min(anchorIndex, k);
    const j = Math.max(anchorIndex, k);
    starPairs.push([i, j]);
  }

  if (tier === 1 || targetCount <= starPairs.length) {
    return starPairs.slice(0, targetCount);
  }

  if (tier === 4) {
    const allPairs: ComparisonPair[] = [];
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        allPairs.push([i, j]);
      }
    }
    return allPairs;
  }

  // Stop as soon as enough extra pairs are found. Enumerating every one of the
  // n(n-1)/2 pairs first and slicing afterwards made tiers 2 and 3 quadratic in
  // the item count, which nothing caps at the write site. Same pairs, same order.
  const starSet = new Set(starPairs.map(([i, j]) => `${i},${j}`));
  const needed = targetCount - starPairs.length;
  const extraPairs: ComparisonPair[] = [];
  for (let i = 0; i < n && extraPairs.length < needed; i++) {
    for (let j = i + 1; j < n && extraPairs.length < needed; j++) {
      if (!starSet.has(`${i},${j}`)) {
        extraPairs.push([i, j]);
      }
    }
  }

  return [...starPairs, ...extraPairs];
}

/**
 * The pairs to ask one person for, or a run for its voters together, when `answered` are answered already (v0.23.4): an
 * answer given is never un-asked. Those answered, then the tier's usual ones in their order, until there are as many as
 * the tier asks for and they connect every item. By place, as the usual ones are: while the list has never changed, only
 * usual pairs are answered, and this is `selectComparisonsForTier`.
 */
export function pairsForTier(n: number, tier: CompletionTier, answered: ComparisonMap): ComparisonPair[] {
  const usual = selectComparisonsForTier(n, tier);
  if (tier === 4) return usual;
  // The items connected so far, each group known by one of its own.
  const group = Array.from({ length: n }, (_, i) => i);
  const groupOf = (i: number): number => {
    let at = i;
    while (group[at] !== at) at = group[at] = group[group[at]!]!;
    return at;
  };
  let groups = n;
  const chosen = new Map<string, ComparisonPair>();
  const choose = ([i, j]: ComparisonPair) => {
    chosen.set(`${i},${j}`, [i, j]);
    const [a, b] = [groupOf(i), groupOf(j)];
    if (a !== b) groups--;
    group[a] = b;
  };
  for (const key of Object.keys(comparisonsWithin(n, answered))) choose(key.split(',').map(Number) as ComparisonPair);
  for (const pair of usual) {
    if (chosen.size >= usual.length && groups === 1) break;
    choose(pair);
  }
  return [...chosen.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

interface Neighbor {
  node: number;
  aij: number;
}

export function llsmWeights(n: number, observedComparisons: ComparisonMap): LLSMResult {
  if (n === 1) {
    return { weights: [1.0], converged: true };
  }

  const connectivity = checkConnectivity(n, observedComparisons);
  if (!connectivity.connected) {
    throw new ConnectivityError(
      'Comparison graph is not connected. Cannot compute weights.',
      connectivity.missingLinks,
    );
  }

  const neighbors: Neighbor[][] = Array.from({ length: n }, () => []);
  for (const [key, value] of Object.entries(observedComparisons)) {
    const [i, j] = key.split(',').map(Number) as [number, number];
    neighbors[i]!.push({ node: j, aij: value });
    neighbors[j]!.push({ node: i, aij: 1 / value });
  }

  let w = new Array<number>(n).fill(1 / n);
  let converged = false;

  for (let iter = 0; iter < RAS_MAX_ITERATIONS; iter++) {
    const wNew = new Array<number>(n);

    for (let i = 0; i < n; i++) {
      const d = neighbors[i]!.length;
      if (d === 0) {
        wNew[i] = w[i]!;
        continue;
      }
      let logSum = 0;
      for (const { node: j, aij } of neighbors[i]!) {
        logSum += Math.log(aij * w[j]!);
      }
      const raw = Math.exp(logSum / d);
      wNew[i] = Math.sqrt(w[i]! * raw);
    }

    let sum = 0;
    for (let i = 0; i < n; i++) sum += wNew[i]!;
    for (let i = 0; i < n; i++) wNew[i]! /= sum;

    for (let i = 0; i < n; i++) {
      wNew[i] = Math.max(wNew[i]!, EPSILON);
    }

    let partialSum = 0;
    for (let i = 0; i < n - 1; i++) partialSum += wNew[i]!;
    wNew[n - 1] = 1.0 - partialSum;

    let l1Diff = 0;
    for (let i = 0; i < n; i++) l1Diff += Math.abs(wNew[i]! - w[i]!);

    w = wNew as number[];

    if (l1Diff < RAS_TOLERANCE) {
      converged = true;
      break;
    }
  }

  return { weights: w, converged };
}
