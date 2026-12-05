// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect } from 'vitest';
import {
  THIS_APP_ID,
  APP_NAMES_BY_APP_ID,
  appDisplayName,
  listNames,
  claimedLocalHint,
  claimedElsewhereMessage,
  claimNoneMessage,
  claimErrorMessage,
  describeClaimFailure,
  CLAIM_TIMEOUT_MESSAGE,
} from '../claimWording';

// The claim wording (v0.21.3, WI-3): plan §3.4 with R4, verbatim, and R13's local-mode hint.
const TEMPORARY =
  'A temporary problem stopped the invitation from being accepted. Open the link from your invitation email to try again — the invitation is still pending.';

describe('claimWording', () => {
  it("filters on the claim callable's appId, never the consent id", () => {
    expect(THIS_APP_ID).toBe('spertahp');
    expect(THIS_APP_ID).not.toBe('spert-ahp');
  });

  it("mirrors landing's APP_NAMES_BY_APP_ID (da59618)", () => {
    expect(APP_NAMES_BY_APP_ID).toEqual({
      spertahp: 'SPERT AHP',
      spertcfd: 'SPERT CFD',
      ganttapp: 'GanttApp',
      spertforecaster: 'SPERT Forecaster',
      spertstorymap: 'SPERT Story Map',
      spertscheduler: 'SPERT Scheduler',
      myscrumbudget: 'MyScrumBudget',
    });
  });

  it('shows an unknown app id raw (R5), and never reads Object.prototype', () => {
    expect(appDisplayName('newapp')).toBe('newapp');
    expect(appDisplayName('constructor')).toBe('constructor');
  });

  it('joins names "A", "A and B", "A, B and C"', () => {
    expect(listNames([])).toBe('');
    expect(listNames(['A'])).toBe('A');
    expect(listNames(['A', 'B'])).toBe('A and B');
    expect(listNames(['A', 'B', 'C'])).toBe('A, B and C');
  });

  it('local-mode hint: "it" for one decision, "them" for several (R13)', () => {
    expect(claimedLocalHint(1)).toBe('Switch to Cloud Storage in Settings to view it.');
    expect(claimedLocalHint(2)).toBe('Switch to Cloud Storage in Settings to view them.');
  });

  it('outcome 2, one app and several', () => {
    expect(claimedElsewhereMessage(['SPERT Story Map'])).toBe(
      'Your invitation was accepted in SPERT Story Map, not in SPERT AHP. Open SPERT Story Map to see it.',
    );
    expect(claimedElsewhereMessage(['SPERT Story Map', 'GanttApp'])).toBe(
      'Your invitation was accepted in SPERT Story Map and GanttApp, not in SPERT AHP. Open those apps to see them.',
    );
  });

  it('outcome 3, with an email, and with a null or empty one', () => {
    expect(claimNoneMessage('a@b.edu')).toBe(
      'No pending invitation was found for a@b.edu. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.',
    );
    const anon =
      'No pending invitation was found for the account you signed in with. If you have already accepted it, you should already have access. Otherwise, check that this is the address the invitation was sent to, or ask the person who invited you to send a new one.';
    expect(claimNoneMessage(null)).toBe(anon);
    expect(claimNoneMessage('')).toBe(anon);
  });

  it('outcome 4 maps by code, each with its functions/ prefix', () => {
    expect(claimErrorMessage('functions/failed-precondition')).toBe(
      "Invitations can't be accepted with this sign-in method because its email address isn't verified. Sign in with Google or Microsoft instead.",
    );
    expect(claimErrorMessage('functions/unauthenticated')).toBe(
      'Your session expired before the invitation could be accepted. Sign in again, then open the link from your invitation email.',
    );
    expect(claimErrorMessage('functions/unavailable')).toBe(TEMPORARY);
    expect(claimErrorMessage('functions/internal')).toBe(TEMPORARY);
    expect(claimErrorMessage('functions/deadline-exceeded')).toBe(TEMPORARY);
  });

  it("an unmapped or bare code gets outcome 5's wording, never the server's message (W6)", () => {
    expect(claimErrorMessage('internal')).toBe(CLAIM_TIMEOUT_MESSAGE);
    expect(claimErrorMessage('unknown')).toBe(CLAIM_TIMEOUT_MESSAGE);
    expect(claimErrorMessage('functions/permission-denied')).toBe(CLAIM_TIMEOUT_MESSAGE);
    expect(claimErrorMessage('toString')).toBe(CLAIM_TIMEOUT_MESSAGE);
  });

  it('describeClaimFailure: timer, none and error', () => {
    expect(CLAIM_TIMEOUT_MESSAGE).toBe(
      "We couldn't confirm your invitation. Check your connection, then open the link from your invitation email to try again.",
    );
    expect(describeClaimFailure(null)).toBe(CLAIM_TIMEOUT_MESSAGE);
    expect(describeClaimFailure({ outcome: 'none', email: 'a@b.edu' })).toBe(claimNoneMessage('a@b.edu'));
    expect(describeClaimFailure({ outcome: 'error', code: 'functions/internal' })).toBe(TEMPORARY);
  });
});
