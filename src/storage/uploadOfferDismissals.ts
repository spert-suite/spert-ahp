// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * "Keep on this browser" for the upload offer (v0.21.6, A-01 E, ruling P3a): it lasts for this tab only, per signed-in
 * person and per decision. The offer comes back at the next load, so a decision is never hidden for good. Settings'
 * "Skip" and a decision another account already holds are dismissed the same way.
 */
const PREFIX = 'ahp/uploadOfferKept/';

function storageKey(uid: string): string {
  return PREFIX + uid;
}

function read(uid: string): string[] {
  try {
    const raw = sessionStorage.getItem(storageKey(uid));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

export function getDismissedUploadOffers(uid: string): Set<string> {
  return new Set(read(uid));
}

export function dismissUploadOffers(uid: string, modelIds: Iterable<string>): void {
  const next = new Set(read(uid));
  for (const id of modelIds) next.add(id);
  try {
    sessionStorage.setItem(storageKey(uid), JSON.stringify([...next]));
  } catch {
    // sessionStorage may be unavailable (private or embedded contexts): the offer then simply returns.
  }
}
