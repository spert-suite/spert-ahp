// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState, useCallback, useRef, useEffect, useLayoutEffect } from 'react';
import { registerSignOutCleanup } from '../lib/signOutCleanupRegistry'; // Pass 4
import { registerFlushParticipant } from '../account/pendingWrites';
import { sessionGeneration } from '../account/sessionEnd';
import { llsmWeights, checkConnectivity, buildMatrix, comparisonsWithin } from '../core/math/matrix';
import { consistencyRatio } from '../core/math/consistency';
import { principalEigenvector } from '../core/math/eigenvector';
import type { ComparisonMap, CompletionTier, ConnectivityResult, ConsistencyResult } from '../types/ahp';
import { exceedsComparisonLimit } from '../core/models/constants';

// D2 (Pass 3): The pagehide/beforeunload flush handler eliminates data-loss risk
// on tab close. The debounce window is kept at 1500ms — reducing it would increase
// Firestore write frequency during normal deliberate evaluation without any
// correctness benefit.
const DEBOUNCE_MS = 1500;

interface UseMatrixOptions {
  n: number;
  tier: CompletionTier;
  layer: string;
  initialComparisons?: ComparisonMap;
  /** `answered`: the pairs the person set since the last save. The others are only carried along. */
  onSave?: (layer: string, comparisons: ComparisonMap, answered: string[]) => void;
}

interface UseMatrixReturn {
  comparisons: ComparisonMap;
  weights: number[] | null;
  cr: ConsistencyResult | null;
  connectivity: ConnectivityResult;
  converged: boolean;
  setComparison: (i: number, j: number, value: number) => void;
  removeComparison: (i: number, j: number) => void;
}

