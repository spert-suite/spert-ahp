// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import {
  doc,
  getDoc,
  getDocFromCache,
  setDoc,
  updateDoc,
  deleteDoc,
  deleteField,
  collection,
  query,
  where,
  getDocs,
  getDocsFromServer,
  onSnapshot,
  runTransaction,
  writeBatch,
  type DocumentSnapshot,
} from 'firebase/firestore';
import { getDb } from '../lib/firebase';
import { callRevokeInvite, callResendInvite, callUpdateInvite } from '../lib/callables';
import { createResponseDoc } from '../core/models/AHPModel';
import { orderOf, withAnswers, withOrderBefore } from '../core/answerOrder';
import { guardModelDoc, roleOf } from './cloudReadGuard';
import { reportGuardedLoad } from '../lib/cloudLoadNotices';
import { hasEditOnItsWay, registerListener, rememberDecision, trackWrite, type WriteIntent, type WriteMeta } from '../account/pendingWrites';
import { guardWrite } from '../account/session';
import { LeaveRefusal } from '../lib/leaveDecision';
import {
  serializeSynthesisForFirestore,
  tryDeserializeSynthesis,
  type FirestoreSynthesis,
} from './firestoreSynthesisCodec';
import type {
  StorageAdapter,
  ModelDoc,
  StructureDoc,
  CollaboratorDoc,
  CollaboratorRole,
  ResponseDoc,
  ModelIndexEntry,
  ComparisonMap,
  ItemOrder,
  SynthesisBundle,
  AHPExportBundle,
  PendingInvite,
  InvitationStatus,
} from '../types/ahp';

const CURRENT_SCHEMA_VERSION = 1;
const NAMESPACE = 'spertahp';

/**
 * Monolithic Firestore document shape at spertahp_projects/{modelId}.
 *
 * All model data — meta, structure, collaborators, responses, synthesis —
 * lives in a single document. AHP data is dense-but-small (under 200KB
 * even at extreme scale), well within Firestore's 1MB limit. This avoids
 * subcollections, 2-phase batch commits, and get()-based security rules.
 */
interface FirestoreModelDoc {
  // Security rule fields
  owner: string;
  members: Record<string, CollaboratorRole>;

  // ModelDoc fields (inlined)
  title: string;
  goal: string;
  createdBy: string;
  createdAt: number;
  /**
   * ISO 8601 since v0.18.34 (Brief 19). ⚠️ `createdAt` above stays `number`
   * DELIBERATELY: it is read, it is out of scope, and the type mismatch is
   * what makes `tsc` catch the shared-`now` slip at the three sites where
   * one `const now = Date.now()` feeds both fields.
   */
  updatedAt: string;
  status: ModelDoc['status'];
  completionTier: ModelDoc['completionTier'];
  synthesisStatus: ModelDoc['synthesisStatus'];
  disagreementConfig: ModelDoc['disagreementConfig'];
  publishedSynthesisId: string | null;

  // StructureDoc fields (inlined)
  criteria: StructureDoc['criteria'];
  alternatives: StructureDoc['alternatives'];
  structureVersion: number;

  // Embedded collaborators array with isVoting
  collaborators: CollaboratorDoc[];

  // Embedded responses map keyed by uid
  responses: Record<string, ResponseDoc>;

  // Latest published synthesis (only the current bundle, not history).
  // Stored shape matches FirestoreSynthesis: nested-array fields encoded as
  // JSON strings by the codec; see firestoreSynthesisCodec.ts.
  synthesis: FirestoreSynthesis | null;

  // Visibility controls
  resultsVisibility?: ModelDoc['resultsVisibility'];

  // Display order in the saved-decisions list (0-indexed). Optional for v0.9.x
  // legacy docs that predate the field; absent rows sort to the bottom.
  order?: number;

  // Fingerprinting
  _originRef: string;
  _changeLog: ModelDoc['_changeLog'];

  // Schema
  schemaVersion: number;
}

/**
 * ⚠️ COMPILE-TIME GUARD — `keyof ModelDoc` must stay a subset of `keyof FirestoreModelDoc`.
 *
  * `updateModel` below spreads `Object.entries(partialMeta)` straight into a Firestore
 * update, so EVERY key of `ModelDoc` reaches Firestore as a top-level field. Since
 * spert-landing-page 2.5.17, `spertahp_projects` enforces `hasOnly()` on create AND
 * update against a 23-field allowlist — `spertAhpProjectFields()` in
 * `spert-landing-page/firestore.rules` — derived from `FirestoreModelDoc` above.
 *
 * Remove this assertion and the two drift apart silently: add a field to `ModelDoc`
 * alone and it compiles, ships, and every save carrying that field fails with
 * PERMISSION_DENIED — for every user, immediately.
 *
 * The guard names the offending key in the compiler error. That is the point of its
 * shape, so do not "simplify" it to `keyof ModelDoc extends keyof FirestoreModelDoc`,
 * which is correct about the invariant and reports only `Type 'true' is not assignable
 * to type 'never'` — naming nothing. `void _relationHolds` is also load-bearing:
 * without it `noUnusedLocals` fires TS6133.
 *
 * WHAT THIS DOES NOT COVER
 * ------------------------
 *   1. `ModelDoc` gains a key `FirestoreModelDoc` lacks ....... ✅ this guard
 *   2. A caller passes an excess key to `updateModel` ......... ⚠️ partially —
 *                                                    fresh object literals only
 *   3. `FirestoreModelDoc` gains a key the landing
 *      allowlist lacks ....................................... ❌ open (cross-repo)
 *
 * Row 2 is NOT fully covered by the `Partial<ModelDoc>` parameter. TypeScript's
 * excess-property check fires only on fresh object literals: `updateModel(id, { title,
 * bogus })` is TS2353, but `const v = { title, bogus }; updateModel(id, v)` and
 * `updateModel(id, { ...wider })` both compile clean and carry `bogus` through the
 * spread — same blast radius as row 1. Not reachable today; every caller is typed
 * `Partial<ModelDoc>` at its own boundary. It goes live the moment one loosens, e.g. a
 * prop typed `Record<string, unknown>`. Closing it requires a RUNTIME key set filtering
 * `Object.entries`, i.e. the shape of spert-forecaster's `_PROJECT_WRITE_KEYS_GUARD`.
 * That form is not a worse answer to row 1 — it is the only possible answer to a
 * runtime row, because types erase. Different problem, deliberately out of scope here.
 *
 * Row 3 is the cross-repository coupling: the allowlist lives in another repository on
 * its own release cycle and nothing here can close it. Same gap for all seven Firebase
 * apps; tracked separately.
 */
type _MissingFromFirestoreModelDoc = Exclude<keyof ModelDoc, keyof FirestoreModelDoc>;
const _relationHolds: [_MissingFromFirestoreModelDoc] extends [never]
  ? true
  : ['ModelDoc key absent from FirestoreModelDoc:', _MissingFromFirestoreModelDoc] = true;
