// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

// Leave decision's panel and button classes: the v0.21.6 notice panels' (UploadNotices.tsx), so the confirm reads as the
// app's other confirms. Moved here from LeaveDecision.tsx at v0.21.8, unchanged, so the dashboard tile's confirm
// (TileLeaveDialog.tsx) uses the same ones.
export const PANEL_AMBER =
  'p-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-md text-xs text-amber-900 dark:text-amber-100 space-y-2';
export const PANEL_RED =
  'p-2 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded text-xs text-red-900 dark:text-red-200';
export const BTN_DANGER =
  'px-3 py-1.5 bg-white dark:bg-gray-800 border border-red-300 dark:border-red-700 text-xs text-red-700 dark:text-red-300 rounded-md hover:bg-red-50 dark:hover:bg-red-900/30 disabled:opacity-50';
export const BTN_PLAIN =
  'px-3 py-1.5 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-xs text-gray-900 dark:text-gray-100 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50';
