// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * Leave decision (v0.21.7, A-01 C): the wording, and the one reason table every SPERT app uses for a refused Leave.
 *
 * The wording was ruled for the whole A-01 build (Orch-A01, 2026-12-05); change it only with a new ruling. A refusal is
 * always shown, never swallowed: it is also what makes a later rules rollback visible.
 */

export const LEAVE_BUTTON = 'Leave decision';
export const LEAVE_CONFIRM_TITLE = 'Leave this decision?';
export const LEAVE_CANCEL = 'Cancel';
export const LEAVE_SHARED_LINE = 'This decision was shared with you.';

/** The decision's name as the Leave messages quote it: its title, else App's "Untitled decision". */
export function leaveName(title: string | null | undefined): string {
  return title?.trim() || 'Untitled decision';
}

export function leaveConfirmBody(name: string): string {
  return `You will no longer see “${name}” or be able to open it. Its owner can add you back at any time, without asking you.`;
}

export function leftNotice(name: string): string {
  return `You left “${name}”.`;
}

/** Why the adapter itself declined, before anything was sent. */
export type LeaveRefusalCode = 'not-member' | 'owner';

/** Thrown by `leaveModel` when its own raw read shows the Leave cannot apply. Nothing was written. */
export class LeaveRefusal extends Error {
  readonly code: LeaveRefusalCode;
  constructor(code: LeaveRefusalCode) {
    super(code === 'owner' ? 'The owner cannot leave their own decision.' : 'Not a member of this decision.');
    this.name = 'LeaveRefusal';
    this.code = code;
  }
}

/** The suite's reason table (Orch-A01, 2026-12-05). Never the raw error text. */
export function leaveRefusalReason(err: unknown): string {
  if (err instanceof LeaveRefusal) {
    return err.code === 'owner' ? 'you are its owner' : 'you are no longer a member of it';
  }
  const code = (err as { code?: unknown } | null)?.code;
  if (code === 'permission-denied') return 'the server refused it';
  if (code === 'unavailable') return 'the server could not be reached';
  return 'something went wrong';
}

export function leaveRefusalText(name: string, err: unknown): string {
  return `You couldn’t leave “${name}”: ${leaveRefusalReason(err)}. Nothing was changed.`;
}