void _relationHolds;

/** A person's comparisons in one layer, by the positions of `seen` (without it, of the stored list). */
interface AnswerStep {
  userId: string;
  layer: string;
  comparisons: ComparisonMap;
  seen?: ItemOrder;
}

/** One change of the list, or one save of comparisons. */
type DecisionStep = { list: StructureDoc } | { answers: AnswerStep; refused?: Error };

/** The changes of one decision that go out in one write (inOneWrite). */
interface DecisionBatch {
  /** The Firestore instance it reads from. */
  db: unknown;
  steps: DecisionStep[];
  /** Its read has not answered yet, so another change can still join it. */
  reading: boolean;
  written: Promise<void>;
}

function requireDb() {
  const db = getDb();
  if (!db) throw new Error('FirestoreAdapter: Firestore is not initialized (missing VITE_FIREBASE_* env vars)');
  return db;
}

function docRef(modelId: string) {
  return doc(requireDb(), `${NAMESPACE}_projects`, modelId);
}

/**
 * Every read of a model document goes through the shape guard before use
 * (cloudReadGuard.ts). `notify` raises the on-screen notice — set only where a
 * model is being opened (getModel, subscribeModel), not on the dashboard list
 * or the helper reads, so one bad document produces one notice.
 */
function guarded(modelId: string, data: unknown, notify: boolean): FirestoreModelDoc {
  const { doc, setAside } = guardModelDoc(data);
  reportGuardedLoad(modelId, setAside, notify);
  return doc as unknown as FirestoreModelDoc;
}

function unwrapMeta(d: FirestoreModelDoc): ModelDoc {
  return {
    title: d.title,
    goal: d.goal,
    createdBy: d.createdBy,
    createdAt: d.createdAt,
    status: d.status,
    completionTier: d.completionTier,
    synthesisStatus: d.synthesisStatus,
    disagreementConfig: d.disagreementConfig,
    publishedSynthesisId: d.publishedSynthesisId,
    _originRef: d._originRef,
    _changeLog: d._changeLog ?? [],
    resultsVisibility: d.resultsVisibility ?? {
      showAggregatedToVoters: false,
      showOwnRankingsToVoters: true,
    },
  };
}

function unwrapStructure(d: FirestoreModelDoc): StructureDoc {
  return {
    criteria: d.criteria ?? [],
    alternatives: d.alternatives ?? [],
    structureVersion: d.structureVersion ?? 0,
  };
}

/**
 * Bundle type for single-shot creation (used by migration and import).
 * Alias to AHPExportBundle so migration.ts's existing import keeps working.
 */
export type ModelBundle = AHPExportBundle;

/**
 * What `steps`, applied to the stored decision in the order they were made, write: whole responses for those who saved
 * comparisons, only `orderBefore` for those a list change gave it (no one's answers or save time), and the last list.
 * Null when there is nothing to write. A save of someone who has no response is refused alone.
 */
function writeOf(d: FirestoreModelDoc, steps: readonly DecisionStep[]): Record<string, unknown> | null {
  let list = unwrapStructure(d);
  let responses = d.responses ?? {};
  const saved = new Set<string>();
  const ordered = new Set<string>();
  let update: Record<string, unknown> | null = null;
  for (const step of steps) {
    if ('list' in step) {
      const { criteria, alternatives, structureVersion } = step.list;
      const next = withOrderBefore(responses, list);
      next.given.forEach((userId) => ordered.add(userId));
      responses = next.responses;
      list = step.list;
      update = { criteria, alternatives, structureVersion, schemaVersion: CURRENT_SCHEMA_VERSION }; // K2
      continue;
    }
    const { userId, layer, comparisons, seen } = step.answers;
    const response = responses[userId];
    if (!response) {
      step.refused = new Error(`Response for ${userId} not found`);
      continue;
    }
    const next = withAnswers(response, list, seen ?? orderOf(list), layer, comparisons);
    responses = { ...responses, [userId]: { ...next, lastModifiedAt: Date.now() } };
    saved.add(userId);
  }
  for (const userId of saved) update = { ...update, [`responses.${userId}`]: responses[userId] };
  for (const userId of ordered) {
    if (!saved.has(userId)) update = { ...update, [`responses.${userId}.orderBefore`]: responses[userId]!.orderBefore };
  }
  return update;
}

class FirestoreAdapterCore implements StorageAdapter {
  constructor(protected uid: string) {}

  // ─── Model CRUD ──────────────────────────────────────────────

  async createModel(modelId: string, metaDoc: ModelDoc, structureDoc: StructureDoc): Promise<void> {
    // ⚠️ ANNOTATED `: number` DELIBERATELY. This `now` feeds `createdAt` as
    // well as (formerly) `updatedAt`, and Brief 19 converted the FIELD, not
    // this variable. Measured 2026-08-24: without the annotation, flipping
    // this line to a string compiles CLEAN at two of the three sites that
    // do it, because `metaDoc.createdAt ?? now` narrows to `number` when
    // `ModelDoc.createdAt` is non-optional — the `??` swallows the type.
    // The annotation makes the slip an error at the declaration instead.
    const now: number = Date.now();
    const nextOrder = await this.computeNextOrder();
    const payload: FirestoreModelDoc = {
      owner: this.uid,
      members: { [this.uid]: 'owner' },
      title: metaDoc.title,
      goal: metaDoc.goal,
      createdBy: this.uid,
      createdAt: metaDoc.createdAt ?? now,
      updatedAt: new Date().toISOString(),
      status: metaDoc.status,
      completionTier: metaDoc.completionTier,
      synthesisStatus: metaDoc.synthesisStatus,
      disagreementConfig: metaDoc.disagreementConfig,
      publishedSynthesisId: metaDoc.publishedSynthesisId,
      criteria: structureDoc.criteria,
      alternatives: structureDoc.alternatives,
      structureVersion: structureDoc.structureVersion,
      collaborators: [],
      responses: {},
      synthesis: null,
      order: nextOrder,
      _originRef: metaDoc._originRef,
      _changeLog: metaDoc._changeLog ?? [],
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };
    await setDoc(docRef(modelId), payload);
  }

  private async computeNextOrder(): Promise<number> {
    // ⚠️ Same security-load-bearing membership filter as `listModels()` — see the
    // note there. The Firestore `list` rule only permits a query whose filter
    // proves membership, and the guard that pins rule and query together lives in
    // the spert-landing-page repo, where it cannot see edits made here.
    const q = query(
      collection(requireDb(), `${NAMESPACE}_projects`),
      where(`members.${this.uid}`, 'in', ['owner', 'editor', 'viewer']),
    );
    const snap = await getDocs(q);
    let maxOrder = -1;
    snap.forEach((s) => {
      const d = s.data() as FirestoreModelDoc;
      if (typeof d.order === 'number' && d.order > maxOrder) maxOrder = d.order;
    });
    return maxOrder + 1;
  }

