// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState, useCallback } from 'react';
import { MAX_COMPARISON_ITEMS, exceedsComparisonLimit } from '../../core/models/constants';
import { orderOf } from '../../core/answerOrder';
import PairwiseComparisonLayer from './PairwiseComparisonLayer';
import { useMatrix } from '../../hooks/useMatrix';
import type {
  UseAHPReturn,
  CompletionTier,
  ComparisonMap,
  StructuredItem,
} from '../../types/ahp';

interface LayerProps {
  tier: CompletionTier;
  ahpState: UseAHPReturn;
  userId: string;
  isOwner: boolean;
}

/**
 * The key of a list's matrices. While the list only gets new items at its end, every position means what it meant, so the
 * matrix stays, with what waits in it, its rows and the focus. Any other change of the list is a new key: a new matrix.
 */
function useListKey(items: StructuredItem[]): number {
  const ids = items.map((x) => x.id);
  const [shown, setShown] = useState({ ids, key: 0 });
  const stays = shown.ids.every((id, i) => id === ids[i]);
  if (stays && shown.ids.length === ids.length) return shown.key;
  const next = { ids, key: stays ? shown.key : shown.key + 1 };
  setShown(next); // while rendering, as React has it: this render starts again, and nothing of it is drawn
  return next.key;
}

/**
 * One layer's matrix. What waits in it is saved in the order it was showing (v0.23.4): when its key changes, the matrix
 * that goes away saves with the `onSave` of its own last render.
 */
function useLayerMatrix(layer: string, items: StructuredItem[], stored: ComparisonMap | undefined, tier: CompletionTier, ahpState: UseAHPReturn) {
  const onSave = useCallback(
    (changed: string, comparisons: ComparisonMap, answered: string[]) => {
      ahpState.saveComparisons(changed, comparisons, orderOf(ahpState.structure!), answered);
    },
    [ahpState],
  );
  return useMatrix({ n: items.length, tier, layer, initialComparisons: stored ?? {}, onSave });
}

interface FactorLayerProps extends LayerProps {
  criteriaItems: StructuredItem[];
  /** False under a chosen factor: the matrix stays, with a comparison that may be waiting in it, and shows nothing. */
  shown: boolean;
}

function FactorLayer({ criteriaItems, shown, tier, ahpState, userId, isOwner }: FactorLayerProps) {
  const matrix = useLayerMatrix('criteria', criteriaItems, ahpState.responses?.[userId]?.criteriaMatrix, tier, ahpState);
  if (!shown) return null;

  const banner = (
    <div className="border-l-4 border-slate-400 dark:border-slate-500 bg-slate-50 dark:bg-slate-800/40 px-3 py-2 text-sm text-slate-700 dark:text-slate-300">
      Ranking decision factors — how important is each for:{' '}
      <span className="font-medium">{ahpState.model?.goal ?? '(goal)'}</span>
    </div>
  );

  return <PairwiseComparisonLayer items={criteriaItems} tier={tier} matrix={matrix} banner={banner} isOwner={isOwner} />;
}

interface AlternativeLayerProps extends LayerProps {
  criterionId: string;
  criterionLabel: string;
  alternativeItems: StructuredItem[];
}

function AlternativeLayer({
  criterionId,
  criterionLabel,
  alternativeItems,
  tier,
  ahpState,
  userId,
  isOwner,
}: AlternativeLayerProps) {
  const answers = ahpState.responses?.[userId]?.alternativeMatrices?.[criterionId];
  const matrix = useLayerMatrix(criterionId, alternativeItems, answers, tier, ahpState);

  const banner = (
    <div className="border-l-4 border-slate-400 dark:border-slate-500 bg-slate-50 dark:bg-slate-800/40 px-3 py-2 text-sm text-slate-700 dark:text-slate-300">
      Ranking alternatives with respect to:{' '}
      <span className="font-medium">{criterionLabel}</span>
    </div>
  );

  return (
    <PairwiseComparisonLayer
      items={alternativeItems}
      tier={tier}
      matrix={matrix}
      banner={banner}
      isOwner={isOwner}
      mode="preference"
      criterionLabel={criterionLabel}
    />
  );
}

