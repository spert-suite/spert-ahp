<!-- Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
     Licensed under the GNU General Public License v3.0.
     See LICENSE file in the project root for full license text. -->

# SPERT® AHP: roadmap and deferred items

This file lists work that was found and deliberately **not** done, so it can be weighed later. It records findings, not
decisions: nothing here is scheduled until the owner says so. Add new items in the same shape:
- what it is;
- where it is;
- what was measured;
- why it waited;
- a suggested fix.

When an item ships, delete it here and say so in `CHANGELOG.md`.

---

## From the FRAME26 follow-ups

These were found while v0.21.2 made the owner-only controls owner-only in cloud storage and replaced three
developer-style messages (spert-suite/spert-ahp#111, 2026-11-28). They sat outside that release's approved scope, so
William parked them for a later pass ("Q8" on the follow-ups plan). The evidence is in
`~/Developer/frame26-evidence/FU-AHP/` (`STEP1-REPORT.md`, `STEP2-REPORT.md`). Line numbers are as of v0.21.2
(`8966007`).

### "No voting members with comparisons" is internal text

- **What:** when a synthesis runs and no voting member has made any comparison yet, the error a user can see is the
  maths' own message: "No voting members with comparisons". It reads like a developer note, as the unanswered-pair
  message did before v0.21.2. The FU-AHP seat reports that it shows only in cloud storage, where the voters are the
  decision's members.
- **Where:** `src/core/math/aggregation.ts:42`. It is thrown with `ERROR_CODES.EMPTY_VOTER_SET`.
  `src/hooks/synthesisPipeline.ts` rewrites the unanswered-pair error into plain words (v0.21.2), but not this one.
- **What was measured:** read from code. The FU-AHP seat noted it at Step 1 (2026-11-28), and Orch-FRAME-2 re-read the
  throw on `main`. Whether it can occur in local storage has not been tested.
- **Why it waited:** v0.21.2 rewrote only the three messages approved for it. New words are William's to approve.
- **Suggested fix:** in `synthesisPipeline.ts`, catch `EMPTY_VOTER_SET` beside the unanswered-pair case and rethrow it
  in plain words, for example "Synthesis can't run yet: no voter has made any comparisons. Compare the items on the
  Compare tab, then click Run Synthesis again." The words need William's approval. Keep the maths' message and code
  unchanged for the tests that rely on them.