  /**
   * Single-shot creation from a bundle. Used by migration (local→cloud) and
   * by import (JSON file → storage). Inlines embedded collaborators,
   * responses, and — if present — synthesis into the monolithic document.
   */
  async createModelFromBundle(modelId: string, bundle: AHPExportBundle): Promise<void> {
    // ⚠️ ANNOTATED `: number` DELIBERATELY. This `now` feeds `createdAt` as
    // well as (formerly) `updatedAt`, and Brief 19 converted the FIELD, not
    // this variable. Measured 2026-08-24: without the annotation, flipping
    // this line to a string compiles CLEAN at two of the three sites that
    // do it, because `metaDoc.createdAt ?? now` narrows to `number` when
    // `ModelDoc.createdAt` is non-optional — the `??` swallows the type.
    // The annotation makes the slip an error at the declaration instead.
    const now: number = Date.now();
    const nextOrder = await this.computeNextOrder();
    // A create names ONLY its creator in `members` (v0.21.6, A-01): the landing rules will require
    // members.size() == 1 on every AHP create. Until v0.21.6 this map was built from bundle.collaborators, so a
    // local-to-cloud upload of a decision holding any other id wrote that id as a member too. Callers pass
    // creator-only collaborators (import since v0.7.0, upload since v0.21.6); this line holds even if one does not.
    const members: Record<string, CollaboratorRole> = { [this.uid]: 'owner' };

    const synthesisField: FirestoreModelDoc['synthesis'] =
      bundle.synthesis && bundle.meta.publishedSynthesisId
        ? (serializeSynthesisForFirestore(
            bundle.meta.publishedSynthesisId,
            bundle.synthesis,
          ) as unknown as FirestoreSynthesis)
        : null;

    const payload: FirestoreModelDoc = {
      owner: this.uid,
      members,
      title: bundle.meta.title,
      goal: bundle.meta.goal,
      createdBy: bundle.meta.createdBy,
      createdAt: bundle.meta.createdAt ?? now,
      updatedAt: new Date().toISOString(),
      status: bundle.meta.status,
      completionTier: bundle.meta.completionTier,
      synthesisStatus: bundle.meta.synthesisStatus,
      disagreementConfig: bundle.meta.disagreementConfig,
      publishedSynthesisId: bundle.meta.publishedSynthesisId,
      criteria: bundle.structure.criteria,
      alternatives: bundle.structure.alternatives,
      structureVersion: bundle.structure.structureVersion,
      collaborators: bundle.collaborators,
      responses: bundle.responses,
      synthesis: synthesisField,
      order: nextOrder,
      _originRef: bundle.meta._originRef,
      _changeLog: bundle.meta._changeLog ?? [],
      schemaVersion: CURRENT_SCHEMA_VERSION,
    };
    await setDoc(docRef(modelId), payload);
  }

  async replaceModelFromBundle(existingModelId: string, bundle: AHPExportBundle): Promise<void> {
    // ⚠️ ANNOTATED `: number` DELIBERATELY. This `now` feeds `createdAt` as
    // well as (formerly) `updatedAt`, and Brief 19 converted the FIELD, not
    // this variable. Measured 2026-08-24: without the annotation, flipping
    // this line to a string compiles CLEAN at two of the three sites that
    // do it, because `metaDoc.createdAt ?? now` narrows to `number` when
    // `ModelDoc.createdAt` is non-optional — the `??` swallows the type.
    // The annotation makes the slip an error at the declaration instead.
    const now: number = Date.now();
    // runTransaction matches the v0.15.0 audit-finding-#2 pattern used in
    // addCollaborator/updateCollaborator/removeCollaborator. Prevents a
    // lost-write race where a collaborator's saveComparisons between getDoc
    // and setDoc would be overwritten by the replace.
    await runTransaction(requireDb(), async (tx) => {
      const ref = docRef(existingModelId);
      const snap = await tx.get(ref);

      // C3 defense-in-depth: enforce owner-only at the transaction layer.
      // Without this, an editor/viewer calling replaceModelFromBundle directly
      // (DevTools, hostile script, future refactor that bypasses the UI's
      // replaceGated check) could overwrite a doc they don't own.
      if (!snap.exists()) {
        throw new Error('Cannot replace: project not found. It may have been deleted.');
      }
      const d = snap.data() as FirestoreModelDoc;
      if (d.owner !== this.uid) {
        console.warn('[FirestoreAdapter] non-owner attempted replaceModelFromBundle — UI gating bypass?');
        throw new Error('Only the project owner can replace this decision.');
      }

      const existingOrder = typeof d.order === 'number' ? d.order : undefined;
      const existingMembers = d.members ?? { [this.uid]: 'owner' };
      const existingCollaborators = d.collaborators ?? [{ userId: this.uid, role: 'owner', isVoting: true }];
      const existingCreatedAt = typeof d.createdAt === 'number' ? d.createdAt : (bundle.meta.createdAt ?? now);
      const existingCreatedBy =
        typeof d.createdBy === 'string' && d.createdBy ? d.createdBy : bundle.meta.createdBy;
      const existingOriginRef =
        typeof d._originRef === 'string' && d._originRef ? d._originRef : bundle.meta._originRef;

      // Slot-only response preservation (AD-8): fresh empty slots for
      // non-importer members. Stale positional data from the old structure
      // is not preserved — it would corrupt synthesis against new
      // criteria/alternatives. Overrides on createResponseDoc:
      //   - lastModifiedAt → `now` (transaction-local; deterministic across slots)
      //   - structureVersionAtSubmission → bundle.structure.structureVersion
      //     (so fresh slots are not treated as perpetually stale)
      const mergedResponses: Record<string, ResponseDoc> = { ...bundle.responses };
      for (const collab of existingCollaborators) {
        if (collab.userId === this.uid) continue;
        if (!mergedResponses[collab.userId]) {
          mergedResponses[collab.userId] = {
            ...createResponseDoc(collab.userId),
            lastModifiedAt: now,
            structureVersionAtSubmission: bundle.structure.structureVersion,
          };
        }
      }

      const synthesisField: FirestoreModelDoc['synthesis'] =
        bundle.synthesis && bundle.meta.publishedSynthesisId
          ? (serializeSynthesisForFirestore(
              bundle.meta.publishedSynthesisId,
              bundle.synthesis,
            ) as unknown as FirestoreSynthesis)
          : null;

      const payload: FirestoreModelDoc = {
        owner: this.uid,
        // bundle.collaborators is intentionally discarded — sharing config is
        // taken from the existing cloud document to prevent unauthorized member
        // additions from an import file.
        members: existingMembers,
        collaborators: existingCollaborators,
        title: bundle.meta.title,
        goal: bundle.meta.goal,
        createdBy: existingCreatedBy,
        createdAt: existingCreatedAt,
        updatedAt: new Date().toISOString(),
        status: bundle.meta.status,
        completionTier: bundle.meta.completionTier,
        synthesisStatus: bundle.meta.synthesisStatus,
        disagreementConfig: bundle.meta.disagreementConfig,
        publishedSynthesisId: bundle.meta.publishedSynthesisId,
        criteria: bundle.structure.criteria,
        alternatives: bundle.structure.alternatives,
        structureVersion: bundle.structure.structureVersion,
        responses: mergedResponses,
        synthesis: synthesisField,
        ...(typeof existingOrder === 'number' ? { order: existingOrder } : {}),
        _originRef: existingOriginRef,
        _changeLog: bundle.meta._changeLog,
        schemaVersion: CURRENT_SCHEMA_VERSION,
      };
      tx.set(ref, payload);
    });
  }

