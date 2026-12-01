// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { useStorage } from '../contexts/StorageContext';
import { INVITATIONS_ENABLED } from '../lib/featureFlags';
import {
  captureInviteTokenFromUrl,
  INVITE_SESSION_KEY as SESSION_KEY,
} from '../lib/captureInviteTokenFromUrl';
import {
  INVITE_CLAIM_SETTLED_EVENT,
  type ClaimedInvitation,
  type InviteClaimSettledDetail,
} from '../lib/firebase';
import { THIS_APP_ID, UNTITLED, appDisplayName } from '../lib/claimWording';

const GRACE_TIMEOUT_MS = 30_000;

export type InvitationLandingState =
  | { kind: 'idle' }
  | { kind: 'pre_auth'; tokenId: string }
  | { kind: 'claiming'; tokenId: string }
  | { kind: 'claimed'; modelNames: string[] }
  | { kind: 'claimed_elsewhere'; apps: string[] }
  | { kind: 'failed'; settled: InviteClaimSettledDetail | null };

/**
 * Files a `spert:models-changed` answer. The server claims every SPERT app's pending invitations for the address and
 * returns them all, so the filter key is the callable's appId (`THIS_APP_ID`, 'spertahp'), never the consent id
 * ('spert-ahp'). Any row for this app is `claimed`, a blank or missing name showing as "Untitled" (WI-3 ruling R9);
 * otherwise `claimed_elsewhere`, its apps de-duplicated in claim order. `null` for no rows at all, which is also what
 * an import's detail-less event gives.
 */
export function fileClaimedRows(
  rows: readonly Partial<ClaimedInvitation>[],
): Extract<InvitationLandingState, { kind: 'claimed' | 'claimed_elsewhere' }> | null {
  if (rows.length === 0) return null;
  const mine = rows.filter((r) => r.appId === THIS_APP_ID);
  if (mine.length > 0) {
    return {
      kind: 'claimed',
      modelNames: mine.map((r) => (typeof r.modelName === 'string' && r.modelName.trim()) ? r.modelName : UNTITLED),
    };
  }
  return { kind: 'claimed_elsewhere', apps: [...new Set(rows.map((r) => appDisplayName(String(r.appId))))] };
}

/**
 * The sign-in edges: `pre_auth` → `claiming` when a user is signed in; `claiming` → `idle` when the user signs out
 * (WI-3 ruling R2). Anything else stays, so a settlement that arrived while still `pre_auth` is never overwritten.
 */
export function authEdge(
  state: InvitationLandingState,
  signedIn: boolean,
): InvitationLandingState | null {
  if (state.kind === 'pre_auth' && signedIn) return { kind: 'claiming', tokenId: state.tokenId };
  if (state.kind === 'claiming' && !signedIn) return { kind: 'idle' };
  return null;
}

function hasInviteKey(): boolean {
  try {
    return sessionStorage.getItem(SESSION_KEY) !== null;
  } catch {
    return false;
  }
}

function consumeInviteKey(): void {
  try {
    sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // sessionStorage unavailable — nothing to consume.
  }
}

/**
 * Manages the ?invite=tokenId landing flow (six states since v0.21.3, WI-3):
 *
 *   idle               — nothing to show
 *   pre_auth           — invite key captured; not signed in yet
 *   claiming           — signed in; AuthContext has asked the server to claim
 *   claimed            — rows for this app ("You've been added to …")
 *   claimed_elsewhere  — rows, none for this app (accepted in another SPERT app)
 *   failed             — no rows, refused, or no answer within 30 s; `settled` says which (null: the timer)
 *
 * How the answer reaches this hook: AuthContext's onAuthStateChanged fires the claim (lib/claimPendingInvitations.ts)
 * after the Terms check and BEFORE setUser, and its answer arrives as one of two window events, possibly while this
 * hook is still `pre_auth`. So the failure gate is the invite key, never the state, and only `pre_auth` moves to
 * `claiming`, so a settled `failed` is never overwritten by sign-in.
 *
 * Every outcome, success included, needs the invite key (Lesson 27, kept by WI-3 ruling R1): a sign-in without the
 * link sees no banner, and claimed decisions simply appear in the list. Every outcome consumes the key before its
 * setState (Lesson 59), as do the timer, sign-out during `claiming` (R2) and dismiss().
 *
 * The key must survive a signed-out landing. Until v0.21.3 the shared sign-out cleanup removed it on the startup null
 * auth event of every signed-out load, a few milliseconds after Effect 1 captured it (WI-3 ruling R12).
 *
 *   - Effect 1: capture ?invite= on mount, persist to sessionStorage, strip URL, and pre-flip storage mode to 'cloud'
 *     (Lesson 28 gate: only with no local decisions).
 *   - Effect 2: rehydrate pre_auth from sessionStorage when idle and signed out (route changes, re-mounts).
 *   - The sign-in edges (authEdge) are applied during render, not in an effect (WI-3 ruling R14: no new lint warning).
 *   - Effect 3: `spert:models-changed` → claimed / claimed_elsewhere (fileClaimedRows), key-gated.
 *   - Effect 4: `spert:invite-claim-settled` → failed, key-gated.
 *   - Effect 5: the 30 s last resort from `claiming`: failed with the timeout wording. Not the failure channel; every
 *     answer the server gives settles through Effect 3 or 4.
 *
 * Behind INVITATIONS_ENABLED — short-circuits to 'idle' when off.
 */
