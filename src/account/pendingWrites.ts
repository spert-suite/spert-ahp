// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import type { AHPExportBundle } from '../types/ahp';

/**
 * What this page has not yet got into the account (ACCOUNT-CONTRACT §8.1, I9), and the hooks that let a sign-out find it.
 *
 * "Pending" has three kinds (§8.1, corrected at the AHP pilot):
 *  1. debounce timers (useMatrix's 1500 ms comparison save);
 *  2. drafts in a focused field not yet committed (useBufferedField);
 *  3. writes already handed to the SDK. Every FirestoreAdapter write goes through `trackWrite`, with an INTENT that can
 *     re-apply the change to a snapshot of the decision. An intent stays "unconfirmed" until its write resolves; a write
 *     that fails, hangs or is refused keeps it.
 *
 * The first two register as flush participants. A sign-out by choice calls `flushParticipants()` (each saves through
 * the normal path) and then `settlePendingWrites(5000)`. To HOLD unsent changes (§8.1 "Keep them", §8.3, a change of
 * person), `snapshotOpenDecision()` takes the open decision as this tab has it and re-applies every unconfirmed intent.
 */

export interface WriteIntent {
  modelId: string;
  apply: (bundle: AHPExportBundle) => AHPExportBundle;
}

export interface FlushParticipant {
  hasPending: () => boolean;
  save: () => void;
}

const inflight = new Set<Promise<unknown>>();
const unconfirmed = new Map<number, WriteIntent>();
const participants = new Set<FlushParticipant>();
let seq = 0;

export function trackWrite<T>(intent: WriteIntent | null, run: () => Promise<T>): Promise<T> {
  const id = ++seq;
  if (intent) unconfirmed.set(id, intent);
  let p: Promise<T>;
  try {
    p = run();
  } catch (e) {
    p = Promise.reject(e);
  }
  const tracked = p.then(
    (v) => {
      unconfirmed.delete(id);
      return v;
    },
    (e: unknown) => {
      throw e;
    },
  );
  const settled = tracked.then(
    () => undefined,
    () => undefined,
  );
  inflight.add(settled);
  void settled.then(() => inflight.delete(settled));
  return tracked;
}

/**
 * Awaits every write handed to the SDK, for up to `timeoutMs`. 'failed' when a change is still unconfirmed: its write
 * failed or was refused. A failed write that carried no change of the person's (a create, a Leave) has its own error.
 */
export async function settlePendingWrites(timeoutMs: number): Promise<'ok' | 'failed' | 'timeout'> {
  const all = Promise.all([...inflight]).then(() => 'done' as const);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<'timeout'>((r) => {
    timer = setTimeout(() => r('timeout'), timeoutMs);
  });
  const r = await Promise.race([all, limit]);
  if (timer !== undefined) clearTimeout(timer);
  if (r === 'timeout') return 'timeout';
  return unconfirmed.size > 0 ? 'failed' : 'ok';
}

export function hasUnconfirmedWrites(): boolean {
  return unconfirmed.size > 0 || inflight.size > 0;
}

/**
 * Called when a session ends or starts: nothing pending belongs to the next one. Writes still in flight from the last
 * session are forgotten too, or a write that never settles (offline) would hold up every later sign-out.
 */
export function resetPendingWrites(): void {
  unconfirmed.clear();
  inflight.clear();
}

export function registerFlushParticipant(p: FlushParticipant): () => void {
  participants.add(p);
  return () => {
    participants.delete(p);
  };
}

export function participantsHavePending(): boolean {
  for (const p of participants) if (p.hasPending()) return true;
  return false;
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

let openDecision: (() => OpenDecision | null) | null = null;

export function registerOpenDecision(fn: () => OpenDecision | null): () => void {
  openDecision = fn;
  return () => {
    if (openDecision === fn) openDecision = null;
  };
}

/** The open decision as this tab has it, with every unconfirmed write re-applied; null when none is open. */
export function snapshotOpenDecision(): OpenDecision | null {
  const base = openDecision?.() ?? null;
  if (!base) return null;
  let bundle = structuredClone(base.bundle);
  for (const intent of unconfirmed.values()) if (intent.modelId === base.modelId) bundle = intent.apply(bundle);
  return { modelId: base.modelId, bundle };
}

/** True when the open decision has changes the account may not have. */
export function openDecisionHasUnsent(): boolean {
  const base = openDecision?.() ?? null;
  if (!base) return false;
  if (participantsHavePending()) return true;
  for (const intent of unconfirmed.values()) if (intent.modelId === base.modelId) return true;
  return false;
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
