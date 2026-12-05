// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { UploadFailureReason } from '../../storage/migration';

/**
 * The words for the local-to-cloud upload (v0.21.6, A-01 E): the failure list, the upload offer on the Decisions page
 * and the sign-out warning. Kept apart from the components so the tests can name them, and so this file exports no
 * component (react-refresh/only-export-components).
 */

export function untitled(title: string): string {
  return title.trim() || 'Untitled decision';
}

export function uploadFailureText(reason: UploadFailureReason, error: string): string {
  switch (reason) {
    case 'other-account':
      return 'This decision couldn’t be uploaded to your account. This usually means it is already in another person’s account. It stays on this browser. To keep a copy in your account, export it to a file and import it.';
    case 'unreadable':
      return 'It couldn’t be read on this browser.';
    default:
      return `The upload didn’t go through (${error}). It stays on this browser; you can try again.`;
  }
}

export const FAILURE_HEADING_NOT_SWITCHED =
  'Some decisions couldn’t be uploaded. They are still on this browser, and storage has not been switched to cloud.';

export const OFFER_HEADING = 'Decisions on this browser that aren’t in your cloud account';
export const OFFER_BODY =
  'These decisions are saved only in this browser. They may have been created by you or by a previous user of this browser. Upload the ones that are yours.';
export const OFFER_UPLOAD = 'Upload to my account';
export const OFFER_KEEP = 'Keep on this browser';

export const SIGN_OUT_WARNING_CHECKED =
  'Signing out deletes the decisions saved in this browser. These ones aren’t in your cloud account, so this browser has the only copy:';
export const SIGN_OUT_WARNING_UNCHECKED =
  'Signing out deletes the decisions saved in this browser. Your cloud account couldn’t be checked just now, so any of these may be the only copy:';
export const SIGN_OUT_UPLOAD = 'Upload to my account';
export const SIGN_OUT_DELETE = 'Sign out and delete them';
export const SIGN_OUT_CANCEL = 'Cancel';
export const SIGN_OUT_NOW = 'Sign out now';
export const SIGN_OUT_ALL_SAFE = 'They are all in your cloud account now.';
