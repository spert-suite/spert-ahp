// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { AHPExportBundle } from '../types/ahp';

/**
 * What this page has not yet got into the account (ACCOUNT-CONTRACT §8.1, K8, I9), and how a sign-out holds it. v0.23.2
 * specifies the registry rule by rule (the patch's Step 1c §3); the SDK's own cache cannot be the source of a hold, since
 * it drops a person's unsent writes once they are not its current user (M5, contract §8.1), so holds come from here.
 *
 * "Pending" has three kinds (§8.1): debounce timers and focused drafts (flush participants, which save through the normal
 * path when asked), and writes already handed to the SDK, each registered here with its KIND:
 *
 * | kind | writes | class |
 * |---|---|---|
 * | edit | updateModel, updateStructure, updateResponse, saveComparisons | holdable: an intent re-applied on the base |
 * | create | createModel (New Decision), createModelFromBundle (import) | holdable: its own content is the base |
 * | replace | replaceModelFromBundle (import over a decision) | holdable: its bundle is the base |
 * | reorder, attribution, synthesis | reorderModels, the attribution write, saveSynthesis | unholdable; whole-value |
 * | delete, leave, member | deleteModel, leaveModel, the collaborator writes | unholdable; nothing re-sends them |
 *
 * Not registered: the move's create (`createUploaded`; its record is its retry) and `createResponse` (an empty response
 * the app recreates whenever it is missing).
 *
 * The rules:
 *  1. An edit refreshes its decision's base from the open decision, only when the open decision is that one.
 *  2. A create or replace sets the base to its own content.
 *  3. A base goes when its decision has no holdable entry left.
 *  4. A hold takes, for every decision with a holdable entry and a base, the base with every unconfirmed intent
 *     re-applied in registration order. An intent that leaves its input unchanged is lost, not held; a decision whose
 *     every unsent change was such an intent is not held at all.
 *  5. An entry leaves when its own write resolves. A failed whole-value entry also leaves when a later write of the
 *     same kind and decision resolves; a failed delete, leave or member write stays until the session ends. An edit that
 *     resolves while an earlier one of its decision is still pending stays behind it, answered (v0.23.6): the earlier
 *     one, re-applied without it, would bring back what it replaced. When it leaves, every earlier failed edit of the
 *     decision loses the parts it set (`sets`): from then on the account's own copy has them, with whatever others make
 *     of them. What is left of a failed edit stays until the session ends; one with nothing left goes.
 *  6. When a delete or a leave resolves, the decision is gone for this person (v0.23.3): every entry of it, and its
 *     base, is forgotten, and a write of it made after that (the status change that follows a comparison's save, say) is
 *     not registered, until the decision is opened again.
 *
 * It also says when an update from the account may be taken in (v0.23.6): not while an EDIT of the decision is pending
 * (`hasEditOnItsWay`). An edit is the only kind the page's own copy shows before the answer, and it is registered in the
 * same step as that copy changes; the SDK's own flag comes some milliseconds later, once the write has read what it
 * changes. No other kind counts: a create, delete or leave has no page to keep, and a replace, a member change and a run's
 * results are shown only once the account has them. Replace, leave and member are transactions, which can wait without
 * end when the session can't be renewed, and must not shut others' changes out meanwhile.
 */

export type WriteKind = 'edit' | 'create' | 'replace' | 'reorder' | 'attribution' | 'synthesis' | 'delete' | 'leave' | 'member';

/** One part of an edit's change, re-applied to a copy of the decision (an idempotent merge). */
export type WriteIntent = (bundle: AHPExportBundle) => AHPExportBundle;

export interface WriteMeta {
  kind: WriteKind;
  modelId?: string;
  /** `edit` only: its change, by the part of the decision it sets. Two edits that set the same thing name it alike. */
  sets?: Record<string, WriteIntent>;
  /** `create` and `replace` only: the decision as the write makes it. */
  base?: AHPExportBundle;
}

export interface FlushParticipant {
  hasPending: () => boolean;
  save: () => void;
}

interface Entry extends WriteMeta {
  /** 'answered' (an edit only): rule 5, kept behind an earlier edit that is still pending. */
  state: 'pending' | 'failed' | 'answered';
  settled: Promise<void>;
}

const HOLDABLE: ReadonlySet<WriteKind> = new Set(['edit', 'create', 'replace']);
const WHOLE_VALUE: ReadonlySet<WriteKind> = new Set(['create', 'replace', 'reorder', 'attribution', 'synthesis']);

