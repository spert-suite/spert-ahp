// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { signOut as firebaseSignOut } from 'firebase/auth';
import { auth } from './firebase';
import { clearLocalConsent } from './consent';
import { runSignOutCleanup } from './signOutCleanupRegistry';
import { bumpSynthesisGeneration } from './synthesisGeneration';
import { HAS_UPLOADED_KEY } from '../storage/migration';
import { clearConfirmedCloudIds, getConfirmedCloudIds } from '../storage/confirmedCloudIds';

const ATTRIBUTION_KEY = 'ahp/exportAttribution';

// Must match MODE_KEY in StorageContext.tsx. Duplicated here to avoid
// importing a React module into a plain utility.
const STORAGE_MODE_KEY = 'ahp/storageMode';
const MODELS_PREFIX = 'ahp/models/';
const MODEL_INDEX_KEY = 'ahp/modelIndex';

// Intentionally NOT cleared on sign-out:
//   - ahp/sessionUserId, ahp/workspaceId — random browser-scoped opaque
//     identifiers used as `_originRef` fingerprints by migration.ts and
//     the change-log path. They are not PII. Clearing them would break
//     workspace continuity for repeated local→cloud migrations on the
//     same device.
//   - spert-theme — user UI preference, not user-scoped.
//   - spert_firstRun_seen, ahp/suppressLocalStorageWarning — the two
//     app-wide notice preferences (terms notice dismissed; local-mode
//     caution turned off in Settings). Per-browser preferences, kept on
//     purpose to match MyScrumBudget and Story Map, which preserve theirs
//     (v0.18.46). Defined in lib/appNotices.ts.
// All other ahp/* keys ARE cleared (consent, attribution, migration
// flag) — see v0.12.2 audit F5; the ahp/* keys listed above are the
// deliberate exceptions. The sessionStorage invite token is not cleared
// here either (WI-3 ruling R12): AuthContext's handleSignOut drops it on a
// real sign-out. AuthProvider runs this function only after it has seen a
// user (lastUserRef); a signed-out load's startup null clears only the
// consent cache (v0.21.5, R12(b)).

/**
 * Clear all local project data (model index + all per-model keys).
 * Called only when signing out of cloud mode to prevent the previous
 * cloud user's local decisions from appearing in the next user's
 * migration prompt when they switch to cloud mode.
 *
 * NOT called in local-mode sign-out — doing so would destroy the user's
 * only data copy.
 *
 * Edge case: if a user signs into cloud, switches the UI to local mode,
 * then signs out, storageMode reads 'local' at sign-out time and this
 * function does NOT run. The cloud-era local data persists. This is
 * correct: in local mode the data may be the user's only copy.
 *
 * Iterates a key snapshot to avoid mutation-during-iteration bugs.
 */
export function clearLocalProjectData(): void {
  localStorage.removeItem(MODEL_INDEX_KEY);
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(MODELS_PREFIX)) keysToRemove.push(k);
  }
  for (const k of keysToRemove) localStorage.removeItem(k);
}

/**
 * Remove only the local decisions whose ids are in `ids` (their per-model keys and their index rows), keeping every
 * other local decision. v0.21.6, A-01 E, decision 11a.
 */
export function clearLocalModels(ids: ReadonlySet<string>): void {
  if (ids.size === 0) return;
  const keysToRemove: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (!k || !k.startsWith(MODELS_PREFIX)) continue;
    const id = k.slice(MODELS_PREFIX.length).split('/')[0] ?? '';
    if (ids.has(id)) keysToRemove.push(k);
  }
  for (const k of keysToRemove) localStorage.removeItem(k);
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(MODEL_INDEX_KEY) ?? '[]');
    if (Array.isArray(parsed)) {
      const kept = parsed.filter((e) => !ids.has((e as { modelId?: unknown } | null)?.modelId as string));
      localStorage.setItem(MODEL_INDEX_KEY, JSON.stringify(kept));
    }
  } catch {
    // An unreadable index is left as it is; the per-model keys above are already gone.
  }
}

/**
 * What a cloud-mode sign-out does with the decisions stored on this browser (v0.21.6, A-01 E):
 * - `'all'`: delete every one. Only the person's own sign-out passes it (AuthContext's handleSignOut), and only after
 *   Settings has warned them, named the decisions that are not in their cloud, and offered the upload (decision 11).
 * - `'confirmedInCloud'` (the default, for the involuntary paths: a session revoked mid-use, a failed consent write, a
 *   consent mismatch): delete only those whose ids were read from the server as being in this person's cloud during
 *   this tab, and keep the rest, so the next signed-in load offers them for upload. Nothing read → nothing deleted.
 *   Nobody can be warned on these paths (decision 11a: KEEP, William, 2026-12-05).
 */
export type LocalModelsOnSignOut = 'all' | 'confirmedInCloud';

export async function performSignOutWithCleanup(
  { localModels = 'confirmedInCloud' }: { localModels?: LocalModelsOnSignOut } = {},
): Promise<void> {
  // G1: discard in-flight synthesis before clearing credentials.
  // Must be first so any in-flight runSynthesis awaits short-circuit
  // before the store is zeroed.
  bumpSynthesisGeneration();
  clearLocalConsent();
  localStorage.removeItem(ATTRIBUTION_KEY);
  localStorage.removeItem(HAS_UPLOADED_KEY);
  // The pending invite token is not dropped here (WI-3 ruling R12): AuthContext's handleSignOut drops it on a real
  // sign-out, and a revoked session or a failed consent write keeps it, so the invitee can sign in again.
  // E2a: read mode BEFORE runSignOutCleanup(), which resets it to 'local'
  // via the StorageContext registry callback.
  const storageMode = localStorage.getItem(STORAGE_MODE_KEY);
  if (storageMode === 'cloud') {
    if (localModels === 'all') {
      clearLocalProjectData();
    } else {
      clearLocalModels(getConfirmedCloudIds() ?? new Set());
    }
  }
  clearConfirmedCloudIds();
  await runSignOutCleanup();
  if (auth) await firebaseSignOut(auth);
}
