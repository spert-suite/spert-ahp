// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * Shown while the open decision holds comparisons that name no item (`namesNoItem`, core/answerOrder.ts): to the person
 * who made them and to the decision's owner, until that person next saves. Nothing says which items they belong to, so
 * AHP can't put them right, and it has no Dismiss. The words are William's (v0.23.4, sentence 6).
 */
export default function AffectedDecisionNotice() {
  return (
    <div role="status" className="sf-notice sf-notice--caution">
      <p>
        Some comparisons in this decision may be beside the wrong items, or missing. This can happen if factors or
        alternatives were changed in a version of AHP before 0.23.4, or while someone was still using one. On the Compare
        tab, check your comparisons under Decision Factors and under each factor. Correct any that are wrong, and fill in
        any marked “Not set”. In a shared decision, each person checks their own. Then the synthesis needs to be run again.
      </p>
    </div>
  );
}
