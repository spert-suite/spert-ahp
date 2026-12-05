// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { ModelIndexEntry } from '../../types/ahp';

/**
 * The decision tile's one corner icon (v0.21.8, A-01 tile Leave).
 *
 * The OWNER FIELD decides, never the role:
 *  - local storage: Delete, on every tile;
 *  - cloud, the signed-in person is the `owner` field: Delete;
 *  - cloud, anyone else: Leave. That includes someone whose role is 'owner' without being the owner field (the rules'
 *    owner update admits their Leave), and a decision whose owner field is '' (the admin tool's hold after the owner's
 *    account was deleted) or missing. A refused Leave is shown, never swallowed;
 *  - cloud with no one signed in: nothing (there is no owner to match and no member to leave).
 * A tile shows one of them at most, never both.
 */
export type TileCorner = 'delete' | 'leave' | null;

export function tileCorner(mode: 'local' | 'cloud', uid: string | undefined, entry: Pick<ModelIndexEntry, 'owner'>): TileCorner {
  if (mode !== 'cloud') return 'delete';
  if (!uid) return null;
  return entry.owner === uid ? 'delete' : 'leave';
}

/** Delete's slot, which Leave takes for a member: the same place and size. Both corner buttons carry it. */
export const TILE_CORNER_SLOT = 'absolute top-3 right-3 rounded p-1';

/**
 * Both corner icons: grey at rest, red on hover and on keyboard focus (focus-visible joined Delete's hover at v0.21.8,
 * so the two behave alike).
 */
export const TILE_CORNER_COLOURS =
  'text-gray-300 hover:bg-red-50 hover:text-red-500 focus-visible:bg-red-50 focus-visible:text-red-500 dark:text-gray-600 dark:hover:bg-red-950 dark:hover:text-red-400 dark:focus-visible:bg-red-950 dark:focus-visible:text-red-400';
