// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { LocalStorageAdapter } from './LocalStorageAdapter';
import type { FirestoreAdapter } from './FirestoreAdapter';
import type { AHPExportBundle, ModelDoc, StructureDoc, ResponseDoc, CollaboratorDoc } from '../types/ahp';
import { addConfirmedCloudId } from './confirmedCloudIds';

export interface UploadFailure {
  modelId: string;
  /** The decision's title as stored on this browser (or its id, if the title cannot be read). */
  title: string;
  /**
   * - `other-account`: the cloud refused the create as not permitted. After v0.21.6 every create names only the
   *   uploader, so in practice the id already belongs to a decision in another account (ruling P2-MIN: shown, kept
   *   on this browser, never retried under a new id).
   * - `unreadable`: the decision could not be read on this browser.
   * - `failed`: any other error (offline, a refused write for another reason).
   */
  reason: UploadFailureReason;
  error: string;
}

export type UploadFailureReason = 'other-account' | 'unreadable' | 'failed';

export interface MigrationResult {
  uploaded: number;
  skipped: number;
  errors: UploadFailure[];
}

export type UploadOutcome =
  | { status: 'uploaded'; modelId: string }
  | { status: 'skipped'; modelId: string }
  | ({ status: 'failed' } & UploadFailure);

export const HAS_UPLOADED_KEY = 'ahp/hasUploadedToCloud';

function isPermissionDenied(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 'permission-denied';
}

/**
 * Build the bundle for one local decision, naming only the uploader (v0.21.6, A-01 E, rulings P1 / P1b).
 *
 * A local decision holds one collaborator: whoever created or imported it on this browser, under the browser's session
 * id at that time. That entry is the decision's owner. If the session id was regenerated since, the owner entry carries
 * an OLD id, and it is still the same person, so the owner entry is re-keyed to the uploader WHATEVER its id, exactly as
 * JSON import re-keys the original owner (`buildBundleFromEnvelope`):
 *   - members (built by createModelFromBundle) and collaborators[] name only the uploader, as 'owner', keeping the owner
 *     entry's isVoting (no owner entry: the uploader is added as a voting owner);
 *   - the owner's response is re-keyed to the uploader; every OTHER id's response is kept under its own id (decision 5:
 *     an owner's removal keeps them today), and the synthesis reads none of them, since it reads collaborators only;
 *   - createdBy and _changeLog actors equal to the owner entry's id, or to the current session id, become the uploader.
 * _originRef is never rewritten: it is the workspace UUID, not a person.
 */
async function buildUploadBundle(
  local: LocalStorageAdapter,
  modelId: string,
  data: { meta: ModelDoc; structure: StructureDoc },
  localUserId: string,
  firebaseUid: string,
): Promise<AHPExportBundle> {
  const collabs = await local.getCollaborators(modelId);
  const ownerEntry =
    collabs.find((c) => c.role === 'owner' && c.userId === localUserId) ?? collabs.find((c) => c.role === 'owner');
  const isSelf = (id: string): boolean => id === localUserId || (ownerEntry !== undefined && id === ownerEntry.userId);
  const toUploader = (id: string): string => (isSelf(id) ? firebaseUid : id);

  const collaborators: CollaboratorDoc[] = [
    { userId: firebaseUid, role: 'owner', isVoting: ownerEntry ? ownerEntry.isVoting : true },
  ];

  // The owner's own response first, so it wins the uploader's key; then every other stored response under its own id.
  const ordered = ownerEntry ? [ownerEntry, ...collabs.filter((c) => c !== ownerEntry)] : collabs;
  const responses: Record<string, ResponseDoc> = {};
  for (const c of ordered) {
    const newKey = toUploader(c.userId);
    if (responses[newKey]) continue;
    const r = await local.getResponse(modelId, c.userId);
    if (!r) continue;
    responses[newKey] = { ...r, userId: newKey };
  }

  const changeLog = (data.meta._changeLog ?? []).map((e) => ({
    ...e,
    actor: e.actor !== undefined && isSelf(e.actor) ? firebaseUid : e.actor,
  }));
  changeLog.push({ action: 'uploaded', timestamp: Date.now(), actor: firebaseUid });

  return {
    meta: { ...data.meta, createdBy: toUploader(data.meta.createdBy), _changeLog: changeLog },
    structure: data.structure,
    collaborators,
    responses,
    synthesis: null,
  };
}

/**
 * Upload one local decision to the signed-in person's cloud, under its own id. Never throws.
 *
 * Collision check: a decision the person can already read under this id (their own, or one shared with them) is
 * skipped. A `get` of an id they cannot read is refused by the rules whether or not it exists, so a refusal there is
 * treated as "absent" and the create decides: refused as not permitted → `other-account`.
 */
export async function uploadOneModel(
  local: LocalStorageAdapter,
  cloud: FirestoreAdapter,
  localUserId: string,
  firebaseUid: string,
  modelId: string,
  titleHint?: string,
): Promise<UploadOutcome> {
  let title = titleHint ?? modelId;
  try {
    let exists = false;
    try {
      exists = (await cloud.getModel(modelId)) !== null;
    } catch {
      exists = false;
    }
    if (exists) return { status: 'skipped', modelId };

    const data = await local.getModel(modelId);
    if (!data) {
      return { status: 'failed', modelId, title, reason: 'unreadable', error: 'not found on this browser' };
    }
    title = data.meta.title || title;

    const bundle = await buildUploadBundle(local, modelId, data, localUserId, firebaseUid);
    await cloud.createModelFromBundle(modelId, bundle);
    addConfirmedCloudId(modelId);
    return { status: 'uploaded', modelId };
  } catch (err) {
    return {
      status: 'failed',
      modelId,
      title,
      reason: isPermissionDenied(err) ? 'other-account' : 'failed',
      error: (err as Error)?.message ?? String(err),
    };
  }
}

/**
 * Upload every local decision (Settings' prompt). Each failure is returned with its title and reason, and the
 * "already uploaded" flag is set ONLY when none failed (v0.21.6, A-01 E part 3): until v0.21.6 it was set regardless,
 * the prompt never returned, and the next cloud sign-out deleted the decision that had failed.
 */
export async function uploadLocalToCloud(
  local: LocalStorageAdapter,
  cloud: FirestoreAdapter,
  localUserId: string,
  firebaseUid: string,
): Promise<MigrationResult> {
  const result: MigrationResult = { uploaded: 0, skipped: 0, errors: [] };
  const models = await local.listModels();

  for (const entry of models) {
    const outcome = await uploadOneModel(local, cloud, localUserId, firebaseUid, entry.modelId, entry.title);
    if (outcome.status === 'uploaded') result.uploaded++;
    else if (outcome.status === 'skipped') result.skipped++;
    else result.errors.push({ modelId: outcome.modelId, title: outcome.title, reason: outcome.reason, error: outcome.error });
  }

  if (result.errors.length === 0) setHasUploadedFlag();

  return result;
}

export function hasUploadedToCloud(): boolean {
  return localStorage.getItem(HAS_UPLOADED_KEY) === 'true';
}

export function setHasUploadedFlag(): void {
  localStorage.setItem(HAS_UPLOADED_KEY, 'true');
}

export function clearHasUploadedFlag(): void {
  localStorage.removeItem(HAS_UPLOADED_KEY);
}
