// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/** The Cloud Function callables, answered locally (ACCT26 tests): no invitations pending, every admin call accepted. */
export const callablesModule = {
  callClaimPendingInvitations: async () => ({ claimed: [] }),
  callRevokeInvite: async () => ({}),
  callResendInvite: async () => ({}),
  callUpdateInvite: async () => ({}),
  callSendInvitationEmail: async () => ({}),
  requireFunctions: () => ({}),
};
