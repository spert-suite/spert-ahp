// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The ids of the signed-in person's cloud decisions, as last read FROM THE SERVER in this tab (v0.21.6, A-01 E).
 *
 * Only `FirestoreAdapter.listModelIdsFromServer` records a list, and a successful upload adds its id. Never filled from
 * `listModels`, whose `getDocs` can answer from the (empty) memory cache while offline.
 *
 * Read by `performSignOutWithCleanup` on an involuntary sign-out (a revoked session, a consent failure), when nothing
 * can be read from Firestore any more: it deletes only the local decisions whose ids are here, and keeps the rest, so
 * the next signed-in load can offer them for upload (decision 11a). No list known → nothing is deleted. Cleared by the
 * cleanup, so it never outlives the person it was read for.
 */
let confirmed: Set<string> | null = null;

export function recordConfirmedCloudIds(ids: Iterable<string>): void {
  confirmed = new Set(ids);
}

export function addConfirmedCloudId(id: string): void {
  if (confirmed) confirmed.add(id);
}

/**
 * v0.21.7: a Leave takes the decision out of the person's cloud list. Without this, an involuntary sign-out later in
 * the tab would treat a same-id local decision as safely in the cloud and delete it.
 */
export function forgetConfirmedCloudId(id: string): void {
  if (confirmed) confirmed.delete(id);
}

/** A copy, or null when no list has been read from the server since the last sign-out. */
export function getConfirmedCloudIds(): Set<string> | null {
  return confirmed ? new Set(confirmed) : null;
}

export function clearConfirmedCloudIds(): void {
  confirmed = null;
}
