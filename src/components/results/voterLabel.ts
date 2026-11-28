// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The name a voter is shown by on the Individual Voter Rankings cards and the radar chart's legend.
 *
 * Their display name when they have one. Otherwise, your own voter reads "You" (v0.21.2, FRAME26 follow-up A3; William's
 * words W4, 2026-11-28): in local storage there is no profile, so your card used to read the first eight characters of
 * the browser's internal id, "user-179…". Anyone else with no profile, which happens only in cloud storage, keeps the
 * shortened id, as before.
 */
export function voterLabel(userId: string, displayName: string | undefined, currentUserId: string | undefined): string {
  const name = displayName?.trim();
  if (name) return name;
  if (currentUserId !== undefined && userId === currentUserId) return 'You';
  return `${userId.slice(0, 8)}…`;
}
