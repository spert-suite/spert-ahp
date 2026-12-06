# ACCT26 T12 fixtures

Stored browser states produced by **v0.22.0's own code** (commit `8620192`), for the account contract's T12
(`ACCOUNT-CONTRACT.md` §14): the adoption must keep I1–I3 on every one of them.

- Produced by `capture.test.ts`, which ran in jsdom against the rules-faithful fake Firestore
  (`src/__tests__/fakes/fakeFirestore.ts`) and drove v0.22.0's `LocalStorageAdapter`, `uploadLocalToCloud`,
  `performSignOutWithCleanup`, consent and invite modules. It was committed first, with these files, and deleted by
  the adoption commit: `git log --diff-filter=D -- src/__tests__/fixtures/acct26/capture.test.ts` finds it.
- Never from a real person's browser, and never from Firestore.
- Each file: `local` (localStorage), `session` (sessionStorage) and `account` (the fake's `spertahp_projects` documents).

| File | State |
|---|---|
| F1 | signed-out local |
| F2 | signed-in local (shown as the browser's own: AHP's store is not keyed by account) |
| F3 | cloud, signed in, with the copies the old upload kept (S1) |
| F4 | cloud first-load pending (the pre-popup flag set) |
| F5 | cloud mode with no session, after an invite landing |
| F6 | after the person's own cloud sign-out (`'all'`) |
| F7 | after an involuntary sign-out (`'confirmedInCloud'`) |
| F8 | a copy another account uploaded here and shared (S3) |
| F9 | uploaded, switched to local, signed out (S2a) |
| F10 | tab dismissals and an invite token |
| F11 | an index entry whose meta key is missing |
| F12 | an unknown `ahp/*` key (I1) |