  async getModel(modelId: string): Promise<{ meta: ModelDoc; structure: StructureDoc } | null> {
    const snap = await getDoc(docRef(modelId));
    if (!snap.exists()) return null;
    const d = guarded(modelId, snap.data(), true);
    return { meta: unwrapMeta(d), structure: unwrapStructure(d) };
  }

  async updateModel(modelId: string, partialMeta: Partial<ModelDoc>): Promise<void> {
    // Build update payload — only include defined fields (Firestore rejects undefined)
    const update: Record<string, unknown> = {
      updatedAt: new Date().toISOString(),
      schemaVersion: CURRENT_SCHEMA_VERSION, // K2: every update carries current schema version
    };
    for (const [k, v] of Object.entries(partialMeta)) {
      if (v !== undefined) update[k] = v;
    }
    await updateDoc(docRef(modelId), update);
  }

  async deleteModel(modelId: string): Promise<void> {
    await deleteDoc(docRef(modelId));
  }

  async listModels(): Promise<ModelIndexEntry[]> {
    // ⚠️ This filter's SHAPE is a security boundary, not a convenience.
    // firestore.rules constrains `list` on this collection to
    // members[request.auth.uid] in ['owner', 'editor', 'viewer'], and Firestore
    // permits a list query ONLY when its filter PROVES that constraint. Drop or
    // change this filter and you do not get more rows — you get
    // PERMISSION_DENIED, and no project loads at all.
    // Until 2026-08-19 the rule was `allow list: if isAuth()`, which let any
    // signed-in SPERT user read every project in this collection.
    // ⚠️ The rule and this query are pinned together by
    // rules-tests/project-collections-list.test.ts in the spert-landing-page
    // repo (`npm run test:rules`). That test encodes this query AS WRITTEN and
    // lives in a DIFFERENT repository, so it will NOT fail when you edit this
    // line. Change one, change the other.
    const q = query(
      collection(requireDb(), `${NAMESPACE}_projects`),
      where(`members.${this.uid}`, 'in', ['owner', 'editor', 'viewer']),
    );
    const snap = await getDocs(q);
    const entries: ModelIndexEntry[] = [];
    snap.forEach((s) => {
      const d = guarded(s.id, s.data(), false);
      // Defensive default to 'viewer' — most-restrictive — should never fire
      // because the query filter requires members[this.uid] in (owner/editor/viewer).
      const role = roleOf(d.members, this.uid);
      entries.push({
        modelId: s.id,
        title: d.title,
        status: d.status,
        createdAt: d.createdAt,
        order: typeof d.order === 'number' ? d.order : undefined,
        role,
        // v0.21.8: the tile's Delete or Leave is decided by this field, not by the role. The read guard does not check
        // it, so only a string is kept.
        owner: typeof d.owner === 'string' ? d.owner : undefined,
      });
    });
    // Sort: rows with `order` first (ascending), then rows without by createdAt asc
    entries.sort((a, b) => {
      const ao = a.order ?? Number.MAX_SAFE_INTEGER;
      const bo = b.order ?? Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
      return a.createdAt - b.createdAt;
    });
    return entries;
  }

  /**
   * The first account load (ACCT26, ACCOUNT-CONTRACT §9.4, I11): the list read FROM THE SERVER. It rejects when the
   * server cannot be reached; `getDocs` would instead answer from the memory cache, which is empty at a cold load, and
   * the page would show an empty list as the account's. Each entry also carries `originRef`, for the upload's
   * "May already be in your account" (§7.1).
   *
   * ⚠️ Same security-load-bearing membership filter as `listModels()`; see the note there.
   */
  async listModelsFromServer(): Promise<ModelIndexEntry[]> {
    const q = query(
      collection(requireDb(), `${NAMESPACE}_projects`),
      where(`members.${this.uid}`, 'in', ['owner', 'editor', 'viewer']),
    );
    const snap = await getDocsFromServer(q);
    const entries: ModelIndexEntry[] = [];
    snap.forEach((s) => {
      const d = guarded(s.id, s.data(), false);
      entries.push({
        modelId: s.id,
        title: d.title,
        status: d.status,
        createdAt: d.createdAt,
        order: typeof d.order === 'number' ? d.order : undefined,
        role: roleOf(d.members, this.uid),
        owner: typeof d.owner === 'string' ? d.owner : undefined,
        originRef: typeof d._originRef === 'string' ? d._originRef : undefined,
      });
    });
    entries.sort((a, b) => {
      const ao = a.order ?? Number.MAX_SAFE_INTEGER;
      const bo = b.order ?? Number.MAX_SAFE_INTEGER;
      if (ao !== bo) return ao - bo;
      return a.createdAt - b.createdAt;
    });
    return entries;
  }

  async reorderModels(orderedIds: string[]): Promise<void> {
    // Defensive: only update documents the caller is actually a member of.
    // Prevents a caller-supplied list from writing `order` on foreign
    // projects. The deployed rules would reject those writes anyway, but
    // the client-side guard surfaces the error as a filtered no-op rather
    // than a partial-batch failure (v0.15.0 audit finding #6).
    // ⚠️ Same security-load-bearing membership filter as `listModels()` — see the
    // note there. The Firestore `list` rule only permits a query whose filter
    // proves membership, and the guard that pins rule and query together lives in
    // the spert-landing-page repo, where it cannot see edits made here.
    const q = query(
      collection(requireDb(), `${NAMESPACE}_projects`),
      where(`members.${this.uid}`, 'in', ['owner', 'editor', 'viewer']),
    );
    const snap = await getDocs(q);
    const ownedIds = new Set(snap.docs.map((d) => d.id));
    const batch = writeBatch(requireDb());
    orderedIds
      .filter((id) => ownedIds.has(id))
      .forEach((id, idx) => {
        batch.update(docRef(id), { order: idx, updatedAt: new Date().toISOString() });
      });
    await batch.commit();
  }

  // ─── Structure ───────────────────────────────────────────────

  async getStructure(modelId: string): Promise<StructureDoc | null> {
    const snap = await getDoc(docRef(modelId));
    if (!snap.exists()) return null;
    return unwrapStructure(guarded(modelId, snap.data(), false));
  }

  async updateStructure(modelId: string, structureDoc: StructureDoc): Promise<void> {
    await this.inOneWrite(modelId, { list: structureDoc });
  }

  // ─── Collaborators ──────────────────────────────────────────