/** In registration order (a Map keeps insertion order). */
const entries = new Map<number, Entry>();
const bases = new Map<string, AHPExportBundle>();
const participants = new Set<FlushParticipant>();
/** The listeners of decisions, to be asked for the newest state they were given. */
const listeners = new Set<{ modelId: string; takeIn: () => void }>();
/** Rule 6: the decisions this person has deleted or left in this session. */
const gone = new Set<string>();
let seq = 0;
/** Bumped at every session boundary, so a write of an earlier session that settles later changes nothing. */
let generation = 0;

function setBase(meta: WriteMeta): void {
  if (!meta.modelId) return;
  if (meta.kind === 'create' || meta.kind === 'replace') {
    if (meta.base) bases.set(meta.modelId, structuredClone(meta.base));
    return;
  }
  if (meta.kind !== 'edit') return;
  const open = openDecision?.(meta.modelId) ?? null;
  if (open && open.modelId === meta.modelId) bases.set(meta.modelId, structuredClone(open.bundle));
}

function dropBaseIfIdle(modelId: string | undefined): void {
  if (!modelId) return;
  for (const e of entries.values()) if (e.modelId === modelId && HOLDABLE.has(e.kind)) return;
  bases.delete(modelId);
}

/**
 * Registers a write and returns the SAME result the caller would have had: registering never changes what the caller
 * sees, a rejection still reaches its own `catch`.
 */
export function trackWrite<T>(meta: WriteMeta, run: () => Promise<T>): Promise<T> {
  if (meta.modelId && gone.has(meta.modelId)) return run(); // rule 6
  const id = ++seq;
  const gen = generation;
  setBase(meta);
  let p: Promise<T>;
  try {
    p = run();
  } catch (e) {
    p = Promise.reject(e);
  }
  const settled = p.then(
    () => {
      if (gen !== generation) return;
      const e = entries.get(id);
      if (e && meta.kind === 'edit') e.state = 'answered';
      else entries.delete(id);
      forgetAnswered(meta.modelId);
      if (meta.modelId && (meta.kind === 'delete' || meta.kind === 'leave')) forgetDecision(meta.modelId);
      if (WHOLE_VALUE.has(meta.kind)) {
        for (const [k, e] of entries) {
          if (e.state === 'failed' && e.kind === meta.kind && e.modelId === meta.modelId) entries.delete(k);
        }
      }
      dropBaseIfIdle(meta.modelId);
    },
    () => {
      if (gen !== generation) return;
      const e = entries.get(id);
      if (e) e.state = 'failed';
      forgetAnswered(meta.modelId);
      dropBaseIfIdle(meta.modelId);
    },
  );
  entries.set(id, { ...meta, state: 'pending', settled });
  // A moment later: the SDK answers a write before it tells its listeners of it, and those are told by a timer too.
  if (meta.kind === 'edit') void settled.then(() => setTimeout(() => takeInNewest(meta.modelId), 0));
  return p;
}

/** Rule 5: an answered edit goes once no earlier edit of its decision is pending, and takes what it set from failed ones. */
function forgetAnswered(modelId: string | undefined): void {
  const failed = new Map<number, Entry>();
  for (const [k, e] of entries) {
    if (e.modelId !== modelId || e.kind !== 'edit') continue;
    if (e.state === 'pending') return;
    if (e.state === 'failed') {
      failed.set(k, e);
      continue;
    }
    entries.delete(k);
    for (const [earlier, { sets = {} }] of failed) {
      for (const part of Object.keys(e.sets ?? {})) delete sets[part];
      if (Object.keys(sets).length === 0) entries.delete(earlier);
    }
  }
}

/** Whether a change that this page already shows in the decision is still unanswered (v0.23.6; the note at the top). */
export function hasEditOnItsWay(modelId: string): boolean {
  return [...entries.values()].some((e) => e.kind === 'edit' && e.modelId === modelId && e.state === 'pending');
}