interface ComparisonPanelProps {
  ahpState: UseAHPReturn;
  userId: string;
}

/**
 * The matrices end with their decision (v0.23.3, R1): another decision gets new ones, so a comparison is saved to the
 * decision that was on screen when it was set, and nothing of it is shown in the next.
 */
export default function ComparisonPanel({ ahpState, userId }: ComparisonPanelProps) {
  return <DecisionComparisons key={ahpState.modelId ?? ''} ahpState={ahpState} userId={userId} />;
}

function DecisionComparisons({ ahpState, userId }: ComparisonPanelProps) {
  const [activeLayer, setActiveLayer] = useState('criteria');

  const structure = ahpState.structure;
  const tier = (ahpState.model?.completionTier ?? 4) as CompletionTier;

  const criteriaItems = structure?.criteria ?? [];
  const alternativeItems = structure?.alternatives ?? [];
  const factorsKey = useListKey(criteriaItems);
  const alternativesKey = useListKey(alternativeItems);

  const hasSufficientStructure = criteriaItems.length >= 2 && alternativeItems.length >= 2;

  if (!ahpState.modelId) {
    return <p className="text-gray-500 dark:text-gray-400">Create a decision first in the Decisions tab.</p>;
  }

  if (!hasSufficientStructure) {
    return (
      <p className="text-gray-500 dark:text-gray-400">
        Add at least 2 decision factors and 2 alternatives in the Decision tab.
      </p>
    );
  }

  if (exceedsComparisonLimit(criteriaItems.length, tier) || exceedsComparisonLimit(alternativeItems.length, tier)) {
    return (
      <p className="text-gray-500 dark:text-gray-400">
        This decision has more than {MAX_COMPARISON_ITEMS} decision factors or alternatives, which is more than can be
        compared at this completion tier. Remove some in the Decision tab, or use the Quick tier, to compare them.
      </p>
    );
  }

  const currentRole = ahpState.collaborators.find((c) => c.userId === userId)?.role;
  const isOwner = ahpState.collaborators.length === 0 || currentRole === 'owner';

  const isCriteriaLayer = activeLayer === 'criteria';
  const activeCriterion = !isCriteriaLayer
    ? criteriaItems.find((c) => c.id === activeLayer)
    : null;

  return (
    <div className="space-y-6">
      {/* Sticky band — bleed matches main p-6 in App.tsx; update together. */}
      <div className="sticky top-0 z-10 bg-white dark:bg-gray-900 py-2 flex gap-2 flex-wrap">
        <button
          onClick={() => setActiveLayer('criteria')}
          className={`px-3 py-1.5 text-sm rounded-md ${
            isCriteriaLayer
              ? 'bg-blue-600 text-white'
              : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
          }`}
        >
          Decision Factors
        </button>
        {criteriaItems.map((crit) => (
          <button
            key={crit.id}
            onClick={() => setActiveLayer(crit.id)}
            className={`px-3 py-1.5 text-sm rounded-md ${
              activeLayer === crit.id
                ? 'bg-blue-600 text-white'
                : 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700'
            }`}
          >
            {crit.label}
          </button>
        ))}
      </div>

      {ahpState.model?.goal && (
        <details className="text-sm">
          <summary className="cursor-pointer text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300">
            Reminder: decision goal
          </summary>
          <p className="mt-2 text-gray-700 dark:text-gray-300">{ahpState.model.goal}</p>
        </details>
      )}

      <FactorLayer
        key={factorsKey}
        shown={isCriteriaLayer}
        criteriaItems={criteriaItems}
        tier={tier}
        ahpState={ahpState}
        userId={userId}
        isOwner={isOwner}
      />

      {activeCriterion && (
        <AlternativeLayer
          key={`${activeCriterion.id} ${alternativesKey}`}
          criterionId={activeCriterion.id}
          criterionLabel={activeCriterion.label}
          alternativeItems={alternativeItems}
          tier={tier}
          ahpState={ahpState}
          userId={userId}
          isOwner={isOwner}
        />
      )}
    </div>
  );
}