  async addCollaborator(modelId: string, collaboratorDoc: CollaboratorDoc): Promise<void> {
    // Caller-is-owner runTransaction (v0.15.0 audit finding #2). Mirrors
    // the defense-in-depth pattern from removeCollaborator. Atomically
    // updates the embedded collaborators array, the members map, and (if
    // missing) the response slot — preventing the read-modify-write race
    // where two concurrent owner-side adds could each clobber the other's
    // collaborators[] write.
    //
    // Response slot is created without overwriting an existing slot so that
    // re-adding a previously-removed collaborator preserves their prior
    // judgments.
    await runTransaction(requireDb(), async (tx) => {
      const ref = docRef(modelId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Project not found.');
      const d = snap.data() as FirestoreModelDoc;
      if (d.owner !== this.uid) {
        console.warn('[FirestoreAdapter] non-owner attempted addCollaborator — UI gating bypass?');
        throw new Error('Only the project owner can add members.');
      }
      const existing = d.collaborators ?? [];
      const filtered = existing.filter((c) => c.userId !== collaboratorDoc.userId);
      filtered.push(collaboratorDoc);

      const update: Record<string, unknown> = {
        collaborators: filtered,
        [`members.${collaboratorDoc.userId}`]: collaboratorDoc.role,
        updatedAt: new Date().toISOString(),
      };
      if (!d.responses?.[collaboratorDoc.userId]) {
        update[`responses.${collaboratorDoc.userId}`] = {
          userId: collaboratorDoc.userId,
          status: 'in_progress',
          criteriaMatrix: {},
          alternativeMatrices: {},
          cr: {},
          lastModifiedAt: Date.now(),
          structureVersionAtSubmission: 0,
        };
      }
      tx.update(ref, update);
    });
  }

  async getCollaborators(modelId: string): Promise<CollaboratorDoc[]> {
    const snap = await getDoc(docRef(modelId));
    if (!snap.exists()) return [];
    const d = guarded(modelId, snap.data(), false);
    return d.collaborators ?? [];
  }

  async updateCollaborator(modelId: string, userId: string, partial: Partial<CollaboratorDoc>): Promise<void> {
    // Caller-is-owner runTransaction (v0.15.0 audit finding #2). Mirrors
    // the defense-in-depth pattern from removeCollaborator.
    //
    //   Guard 1: caller-must-be-owner — defense-in-depth inside the tx
    //            (UI is owner-gated; this catches a gating bypass).
    //   Guard 2: target-must-not-be-owner — the owner role is a fixed
    //            point that should not be mutated by this method.
    await runTransaction(requireDb(), async (tx) => {
      const ref = docRef(modelId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Project not found.');
      const d = snap.data() as FirestoreModelDoc;
      if (d.owner !== this.uid) {
        console.warn('[FirestoreAdapter] non-owner attempted updateCollaborator — UI gating bypass?');
        throw new Error('Only the project owner can update members.');
      }
      if (d.owner === userId) throw new Error('Cannot change the role of the project owner.');
      const collabs = (d.collaborators ?? []).map((c) =>
        c.userId === userId ? { ...c, ...partial } : c,
      );
      const update: Record<string, unknown> = {
        collaborators: collabs,
        updatedAt: new Date().toISOString(),
      };
      if (partial.role) {
        update[`members.${userId}`] = partial.role;
      }
      tx.update(ref, update);
    });
  }

  async removeCollaborator(modelId: string, userId: string): Promise<void> {
    // Three-guard runTransaction (Lesson 50). Guards throw plain Error;
    // SharingSection.handleRemove surfaces err.message directly. Updates
    // both the embedded collaborators array and the members map atomically;
    // leaves the response slot intact so a re-added collaborator's prior
    // judgments are preserved.
    //
    //   Guard 1: self-removal — pre-transaction fast fail.
    //   Guard 2: caller-must-be-owner — defense-in-depth inside the tx
    //            (UI is owner-gated; this catches a gating bypass).
    //   Guard 3: target-must-not-be-owner — Shape A check against `owner`.
    if (userId === this.uid) {
      throw new Error('Cannot remove yourself from a project.');
    }
    await runTransaction(requireDb(), async (tx) => {
      const ref = docRef(modelId);
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Project not found.');
      const d = snap.data() as FirestoreModelDoc;
      if (d.owner !== this.uid) {
        console.warn('[FirestoreAdapter] non-owner attempted remove — UI gating bypass?');
        throw new Error('Only the project owner can remove members.');
      }
      if (d.owner === userId) throw new Error('Cannot remove the project owner.');
      const remaining = (d.collaborators ?? []).filter((c) => c.userId !== userId);
      tx.update(ref, {
        collaborators: remaining,
        [`members.${userId}`]: deleteField(),
        updatedAt: new Date().toISOString(),
      });
    });
  }

  /**
   * Leave a decision someone shared with you (v0.21.7, A-01 C). The landing rules (v2.15.14) admit exactly two
   * client writes from a member who is not the owner, and refuse anything else in the same write:
   *   - the TWO-KEY form: delete `members.<uid>` and write the stored `collaborators[]` without the leaver's one
   *     entry (rule cases LA, LA2). It keeps the synthesis honest, since computeSynthesis counts every entry;
   *   - the MEMBERS-ONLY form: delete `members.<uid>` alone (K6, KC6).
   * The two-key form is chosen only when exactly one stored entry has the leaver's id. With none, or several (an
   * owner can store a duplicate with one ordinary write, KO, and the rules then refuse the two-key form, KC4), the
   * members-only form is sent. If the two-key form is refused, the members-only form is sent once more.
   *
   * ⚠️ The document is read RAW (`snap.data()`), as removeCollaborator does, NEVER through `guarded`: the read guard
   * normalises entries (isVoting, for one), and a list written back from it would differ from the stored one in more
   * than the leaver's entry, which the rules refuse. No `updatedAt` or `schemaVersion` either: any other field
   * refuses the whole Leave (L5, LA6). The `responses` slot stays, as an owner's removal leaves it.
   */
  async leaveModel(modelId: string): Promise<void> {
    const ref = docRef(modelId);
    const memberKey = `members.${this.uid}`;
    let sentTwoKey = false;
    try {
      await runTransaction(requireDb(), async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new LeaveRefusal('not-member');
        const d = snap.data() as FirestoreModelDoc;
        if (d.owner === this.uid) throw new LeaveRefusal('owner');
        const members = d.members;
        if (!members || typeof members !== 'object' || !Object.prototype.hasOwnProperty.call(members, this.uid)) {
          throw new LeaveRefusal('not-member');
        }
        const stored = Array.isArray(d.collaborators) ? d.collaborators : [];
        const mine = stored.filter((c) => c?.userId === this.uid).length;
        sentTwoKey = mine === 1;
        if (sentTwoKey) {
          tx.update(ref, { [memberKey]: deleteField(), collaborators: stored.filter((c) => c?.userId !== this.uid) });
        } else {
          tx.update(ref, { [memberKey]: deleteField() });
        }
      });
    } catch (err) {
      if (!sentTwoKey || (err as { code?: string }).code !== 'permission-denied') throw err;
      // The two-key form was refused (KC4: a duplicate arrived after the read, or a rule we do not know). The server
      // was just reached, so a plain update is enough. A second refusal propagates and is shown.
      await updateDoc(ref, { [memberKey]: deleteField() });
    }
  }

  // ─── Responses ──────────────────────────────────────────────

  async getResponse(modelId: string, userId: string): Promise<ResponseDoc | null> {
    const snap = await getDoc(docRef(modelId));
    if (!snap.exists()) return null;
    const d = guarded(modelId, snap.data(), false);
    return d.responses?.[userId] ?? null;
  }

  async createResponse(modelId: string, responseDoc: ResponseDoc): Promise<void> {
    await updateDoc(docRef(modelId), {
      [`responses.${responseDoc.userId}`]: responseDoc,
      updatedAt: new Date().toISOString(),
    });
  }

  async updateResponse(modelId: string, userId: string, partial: Partial<ResponseDoc>): Promise<void> {
    const snap = await getDoc(docRef(modelId));
    if (!snap.exists()) throw new Error(`Model ${modelId} not found`);
    const d = snap.data() as FirestoreModelDoc;
    const existing = d.responses?.[userId];
    if (!existing) throw new Error(`Response for ${userId} not found`);
    const merged: ResponseDoc = { ...existing, ...partial, lastModifiedAt: Date.now() };
    await updateDoc(docRef(modelId), {
      [`responses.${userId}`]: merged,
      updatedAt: new Date().toISOString(),
    });
  }

  // ─── Comparisons ───────────────────────────────────────────

  /**
   * The last batch of each decision's list changes and comparison saves (v0.23.3, R1; list changes since v0.23.4). Each
   * of them reads the decision and writes back what it makes of it, so of two started together the second must not
   * work from the list or the answers as they were before the first. Those that start while the first is still reading
   * go out in its ONE write, applied in the order they were made. They do not go one after the other: a page that came
   * over HTTP/1.1 sends one request at a time, so the second write would still be waiting for the first's answer when a
   * closing tab is gone.
   */
  private decisionBatches = new Map<string, DecisionBatch>();

  async saveComparisons(
    modelId: string,
    userId: string,
    layer: string,
    comparisons: ComparisonMap,
    seen?: ItemOrder,
  ): Promise<void> {
    // Validate upper-triangle (defensive — also enforced by useMatrix)
    for (const ck of Object.keys(comparisons)) {
      const [i, j] = ck.split(',').map(Number) as [number, number];
      if (j <= i) {
        throw new Error(`saveComparisons: invalid key '${ck}' — j must be > i (upper-triangle only)`);
      }
    }
    await this.inOneWrite(modelId, { answers: { userId, layer, comparisons, seen } });
  }

  private async inOneWrite(modelId: string, step: DecisionStep): Promise<void> {
    const db = requireDb();
    let batch = this.decisionBatches.get(modelId);
    // Only a read of this same instance is joined: one that a session's end has cut off would take this step with it.
    if (!batch?.reading || batch.db !== db) {
      // The reference is made now, before the read: if the session ends meanwhile, the write meets that session's ended
      // instance and is refused, and never goes out under the next person's.
      const ref = docRef(modelId);
      batch = { db, steps: [], reading: true, written: Promise.resolve() };
      batch.written = this.writeDecision(ref, modelId, batch, 'list' in step);
      this.decisionBatches.set(modelId, batch);
    }
    batch.steps.push(step);
    await batch.written;
    if ('refused' in step && step.refused) throw step.refused;
  }

  /**
   * One read, and one write of every step in the batch when it has answered. The batch closes in the same step as the
   * write is queued, so a change either is in it by then, or reads after this write and includes it.
   */
  private async writeDecision(
    ref: ReturnType<typeof docRef>,
    modelId: string,
    batch: DecisionBatch,
    listFirst: boolean,
  ): Promise<void> {
    let snap: Awaited<ReturnType<typeof getDoc>>;
    try {
      // A list change is made in the open decision, so this tab's copy of it is at hand, with its own unsent changes. It
      // is not waited for: offline too, the change is on its way at once, as it was before it read anything.
      snap = await (listFirst ? getDocFromCache(ref).catch(() => getDoc(ref)) : getDoc(ref));
    } finally {
      batch.reading = false;
    }
    if (!snap.exists()) throw new Error(`Model ${modelId} not found`);
    const update = writeOf(guarded(modelId, snap.data(), false), batch.steps);
    if (update) await updateDoc(ref, { ...update, updatedAt: new Date().toISOString() });
  }

  // ─── Synthesis ─────────────────────────────────────────────

  async saveSynthesis(
    modelId: string,
    synthesisId: string,
    docs: Partial<SynthesisBundle>,
  ): Promise<void> {
    const snap = await getDoc(docRef(modelId));
    if (!snap.exists()) throw new Error(`Model ${modelId} not found`);
    const d = snap.data() as FirestoreModelDoc;

    await updateDoc(docRef(modelId), {
      synthesis: serializeSynthesisForFirestore(synthesisId, docs, d.synthesis),
      updatedAt: new Date().toISOString(),
    });
  }

  async getSynthesis(modelId: string, synthesisId: string): Promise<SynthesisBundle | null> {
    const snap = await getDoc(docRef(modelId));
    if (!snap.exists()) return null;
    const d = guarded(modelId, snap.data(), false);
    if (!d.synthesis || d.synthesis.synthesisId !== synthesisId) return null;
    return tryDeserializeSynthesis(d.synthesis);
  }

  // ─── Subscriptions ─────────────────────────────────────────

  subscribeModel(modelId: string, callback: (data: unknown) => void): () => void {
    if (!getDb()) return () => {};
    rememberDecision(modelId); // open (again): its edits are kept track of, whatever was forgotten before
    // The newest state this tab was given, taken in or not. While a change made here is unanswered it is not taken in
    // (v0.23.6): it can have been sent before that change, and the page would go back on it. It is once the last one is
    // answered, whether or not that write ever reached the SDK's queue, which is the only thing that brings an event.
    let newest: DocumentSnapshot | null = null;
    const takeIn = () => {
      // hasPendingWrites: echo prevention — don't fire on our own unflushed writes (GanttApp lesson 14)
      if (!newest?.exists() || newest.metadata.hasPendingWrites || hasEditOnItsWay(modelId)) return;
      callback(guarded(modelId, newest.data(), true));
    };
    const unregister = registerListener(modelId, takeIn);
    const stopListening = onSnapshot(
      docRef(modelId),
      // Without this, nothing is heard when a write is confirmed and no field changed with it: what was skipped meanwhile
      // was then never shown.
      { includeMetadataChanges: true },
      (snap) => {
        newest = snap;
        takeIn();
      },
      (err) => {
        newest = null; // the listener has ended: what it last heard is not news any more
        const code = (err as { code?: string }).code ?? 'unknown';
        console.error(
          `[FirestoreAdapter] subscribeModel error for ${modelId}:`,
          code,
          (err as Error).message,
        );
        // I2: on access revocation, emit a window event so useAHP can evict
        // the model from in-memory state. The snapshot subscription is already
        // dead at this point (Firestore unsubscribes on error).
        //
        // Intentionally NOT handled here (model remains visible, writes fail):
        //   'not-found': model deleted externally; writes fail on next attempt.
        //   'unauthenticated': token expiry triggers onAuthStateChanged(null)
        //     (path 3), which runs full cleanup via Pass 1.
        //   'unavailable': transient network outage; may self-heal.
        if (code === 'permission-denied') {
          window.dispatchEvent(
            new CustomEvent('spert:access-revoked', { detail: { modelId } }),
          );
        }
      },
    );
    return () => {
      unregister();
      stopListening();
    };
  }

  // ─── Pending invitations (suite-wide) ──────────────────────

  /**
   * List pending invitations for a model. Reads spertsuite_invitations
   * directly via the owner-branch security rule:
   *   inviterUid == request.auth.uid
   * Uses the deployed (inviterUid, modelId, createdAt) composite index.
   */
  async listPendingInvites(modelId: string): Promise<PendingInvite[]> {
    if (!getDb()) return [];
    const q = query(
      collection(requireDb(), 'spertsuite_invitations'),
      where('inviterUid', '==', this.uid),
      where('modelId', '==', modelId),
    );
    const snap = await getDocs(q);
    const out: PendingInvite[] = [];
    snap.forEach((s) => {
      const d = s.data() as Record<string, unknown>;
      if (d['status'] !== 'pending') return;
      out.push(mapToPendingInvite(s.id, d, modelId, this.uid));
    });
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out;
  }

  // ─── Invitation actions (Phase 3.5) ────────────────────────

  /**
   * Soft-revoke a pending invitation via the revokeInvite Cloud Function.
   * Server flips status='revoked' (no delete). Errors propagate as
   * Firebase HttpsError; SharingSection's mapInvitationError translates
   * them to user-facing copy. requireFunctions() throws if Firebase
   * Functions is not configured (Lesson 61).
   */
  async revokeInvite(tokenId: string): Promise<void> {
    await callRevokeInvite(tokenId);
  }

  /**
   * Re-send a pending invitation via the resendInvite Cloud Function.
   * Server enforces emailSendCount <= 5; HttpsError 'resource-exhausted'
   * is mapped to cap copy by SharingSection.mapInvitationError.
   */
  async resendInvite(tokenId: string): Promise<void> {
    await callResendInvite(tokenId);
  }

  /**
   * Update the isVoting flag on a pending invitation via the
   * updateInvite Cloud Function. Caller must be the inviter; server
   * rejects non-pending invitations with failed-precondition. Lets the
   * owner correct voting rights before the invitee accepts, so the
   * resulting CollaboratorDoc has the right isVoting from the start.
   */
  async updateInvite(tokenId: string, isVoting: boolean): Promise<void> {
    await callUpdateInvite(tokenId, isVoting);
  }

  /**
   * Reads localStorage's `ahp/modelIndex` directly (the same key that
   * LocalStorageAdapter writes to). Mode-independent: in cloud mode the
   * question is still "are there orphan local projects on this device?"
   * — the data lives in localStorage regardless of which adapter is
   * active. See StorageAdapter.hasLocalProjects in src/types/ahp.ts.
   */
  async hasLocalProjects(): Promise<boolean> {
    if (typeof localStorage === 'undefined') return false;
    try {
      const raw = localStorage.getItem('ahp/modelIndex');
      if (!raw) return false;
      const parsed = JSON.parse(raw) as unknown;
      return Array.isArray(parsed) && parsed.length > 0;
    } catch {
      return false;
    }
  }
}

/**
 * Coerce a Firestore Timestamp (or number, or undefined) into millis.
 * Server-written `createdAt`/`expiresAt` fields land as Timestamp objects;
 * the SDK exposes `.toMillis()` for conversion.
 */
function tsToMillis(value: unknown): number {
  if (value == null) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    const fn = (value as { toMillis: () => number }).toMillis;
    if (typeof fn === 'function') return fn.call(value);
  }
  return 0;
}

