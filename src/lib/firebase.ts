// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { initializeApp, getApps, type FirebaseApp } from 'firebase/app';
import { initializeFirestore, memoryLocalCache, terminate, type Firestore } from 'firebase/firestore';
import { getAuth, type Auth } from 'firebase/auth';
import { getFunctions, type Functions } from 'firebase/functions';

const firebaseConfig = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
};

const isFirebaseConfigured = Boolean(firebaseConfig.apiKey);

// memoryLocalCache: avoids stale security rule decisions cached in IndexedDB
// (GanttApp lesson — persistent cache retains stale permission_denied state)
const newInstance = (a: FirebaseApp): Firestore => initializeFirestore(a, { localCache: memoryLocalCache() });

let app: FirebaseApp | null = null;
let currentDb: Firestore | null = null;
let authInstance: Auth | null = null;
let functionsInstance: Functions | null = null;

if (isFirebaseConfigured) {
  app = getApps().length === 0
    ? initializeApp(firebaseConfig as Record<string, string>)
    : getApps()[0]!;
  currentDb = newInstance(app);
  authInstance = getAuth(app);
  // Region must match the deployed Cloud Functions region (us-central1).
  functionsInstance = getFunctions(app, 'us-central1');
}

/**
 * The CURRENT Firestore instance (ACCT26 v0.23.2, contract §8 step 2, P2), or null when Firebase is not configured.
 *
 * ⚠️ Read it at the moment of use, every time, and never keep the result: `replaceFirestoreInstance` swaps it at every
 * sign-out and at a change of person, and the old one then refuses every call with `failed-precondition` (Story Map's
 * R7 M2). A module-level `db` constant, or a `const db = getDb()` held across an `await`, would keep using it.
 * `src/__tests__/account/firestoreInstance.test.ts` holds this.
 */
export function getDb(): Firestore | null {
  return currentDb;
}

/**
 * Replace the Firestore instance with a new one, then end the old (contract §8 step 2; Story Map `lib/firebase.ts`).
 *
 * Why: the SDK keeps each person's unsent writes in memory and sends them if that person signs in again in this page
 * (R7 M3, measured on the emulator), which D12 forbids. An ended instance never sends them.
 *
 * The swap is synchronous: `terminate()` unregisters the old instance from the app before its first await
 * (`@firebase/firestore` 4.14), so `initializeFirestore` right after it builds a NEW instance, and every `getDb()` from
 * here on sees it. Only then is the old one's end awaited.
 *
 * ⚠️ A write of the old instance NEVER settles once it has ended (R7 M3), and a read in flight rejects `aborted`. Nothing
 * may await one after this call: the sign-out's flush runs before it, bounded at 5 s.
 */
export async function replaceFirestoreInstance(): Promise<void> {
  const a = app;
  const old = currentDb;
  if (!a || !old) return;
  const ending = terminate(old);
  currentDb = newInstance(a);
  await ending;
}

export const auth = authInstance;
export const functions = functionsInstance;
export const isFirebaseAvailable = isFirebaseConfigured && app !== null;

// ─── Cloud Function callables (suite-wide, shared spert-suite project) ───
// Schemas defined in spert-landing-page/functions/src. Region us-central1.

export interface SendInvitationEmailInput {
  appId: 'spertahp';
  modelId: string;
  emails: string[];
  role: 'editor' | 'viewer';
  isVoting: boolean;
}

export interface SendInvitationEmailResult {
  added: string[];
  invited: string[];
  failed: Array<{
    email: string;
    reason: 'invalid-email' | 'already-member' | 'already-invited' | 'send-failed';
  }>;
}

export interface ClaimedInvitation {
  appId: string;
  modelId: string;
  modelName: string;
}

export interface ClaimPendingInvitationsResult {
  claimed: ClaimedInvitation[];
}

/**
 * The claim's answer when it claimed nothing, or was refused (v0.21.3, WI-3). Rows claimed still go out as
 * `spert:models-changed` with `{ claimed }`, unchanged; every other settlement goes out as this event, exactly once.
 * The name and the shape are the suite's, shared with every SPERT app that claims invitations.
 */
export const INVITE_CLAIM_SETTLED_EVENT = 'spert:invite-claim-settled';

export type InviteClaimSettledDetail =
  | { outcome: 'none'; email: string | null }
  | { outcome: 'error'; code: string };

// ─── Revoke / Resend (Phase 3.5) ────────────────────────────

export interface RevokeInviteInput {
  tokenId: string;
}

export interface RevokeInviteResult {
  revoked: true;
}

export interface ResendInviteInput {
  tokenId: string;
}

export interface ResendInviteResult {
  resent: true;
  emailSendCount: number;
}

// ─── Update pending invitation (v0.12.0) ────────────────────

export interface UpdateInviteInput {
  tokenId: string;
  isVoting: boolean;
}

export interface UpdateInviteResult {
  updated: true;
}

// Callable wrappers live in src/lib/callables.ts (Lesson 61). Import
// callSendInvitationEmail / callClaimPendingInvitations / callRevokeInvite /
// callResendInvite / callUpdateInvite from there, not from this module.