export function useMatrix({
  n, tier, layer, initialComparisons = {}, onSave,
}: UseMatrixOptions): UseMatrixReturn {
  const [comparisons, setComparisonsState] = useState<ComparisonMap>(initialComparisons);
  const [weights, setWeights] = useState<number[] | null>(null);
  const [cr, setCR] = useState<ConsistencyResult | null>(null);
  const [connectivity, setConnectivity] = useState<ConnectivityResult>(
    { connected: true, missingLinks: [] },
  );
  const [converged, setConverged] = useState(true);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Pass 5: sentinel for A2 resync — undefined = first mount, string = last seen sig
  const prevInitialRef = useRef<string | undefined>(undefined);

  // Stable refs for event listeners and cleanup — assigned during render.
  // This pattern (assigning to refs during render) is intentional for "stable
  // mutable container" use cases. Using useEffect instead would make these refs
  // stale in synchronous cleanup functions (unmount-commit, sign-out cancel).
  /* eslint-disable react-hooks/refs -- intentional stable-mutable-ref sync; see rationale above */
  const onSaveRef = useRef(onSave);
  onSaveRef.current = onSave;
  const layerRef = useRef(layer);
  layerRef.current = layer;
  /* eslint-enable react-hooks/refs */

  /**
   * The answers as they are now, a click not yet drawn included: the state is only what is drawn of them (v0.23.4).
   * A click works from these and leaves its own here at once. Worked out inside the state's updater, it was lost when
   * another person's list change was drawn in the same render: the matrix goes then, and its updaters never run.
   * So `show` is the only way to change the answers, and it always changes both.
   */
  const comparisonsRef = useRef<ComparisonMap>(comparisons);
  const answeredRef = useRef(new Set<string>());

  /**
   * Sends the matrix to be saved. What is sent becomes the content last seen from the prop (v0.23.3, R2): the page's
   * copy takes it in the same step, so a prop that then says otherwise is news (the save was refused, or a peer's
   * change) and is shown.
   */
  const send = useCallback((saved: ComparisonMap) => {
    debounceTimer.current = null; // before the save: required by A2 debounce guard
    prevInitialRef.current = JSON.stringify(saved);
    const answered = [...answeredRef.current].filter((pair) => pair in saved);
    answeredRef.current.clear();
    onSaveRef.current?.(layerRef.current, saved, answered);
  }, []);

  const recompute = useCallback((stored: ComparisonMap) => {
    // Only keys that fit this matrix reach the maths — see comparisonsWithin.
    const comp = comparisonsWithin(n, stored);
    if (exceedsComparisonLimit(n, tier)) {
      // Too large to compare — the panel says so; nothing is computed.
      setWeights(null);
      setCR(null);
      setConnectivity({ connected: false, missingLinks: [] });
      setConverged(true);
      return;
    }
    if (n <= 1) {
      setWeights([1.0]);
      setCR({ cr: 0, isAcceptable: true, lambdaMax: 1, ci: 0, confidenceLabel: '' });
      setConnectivity({ connected: true, missingLinks: [] });
      setConverged(true);
      return;
    }

    const conn = checkConnectivity(n, comp);
    setConnectivity(conn);

    if (!conn.connected) {
      setWeights(null);
      setCR(null);
      setConverged(true);
      return;
    }

    try {
      if (tier === 4) {
        const totalPairs = (n * (n - 1)) / 2;
        const observedCount = Object.keys(comp).length;
        if (observedCount < totalPairs) {
          const result = llsmWeights(n, comp);
          setWeights(result.weights);
          setConverged(result.converged);
        } else {
          const matrix = buildMatrix(n, comp);
          setWeights(principalEigenvector(matrix));
          setConverged(true);
        }
      } else {
        const result = llsmWeights(n, comp);
        setWeights(result.weights);
        setConverged(result.converged);
      }

      const crResult = consistencyRatio(n, comp, tier);
      setCR(crResult);
    } catch {
      setWeights(null);
      setCR(null);
      setConverged(true);
    }
  }, [n, tier]);

  const show = useCallback((next: ComparisonMap) => {
    comparisonsRef.current = next;
    setComparisonsState(next);
    recompute(next);
  }, [recompute]);

  /** The person's own change: shown, and saved after its pause. */
  const change = useCallback((next: ComparisonMap) => {
    show(next);
    if (debounceTimer.current) clearTimeout(debounceTimer.current);
    debounceTimer.current = setTimeout(() => send(next), DEBOUNCE_MS);
  }, [show, send]);

  const setComparison = useCallback((i: number, j: number, value: number) => {
    if (j <= i) throw new Error(`setComparison: j (${j}) must be > i (${i})`);
    answeredRef.current.add(`${i},${j}`);
    change({ ...comparisonsRef.current, [`${i},${j}`]: value });
  }, [change]);

  const removeComparison = useCallback((i: number, j: number) => {
    const next = { ...comparisonsRef.current };
    delete next[`${i},${j}`];
    change(next);
  }, [change]);

  // D2 (Pass 3): Idempotent flush — fires onSave with current state if a timer
  // is pending, then clears the timer. No-op when nothing is pending.
  // NOTE: flush() is synchronous; the downstream onSave triggers an async Firestore
  // write. On pagehide/beforeunload, the browser may unload before that write
  // completes. This is best-effort durability — acceptable for AHP's use case.
  const flush = useCallback(() => {
    if (debounceTimer.current) {
      clearTimeout(debounceTimer.current);
      send(comparisonsRef.current);
    }
  }, [send]); // stable — reads via refs

  // D2 (Pass 3): Flush on tab close or bfcache entry.
  // pagehide fires on both bfcache entry (event.persisted=true) and true unload.
  // Both handlers registered with distinct references for independent removeEventListener.
  useEffect(() => {
    const handlePageHide = () => flush();
    const handleBeforeUnload = () => flush();
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [flush]);

  // Save (not cancel) on unmount (v0.23.3, R1). The matrix goes away with its factor, its page or its decision, and a
  // comparison still in its pause used to go with it, unsaved and unsaid. It is saved to the decision and the factor it
  // was made in: ComparisonPanel mounts a new matrix for each, so the latest onSave and layer are still this one's.
  // Not after the session it was made in has ended: that sign-out has already saved, held or dropped it.
  useEffect(() => {
    const session = sessionGeneration();
    return () => {
      if (sessionGeneration() === session) flush();
      else if (debounceTimer.current) clearTimeout(debounceTimer.current);
    };
  }, [flush]);

  // E2 (Pass 4): Explicit cancel via sign-out registry.
  // The sign-out cancels at once, whatever the component does. It also closes the
  // decision, and the matrix ends with it (v0.23.3), so the unmount clean-up above
  // runs too. What keeps that one from sending is its own check that the session
  // has not ended; do not take it out because of this callback.
  useEffect(() => {
    const deregister = registerSignOutCleanup(() => {
      if (debounceTimer.current) {
        clearTimeout(debounceTimer.current);
        debounceTimer.current = null;
      }
    });
    return deregister;
  }, []);

  // ACCT26 (ACCOUNT-CONTRACT §8.1): a pending debounce is one of the three kinds of pending write. A sign-out by choice
  // saves it and waits for it; signing in from a browser decision saves it to the browser store first (§6.2, I12); a
  // sign-out this page did not start saves it into a write the adapter refuses, so it is held, not lost (§8.3).
  useEffect(
    () =>
      registerFlushParticipant({
        hasPending: () => debounceTimer.current !== null,
        save: flush,
      }),
    [flush],
  );

  // A2 (Pass 5): Re-sync comparisons from prop when initialComparisons content changes.
  // initialComparisons is a new object reference on every render (computed inline in
  // ComparisonPanel), so we fingerprint by JSON content, not reference identity.
  //
  // Guards:
  // (1) sig === prevInitialRef.current: no content change — no-op.
  // (2) isFirstRun: on first mount, skip setComparisonsState (useState already seeded
  //     it) but still call recompute (fixes the pre-v0.18.0 mount-time recompute gap).
  // (3) debounceTimer.current !== null: user has uncommitted input — defer the sync.
  //     IMPORTANT: prevInitialRef is NOT updated in this case, so the NEXT render
  //     (after debounce fires and timer clears) will retry the sync. This prevents
  //     permanent loss of a peer's snapshot value when the user is mid-input.
  //
  // As the page is drawn, not after it (v0.23.4): a click in between would work from the answers before, and its save
  // would undo what had just arrived.
  //
  // An item added at the end leaves the matrix in place (v0.23.4): the same answers, for more items.
  const sizeRef = useRef(n);
  useLayoutEffect(() => {
    const sig = JSON.stringify(initialComparisons);
    const grown = sizeRef.current !== n;
    sizeRef.current = n;
    if (sig === prevInitialRef.current && !grown) return;
    const isFirstRun = prevInitialRef.current === undefined;
    if (!isFirstRun && debounceTimer.current !== null) {
      if (grown) recompute(comparisonsRef.current);
      return; // defer — don't update ref
    }
    prevInitialRef.current = sig;
    // An empty map too, once mounted (v0.23.3): a first pair whose save was refused takes its weights with it.
    if (!isFirstRun) show(initialComparisons);
    else if (Object.keys(initialComparisons).length > 0) recompute(initialComparisons);
  }, [n, initialComparisons, recompute, show]);

  return { comparisons, weights, cr, connectivity, converged, setComparison, removeComparison };
}