/**
 * Map a raw spertsuite_invitations Firestore document into the strongly-typed
 * PendingInvite domain object. Defaults match the original inline mapping —
 * missing string fields fall back to '' or sensible enum values, missing
 * timestamps to 0, missing send count to 0. Caller is responsible for
 * filtering by `status === 'pending'`.
 */
function mapToPendingInvite(
  id: string,
  d: Record<string, unknown>,
  fallbackModelId: string,
  callerUid: string,
): PendingInvite {
  return {
    tokenId: id,
    appId: (d['appId'] as string) ?? 'spertahp',
    modelId: (d['modelId'] as string) ?? fallbackModelId,
    modelName: (d['modelName'] as string) ?? '',
    inviteeEmail: (d['inviteeEmail'] as string) ?? '',
    role: (d['role'] as PendingInvite['role']) ?? 'editor',
    isVoting: Boolean(d['isVoting']),
    inviterUid: (d['inviterUid'] as string) ?? callerUid,
    inviterName: (d['inviterName'] as string) ?? '',
    inviterEmail: (d['inviterEmail'] as string) ?? '',
    status: (d['status'] as InvitationStatus) ?? 'pending',
    createdAt: tsToMillis(d['createdAt']),
    expiresAt: tsToMillis(d['expiresAt']),
    lastEmailSentAt: tsToMillis(d['lastEmailSentAt']),
    emailSendCount: typeof d['emailSendCount'] === 'number' ? (d['emailSendCount'] as number) : 0,
    updatedAt: tsToMillis(d['updatedAt']),
    ...(d['acceptedAt'] !== undefined ? { acceptedAt: tsToMillis(d['acceptedAt']) } : {}),
    ...(d['acceptedByUid'] !== undefined
      ? { acceptedByUid: d['acceptedByUid'] as string }
      : {}),
  };
}


