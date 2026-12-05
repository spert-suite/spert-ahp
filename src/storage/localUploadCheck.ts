// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { LocalStorageAdapter } from './LocalStorageAdapter';
import type { FirestoreAdapter } from './FirestoreAdapter';
import type { ModelIndexEntry } from '../types/ahp';

export interface LocalNotInCloud {
  /** Local decisions whose ids are not in the person's cloud (all of them, when `checked` is false). */
  models: ModelIndexEntry[];
  /** False when the cloud could not be read from the server (offline): nobody can tell which ones are in the cloud. */
  checked: boolean;
}

/**
 * Which decisions on this browser never reached this person's cloud (v0.21.6, A-01 E): local ids absent from a list of
 * their cloud ids read FROM THE SERVER. Not the "already uploaded" flag, which is per browser, set by Settings' Skip,
 * and was set regardless of failures before v0.21.6.
 *
 * Local decisions are read from localStorage whatever the mode (`ahp/modelIndex`), as `hasLocalProjects` does.
 */
export async function findLocalModelsNotInCloud(cloud: FirestoreAdapter): Promise<LocalNotInCloud> {
  const local = await new LocalStorageAdapter().listModels();
  if (local.length === 0) return { models: [], checked: true };
  try {
    const inCloud = new Set(await cloud.listModelIdsFromServer());
    return { models: local.filter((m) => !inCloud.has(m.modelId)), checked: true };
  } catch {
    return { models: local, checked: false };
  }
}