export function useInvitationLanding(): {
  state: InvitationLandingState;
  dismiss: () => void;
} {
  const { user } = useAuth();
  const { adapter, switchMode, isCloudAvailable } = useStorage();
  const [state, setState] = useState<InvitationLandingState>({ kind: 'idle' });

  // The sign-in edges, adjusted during render (React's "storing information from previous renders" pattern): the
  // condition is false again once the new state is in, so this settles in one extra render. Sign-out during
  // `claiming` consumes the key (R2), which is idempotent under StrictMode's double render.
  const edge = INVITATIONS_ENABLED ? authEdge(state, user !== null) : null;
  if (edge !== null) {
    if (edge.kind === 'idle') consumeInviteKey();
    setState(edge);
  }

  // Effect 1 — capture ?invite= on mount; auto-flip storage mode.
  // deps intentionally [] — mount-only landing capture; adapter/switchMode/
  // isCloudAvailable captured at mount, subsequent changes don't replay
  // the URL handling. URL capture extracted to captureInviteTokenFromUrl
  // for testability (Lesson 58).
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    const token = captureInviteTokenFromUrl();
    if (!token) return;
    // Pre-flip the storage preference so that whatever path the user
    // takes to sign in (banner CTA or header AuthChip), they end up in
    // cloud mode and can see the freshly-claimed shared project.
    //
    // localProjectCount === 0 gate (Lesson 28): never auto-flip when the
    // device already has local projects — silently flipping would orphan
    // the user's local data path. The check is async (adapter capability)
    // and fire-and-forget so it doesn't block the pre_auth transition.
    //
    // ⚠️ Known, not fixed here (WI-3 R12(b), a follow-up): on a signed-out load the startup null auth event resets the
    // mode to 'local' moments later, undoing this flip. The banner's claimed state says so (R13's local-mode hint).
    if (isCloudAvailable) {
      void adapter.hasLocalProjects().then((has) => {
        if (!has) switchMode('cloud');
      });
    }
    setState({ kind: 'pre_auth', tokenId: token });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Effect 2 — rehydrate pre_auth from sessionStorage on remount when idle.
  // Handles route changes / React re-mounts where Effect 1's mount-only logic
  // doesn't replay. Only fires when state is idle and user not yet signed in.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    if (typeof window === 'undefined') return;
    if (state.kind !== 'idle') return;
    if (user) return;
    let stored: string | null = null;
    try {
      stored = sessionStorage.getItem(SESSION_KEY);
    } catch {
      // sessionStorage unavailable — non-fatal.
    }
    if (stored) {
      setState({ kind: 'pre_auth', tokenId: stored });
    }
  }, [state.kind, user]);

  // Effect 3 — rows claimed (`spert:models-changed`), gated on the invite key (Lesson 27, R1): without it, a normal
  // sign-in by a person with pending invitations would show an unexpected banner. useImportState dispatches the same
  // event with no detail, which files as null and changes nothing. Handlers capture only the stable setter.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    if (typeof window === 'undefined') return;
    const onChanged = (evt: Event) => {
      if (!hasInviteKey()) return;
      const detail = (evt as CustomEvent<{ claimed?: Partial<ClaimedInvitation>[] } | null>).detail;
      const filing = fileClaimedRows(detail?.claimed ?? []);
      if (filing === null) return;
      consumeInviteKey();
      setState(filing);
    };
    window.addEventListener('spert:models-changed', onChanged);
    return () => window.removeEventListener('spert:models-changed', onChanged);
  }, []);

  // Effect 4 — no rows, or refused (`spert:invite-claim-settled`): gated on the invite KEY, never on the state,
  // because the claim fires before setUser, so the answer can arrive while this hook is still `pre_auth`.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    if (typeof window === 'undefined') return;
    const onSettled = (evt: Event) => {
      if (!hasInviteKey()) return;
      const detail = (evt as CustomEvent<InviteClaimSettledDetail | null>).detail;
      if (!detail) return;
      consumeInviteKey();
      setState({ kind: 'failed', settled: detail });
    };
    window.addEventListener(INVITE_CLAIM_SETTLED_EVENT, onSettled);
    return () => window.removeEventListener(INVITE_CLAIM_SETTLED_EVENT, onSettled);
  }, []);

  // Effect 5 — the 30-second last resort, from `claiming` (Lesson 7). Fires only when no answer came (Functions
  // unavailable, a call that never returned) and says so. Consumes the key before setState (Lesson 59). A settlement
  // leaves `claiming`, and this effect's cleanup clears the timeout.
  useEffect(() => {
    if (!INVITATIONS_ENABLED) return;
    if (state.kind !== 'claiming') return;
    const timeout = setTimeout(() => {
      consumeInviteKey();
      setState({ kind: 'failed', settled: null });
    }, GRACE_TIMEOUT_MS);
    return () => clearTimeout(timeout);
  }, [state.kind]);

  return {
    state,
    dismiss: () => {
      consumeInviteKey();
      setState({ kind: 'idle' });
    },
  };
}