/**
 * The adapter the app uses (ACCT26). Every write goes through `w`:
 *  - the WRITE GUARD: it refuses (`spert/wrong-user`) when Firebase's signed-in user is not this adapter's uid, so a
 *    change of person or a sign-out elsewhere can never send one person's edit under another's session, or under none
 *    (ACCOUNT-CONTRACT §6.2, §8.3). The edit stays unconfirmed, so it can be held for its own account;
 *  - TRACKING: the write is registered with its kind (account/pendingWrites.ts's table, v0.23.2): an edit with an intent
 *    that re-applies it, a create or replace with its own content, the rest as writes that cannot be held. A sign-out
 *    waits for them (§8.1), holds what can be held (I9, K8) and names the rest with the lost-changes line.
 * Two writes are guarded but never registered: the move's create (`createUploaded`) and `createResponse`.
 */
export class FirestoreAdapter extends FirestoreAdapterCore {
  /**
   * Every list load while signed in reads FROM THE SERVER (K7, §9.4; v0.23.2): `memoryLocalCache` keeps the last-read
   * list under its LRU collector, so an offline `getDocs` would show a stale list as the account's. A failure rejects,
   * and the Decisions page shows §9.4's message. (`computeNextOrder` and `reorderModels`' membership filter stay
   * `getDocs`: neither is shown, and a cache answer lets an offline create or reorder queue.)
   */
  override listModels(): Promise<ModelIndexEntry[]> {
    return this.listModelsFromServer();
  }

