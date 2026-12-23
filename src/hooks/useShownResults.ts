// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useEffect, useMemo, useState } from 'react';
import { isOrder, orderOf, orderUsed, sameOrder } from '../core/answerOrder';
import { resultsShown } from '../core/resultsOrder';
import { synthesisIdOf } from './synthesisPipeline';
import type { AHPState } from '../types/ahp';

/**
 * Whether the published results' own id comes out the same when it is made again (v0.23.4, R4): from the voters the
 * results themselves name, those people's stored save times, the list's version and the tier. If it does, and no one's
 * answers have an order other than the list, nothing has moved since that run. Never from the members of today: older
 * results would then go whenever someone joins or leaves.
 *
 * Null for results that name their items, which need no such proof, and until the answer is known (the hash is
 * asynchronous). While a run is under way, results confirmed before it stay so beside the same list, though a voter's
 * save has given them another id.
 */
function useConfirmed({ synthesis, structure, responses, model }: AHPState): boolean | null {
  const [known, setKnown] = useState<{ id: string; list: string; ok: boolean } | null>(null);
  const summary = synthesis && !isOrder(synthesis.summary.itemOrder) ? synthesis.summary : null;
  const id = summary?.synthesisId ?? '';
  const list = structure ? JSON.stringify(orderOf(structure)) : '';
  const running = model?.synthesisStatus === 'computing';

  // A string, so that a render with nothing new in it asks nothing again.
  const question = useMemo(() => {
    if (!summary || !structure || !model) return null;
    const now = orderOf(structure);
    if (!Object.values(responses).every((r) => sameOrder(orderUsed(r, structure), now))) return 'moved';
    const snapshot = summary.isVotingSnapshot ?? {};
    return JSON.stringify({
      votingMemberIds: summary.votersIncluded,
      voterTimestamps: Object.fromEntries(Object.keys(snapshot).map((voter) => [voter, responses[voter]?.lastModifiedAt ?? null])),
      isVotingSnapshot: snapshot,
      structureVersion: structure.structureVersion,
      completionTier: model.completionTier,
    });
  }, [summary, structure, responses, model]);

  useEffect(() => {
    if (question === null) return;
    let current = true;
    const again = question === 'moved' ? Promise.resolve(null) : synthesisIdOf(JSON.parse(question)).catch(() => null);
    void again.then((made) => {
      if (!current) return;
      setKnown((was) => ({ id, list, ok: made === id || (running && was !== null && was.ok && was.id === id && was.list === list) }));
    });
    return () => { current = false; };
  }, [question, id, list, running]);

  return summary && known?.id === id && known.list === list ? known.ok : null;
}

/** The published results as the page shows them, and why there are none (`resultsShown` decides). */
export function useShownResults(state: AHPState): ReturnType<typeof resultsShown> {
  const confirmed = useConfirmed(state);
  const { synthesis, structure } = state;
  return useMemo(() => resultsShown(synthesis, structure, confirmed), [synthesis, structure, confirmed]);
}