/** `takeIn` is called whenever an edit of the decision is answered, well or badly, until the returned function is. */
export function registerListener(modelId: string, takeIn: () => void): () => void {
  const l = { modelId, takeIn };
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

/** Asks the decision's listener to take in the newest state it was given. It does not while an edit is on its way. */
export function takeInNewest(modelId: string | undefined): void {
  for (const l of [...listeners]) if (l.modelId === modelId) l.takeIn();
}

/** Rule 6: nothing of a decision that is gone is an unsent change. */
function forgetDecision(modelId: string): void {
  gone.add(modelId);
  for (const [k, e] of entries) if (e.modelId === modelId) entries.delete(k);
  bases.delete(modelId);
}

/** Rule 6: the decision is open (a person who left one can be invited again), so its writes are registered. */
export function rememberDecision(modelId: string): void {
  gone.delete(modelId);
}

/**
 * Awaits every registered write still pending, for up to `timeoutMs`. 'ok' when nothing is left unconfirmed; 'failed'
 * when something failed; 'timeout' when something is still pending.
 */
export async function settlePendingWrites(timeoutMs: number): Promise<'ok' | 'failed' | 'timeout'> {
  const unsettled = [...entries.values()].filter((e) => e.state === 'pending').map((e) => e.settled);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<'timeout'>((r) => {
    timer = setTimeout(() => r('timeout'), timeoutMs);
  });
  await Promise.race([Promise.all(unsettled), limit]);
  if (timer !== undefined) clearTimeout(timer);
  await Promise.resolve();
  const left = [...entries.values()];
  if (left.length === 0) return 'ok';
  return left.some((e) => e.state === 'pending') ? 'timeout' : 'failed';
}

export function hasUnconfirmedWrites(): boolean {
  return entries.size > 0;
}

export interface HoldPlan {
  /** Each decision with unsent changes that can be held, as the page last had it with those changes re-applied. */
  holds: { modelId: string; bundle: AHPExportBundle }[];
  /** Something unsent cannot be held: "Some changes in this tab weren't saved." (D20). */
  lost: boolean;
}

/** Rule 4: what a hold would take now, and whether anything unsent cannot be held. */
export function holdPlan(): HoldPlan {
  let lost = false;
  const byModel = new Map<string, Entry[]>();
  for (const e of entries.values()) {
    if (!HOLDABLE.has(e.kind) || !e.modelId) {
      lost = true;
      continue;
    }
    byModel.set(e.modelId, [...(byModel.get(e.modelId) ?? []), e]);
  }
  const holds: HoldPlan['holds'] = [];
  for (const [modelId, list] of byModel) {
    const base = bases.get(modelId);
    const one = base ? reapply(base, list) : null;
    if (!one || one.lost) lost = true;
    if (one?.changed) holds.push({ modelId, bundle: one.bundle });
  }
  return { holds, lost };
}

/** One decision: its base with its unconfirmed changes re-applied in order. */
function reapply(base: AHPExportBundle, list: readonly Entry[]): { bundle: AHPExportBundle; changed: boolean; lost: boolean } {
  let bundle = structuredClone(base);
  let changed = false;
  let lost = false;
  for (const e of list) {
    if (e.kind !== 'edit') {
      changed = true; // a create or replace: its content is the change
      continue;
    }
    const next = Object.values(e.sets ?? {}).reduce((b, set) => set(b), bundle);
    if (next === bundle) lost ||= e.state !== 'answered'; // the intent could not carry its change
    else [bundle, changed] = [next, true];
  }
  return { bundle, changed, lost };
}

/**
 * Called when a session ends or starts: nothing pending belongs to the next one. Writes still in flight from the last
 * session are forgotten too, or a write that never settles (an ended instance's) would hold up every later sign-out.
 */
export function resetPendingWrites(): void {
  generation++;
  entries.clear();
  bases.clear();
  gone.clear();
}

export function registerFlushParticipant(p: FlushParticipant): () => void {
  participants.add(p);
  return () => {
    participants.delete(p);
  };
}


/** Each participant saves what it holds, through its normal path, synchronously into the adapter. */
export function flushParticipants(): void {
  for (const p of [...participants]) {
    try {
      p.save();
    } catch (err) {
      console.error('[spert-account] flush participant failed:', (err as { code?: string }).code ?? 'unknown');
    }
  }
}

// ── The open decision ───────────────────────────────────────────────────────────────────────────────────────────

export interface OpenDecision {
  modelId: string;
  bundle: AHPExportBundle;
}

let openDecision: ((modelId: string) => OpenDecision | null) | null = null;

/** `fn` returns this decision as the page has it now, or null when it is not the open one. */
export function registerOpenDecision(fn: (modelId: string) => OpenDecision | null): () => void {
  openDecision = fn;
  return () => {
    if (openDecision === fn) openDecision = null;
  };
}



// ── Going to the collection screen (§6.2 step 3, §8 step 6) ────────────────────────────────────────────────────

let toCollection: (() => void) | null = null;

export function registerGoToCollection(fn: () => void): () => void {
  toCollection = fn;
  return () => {
    if (toCollection === fn) toCollection = null;
  };
}

export function goToCollection(): void {
  toCollection?.();
}