  /** The write guard alone (§6.2, §8.3). */
  private guard<T>(run: () => Promise<T>): Promise<T> {
    return guardWrite(this.uid, run);
  }

  /** The guard, and the write registered with its kind (v0.23.2, K8: account/pendingWrites.ts's table). */
  private w<T>(meta: WriteMeta, run: () => Promise<T>): Promise<T> {
    return trackWrite(meta, () => this.guard(run));
  }

  override createModel(modelId: string, metaDoc: ModelDoc, structureDoc: StructureDoc): Promise<void> {
    const base: AHPExportBundle = {
      meta: metaDoc,
      structure: structureDoc,
      collaborators: [{ userId: metaDoc.createdBy, role: 'owner', isVoting: true }],
      responses: {},
      synthesis: null,
    };
    return this.w({ kind: 'create', modelId, base }, () => super.createModel(modelId, metaDoc, structureDoc));
  }
  override createModelFromBundle(modelId: string, bundle: AHPExportBundle): Promise<void> {
    return this.w({ kind: 'create', modelId, base: bundle }, () => super.createModelFromBundle(modelId, bundle));
  }
  /**
   * The upload's create (ACCT26 §7.4, D9; v0.23.2, design review -03): guarded like every write, but NOT registered. Its
   * retry is its upload record (I7), so a sign-out never holds it as unsent changes, which a later move would turn into
   * a second account item.
   */
  createUploaded(modelId: string, bundle: AHPExportBundle): Promise<void> {
    return this.guard(() => super.createModelFromBundle(modelId, bundle));
  }
  override replaceModelFromBundle(existingModelId: string, bundle: AHPExportBundle): Promise<void> {
    return this.w({ kind: 'replace', modelId: existingModelId, base: bundle }, () =>
      super.replaceModelFromBundle(existingModelId, bundle),
    );
  }
  override updateModel(modelId: string, partialMeta: Partial<ModelDoc>): Promise<void> {
    const sets = Object.fromEntries(
      Object.entries(partialMeta).map(([field, value]): [string, WriteIntent] => [
        `meta ${field}`,
        (b) => ({ ...b, meta: { ...b.meta, [field]: value } }),
      ]),
    );
    return this.w({ kind: 'edit', modelId, sets }, () => super.updateModel(modelId, partialMeta));
  }
  override deleteModel(modelId: string): Promise<void> {
    return this.w({ kind: 'delete', modelId }, () => super.deleteModel(modelId));
  }
  override reorderModels(orderedIds: string[]): Promise<void> {
    return this.w({ kind: 'reorder' }, () => super.reorderModels(orderedIds));
  }
  override updateStructure(modelId: string, structureDoc: StructureDoc): Promise<void> {
    return this.w(
      {
        kind: 'edit',
        modelId,
        // Both lists are one part: each save writes both. The page's copy from when the change was made has the list and
        // the answers of one moment, so the orders it gives are right wherever the change ends up.
        sets: {
          structure: (b) => ({ ...b, structure: structureDoc, responses: withOrderBefore(b.responses, b.structure).responses }),
        },
      },
      () => super.updateStructure(modelId, structureDoc),
    );
  }
  override addCollaborator(modelId: string, collaboratorDoc: CollaboratorDoc): Promise<void> {
    return this.w({ kind: 'member', modelId }, () => super.addCollaborator(modelId, collaboratorDoc));
  }
  override updateCollaborator(modelId: string, userId: string, partial: Partial<CollaboratorDoc>): Promise<void> {
    return this.w({ kind: 'member', modelId }, () => super.updateCollaborator(modelId, userId, partial));
  }
  override removeCollaborator(modelId: string, userId: string): Promise<void> {
    return this.w({ kind: 'member', modelId }, () => super.removeCollaborator(modelId, userId));
  }
  override leaveModel(modelId: string): Promise<void> {
    return this.w({ kind: 'leave', modelId }, () => super.leaveModel(modelId));
  }
  /** Guarded, not registered: an empty response holds no work, and the app recreates it whenever it is missing. */
  override createResponse(modelId: string, responseDoc: ResponseDoc): Promise<void> {
    return this.guard(() => super.createResponse(modelId, responseDoc));
  }
  override updateResponse(modelId: string, userId: string, partial: Partial<ResponseDoc>): Promise<void> {
    return this.w(
      {
        kind: 'edit',
        modelId,
        // One part, whatever `partial` has: nothing in the app calls this in an account.
        sets: {
          [`response ${userId}`]: (b) => {
            const cur = b.responses[userId];
            return cur ? { ...b, responses: { ...b.responses, [userId]: { ...cur, ...partial } } } : b;
          },
        },
      },
      () => super.updateResponse(modelId, userId, partial),
    );
  }
  override saveComparisons(
    modelId: string,
    userId: string,
    layer: string,
    comparisons: ComparisonMap,
    seen?: ItemOrder,
    answered = Object.keys(comparisons),
  ): Promise<void> {
    // Each pair the person set is a part of its own, whichever way round its two items stand (v0.23.6). The rest of the
    // table is stored with them, but is no answer to what was refused before.
    const ids = layer === 'criteria' ? seen?.criteria : seen?.alternatives;
    // A file made by hand can hold one id twice: the second is named with its place.
    const nameOf = (n: string) => (ids?.indexOf(ids[Number(n)]!) === Number(n) ? ids[Number(n)] : `${ids?.[Number(n)]} ${n}`);
    const sets = Object.fromEntries(
      answered.map((pair): [string, WriteIntent] => [
        `answer ${userId} ${layer} ${pair.split(',').map(nameOf).sort().join(' ')}`,
        (b) => {
          const cur = b.responses[userId];
          if (!cur) return b;
          const next = withAnswers(cur, b.structure, seen ?? orderOf(b.structure), layer, { [pair]: comparisons[pair]! });
          return { ...b, responses: { ...b.responses, [userId]: next } };
        },
      ]),
    );
    return this.w(
      { kind: 'edit', modelId, sets },
      () => super.saveComparisons(modelId, userId, layer, comparisons, seen),
    );
  }
  override saveSynthesis(modelId: string, synthesisId: string, docs: Partial<SynthesisBundle>): Promise<void> {
    return this.w({ kind: 'synthesis', modelId }, () => super.saveSynthesis(modelId, synthesisId, docs));
  }
}
