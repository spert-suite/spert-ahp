// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useId, useSyncExternalStore } from 'react';
import HeadingRow from '../shell/HeadingRow';
import {
  isLocalStorageWarningSuppressed,
  setLocalStorageWarningSuppressed,
  subscribeNotices,
} from '../../lib/appNotices';
import {
  getExportAttribution,
  isAttributionEditable,
  setExportAttribution,
  subscribeAttribution,
  type ExportAttribution,
} from '../../account/attribution';

/*
 * The Settings page. Since v0.23.0 (ACCT26, ACCOUNT-CONTRACT §11.2) it has no sign-in, sign-out, account or storage
 * section: the account chip's dialog is the one place for those. Export Attribution is the account's while signed in
 * and this browser's while signed out (D15a); the local-storage caution switch is always this browser's.
 */

export default function GlobalSettingsPanel() {
  const attribution = useSyncExternalStore(subscribeAttribution, getExportAttribution);
  // Signed in, the fields wait for the account's value to be read (v0.23.2, design review -06).
  const editable = useSyncExternalStore(subscribeAttribution, isAttributionEditable);
  const fieldId = useId();
  const nameId = `${fieldId}-name`;
  const identifierId = `${fieldId}-identifier`;
  const warnId = `${fieldId}-warn-local-storage`;
  const warnDescId = `${warnId}-desc`;
  const warnSuppressed = useSyncExternalStore(subscribeNotices, isLocalStorageWarningSuppressed);

  const handleAttributionChange = (field: keyof ExportAttribution, value: string) => {
    setExportAttribution({ ...attribution, [field]: value });
  };

  // A fragment: the heading row is a direct child of the frame's `main`, so it stays full width on this capped screen
  // (X4). The body starts 16 px under it (`.sf-below`).
  return (
    <>
      <HeadingRow>Settings</HeadingRow>
      <div className="sf-below space-y-8 max-w-lg">

      <section className="space-y-3">
        <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">Notifications</h3>
        <div className="flex items-start gap-2">
          <input
            id={warnId}
            name="warnLocalStorage"
            type="checkbox"
            checked={!warnSuppressed}
            onChange={(e) => setLocalStorageWarningSuppressed(!e.target.checked)}
            aria-describedby={warnDescId}
            className="mt-0.5 h-4 w-4 rounded border-gray-300 dark:border-gray-600 text-blue-600 focus:ring-blue-500"
          />
          <div>
            <label htmlFor={warnId} className="block text-xs font-medium text-gray-700 dark:text-gray-300 cursor-pointer">
              Warn me on startup when using local storage
            </label>
            <p id={warnDescId} className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Shows a caution banner each time the app opens while your data is stored locally in this browser.
            </p>
          </div>
        </div>
      </section>

      <section className="border-t border-gray-200 dark:border-gray-700 pt-6 space-y-3">
        <h3 className="text-sm font-medium text-gray-900 dark:text-gray-100">Export Attribution</h3>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Your name and identifier are included when you export decisions as JSON.
        </p>
        <div className="space-y-2">
          <div>
            <label htmlFor={nameId} className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
              Name
            </label>
            <input
              id={nameId}
              name="exportAttributionName"
              type="text"
              value={attribution.name}
              disabled={!editable}
              onChange={(e) => handleAttributionChange('name', e.target.value)}
              placeholder="e.g., Jane Smith"
              autoComplete="name"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-md text-sm focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
          <div>
            <label htmlFor={identifierId} className="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">
              Identifier
            </label>
            <input
              id={identifierId}
              name="exportAttributionIdentifier"
              type="text"
              value={attribution.identifier}
              disabled={!editable}
              onChange={(e) => handleAttributionChange('identifier', e.target.value)}
              placeholder="e.g., student ID, email, or team name"
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-100 rounded-md text-sm focus:ring-blue-500 focus:border-blue-500"
            />
          </div>
        </div>
      </section>
    </div>
    </>
  );
}
