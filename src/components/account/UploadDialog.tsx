// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useId, useRef, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useAccount } from '../../contexts/accountContextValue';
import { useStorage } from '../../contexts/StorageContext';
import { useSession } from '../../hooks/useSession';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { finishMoves, moveOne, type Candidate, type MoveReason } from '../../account/upload';
import { AHP_WORDS } from '../../account/words';
import {
  CLOSE,
  KEEP_A_COPY,
  KEEP_A_COPY_NOTE,
  MAY_ALREADY_BE_IN_ACCOUNT,
  MOVING,
  NOT_NOW,
  REASON_FAILED,
  REASON_UNREACHABLE,
  REASON_UNREADABLE,
  SELECT_ALL,
  couldNotMoveText,
  createdOn,
  firstVisitText,
  fromSharedItem,
  lastEdited,
  moveButton,
  movedText,
  unsentChangesTo,
  uploadText,
  uploadTitle,
} from '../../lib/spert-account';
import Segments from './Segments';
import { useDialog } from './useDialog';

const REASON: Record<MoveReason, string> = {
  unreachable: REASON_UNREACHABLE,
  unreadable: REASON_UNREADABLE,
  failed: REASON_FAILED,
};

function untitled(title: string): string {
  return title.trim() || 'Untitled decision';
}

interface Result {
  moved: string[];
  movedBrowser: number;
  failed: { title: string; reason: MoveReason }[];
}

/**
 * Moving this browser's decisions into the account (ACCOUNT-CONTRACT §7.3, §7.4; D6, D9). Nothing is ticked at first.
 * Each ticked row becomes a NEW decision in the account; its browser copy leaves only after the account copy is written
 * (I6), at Close, and only if it is unchanged since (R1), unless "Keep a copy in this browser" is ticked. The dialog
 * cannot be closed while a move runs.
 *
 * The shell renders nothing while closed. The dialog's state lives in a body keyed by the account and the opening
 * (v0.23.2, Story Map's review -03), so every opening, by anyone, starts on the choosing screen: a result screen never
 * outlives its session, and a move cut short by a sign-out never leaves an un-closable "Moving…".
 */
export default function UploadDialog() {
  const { user } = useAuth();
  const { adapter } = useStorage();
  const { upload } = useAccount();
  if (!upload.open || !user || !(adapter instanceof FirestoreAdapter)) return null;
  return <UploadDialogBody key={`${user.uid}:${upload.opening}`} />;
}

function UploadDialogBody() {
  const { user } = useAuth();
  const { adapter } = useStorage();
  const { upload, closeUpload, candidates, refreshCandidates, bumpList } = useAccount();
  const { userId: localUserId } = useSession();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [phase, setPhase] = useState<'choose' | 'moving' | 'result'>('choose');
  const [result, setResult] = useState<Result | null>(null);
  const [keep, setKeep] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  const reset = () => {
    setTicked(new Set());
    setPhase('choose');
    setResult(null);
    setKeep(false);
  };

  const close = async () => {
    if (phase === 'moving') return;
    if (phase === 'result' && result && user) {
      await finishMoves(user.uid, result.moved, keep); // adds what left this browser to the moved line (P3)
      bumpList();
      await refreshCandidates();
    }
    reset();
    closeUpload();
  };

  useDialog(ref, titleRef, () => void close(), phase === 'moving', `${upload.open}:${phase}`);

  if (!upload.open || !user || !(adapter instanceof FirestoreAdapter)) return null;
  const email = user.email ?? '';

  const toggle = (key: string) =>
    setTicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const move = async () => {
    const chosen = candidates.filter((c) => ticked.has(c.key));
    setPhase('moving');
    const out: Result = { moved: [], movedBrowser: 0, failed: [] };
    for (const c of chosen) {
      const r = await moveOne(user.uid, adapter, c, localUserId);
      if (r.status === 'moved') {
        out.moved.push(c.key);
        if (c.kind === 'browser') out.movedBrowser++;
      } else if (r.status === 'failed') {
        out.failed.push({ title: c.title, reason: r.reason });
      }
    }
    setResult(out);
    setPhase('result');
  };

  const row = (c: Candidate) => {
    const id = `${titleId}-${c.key}`;
    return (
      <li key={c.key} className="flex items-start gap-2 py-1">
        <input
          id={id}
          type="checkbox"
          checked={ticked.has(c.key)}
          onChange={() => toggle(c.key)}
          disabled={phase !== 'choose'}
          className="mt-1 accent-blue-600"
        />
        <label htmlFor={id} className="text-sm text-gray-800 dark:text-gray-200">
          <span className="font-medium">{c.kind === 'held' ? unsentChangesTo(untitled(c.title)) : untitled(c.title)}</span>
          <span className="block text-xs text-gray-600 dark:text-gray-400">
            {c.kind === 'held'
              ? lastEdited(new Date(c.heldAt).toLocaleString())
              : createdOn(new Date(c.createdAt).toLocaleDateString())}
            {c.kind === 'held' && c.shared && <> · {fromSharedItem(AHP_WORDS)}</>}
            {c.kind === 'browser' && c.mayAlready && <> · {MAY_ALREADY_BE_IN_ACCOUNT}</>}
          </span>
        </label>
      </li>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40"
      onClick={() => void close()}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-sf="upload"
        onClick={(e) => e.stopPropagation()}
        className="relative bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-lg outline-none p-5 space-y-4"
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} ref={titleRef} tabIndex={-1} className="text-base font-semibold text-gray-900 dark:text-gray-100 outline-none">
            {uploadTitle(AHP_WORDS)}
          </h2>
          {phase !== 'moving' && (
            <button
              type="button"
              onClick={() => void close()}
              aria-label={CLOSE}
              className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 text-xl leading-none"
            >
              ×
            </button>
          )}
        </div>

        {phase === 'result' && result ? (
          <div className="space-y-3 text-sm text-gray-800 dark:text-gray-200">
            {result.moved.length > 0 && <p role="status">{movedText(result.moved.length, email, AHP_WORDS)}</p>}
            {result.movedBrowser > 0 && (
              <label className="flex items-start gap-2">
                <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} className="mt-1 accent-blue-600" />
                <span>
                  {KEEP_A_COPY}
                  <span className="block text-xs text-gray-600 dark:text-gray-400">{KEEP_A_COPY_NOTE}</span>
                </span>
              </label>
            )}
            {result.failed.length > 0 && (
              <div role="alert">
                <p>{couldNotMoveText(result.failed.length, AHP_WORDS)}</p>
                <ul className="list-disc pl-5">
                  {result.failed.map((f, i) => (
                    <li key={i}>
                      {untitled(f.title)}: {REASON[f.reason]}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void close()}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-md"
              >
                {CLOSE}
              </button>
            </div>
          </div>
        ) : (
          <>
            {upload.d10 && (
              <p className="text-sm text-gray-800 dark:text-gray-200">
                <Segments value={firstVisitText(AHP_WORDS)} />
              </p>
            )}
            <p className="text-sm text-gray-700 dark:text-gray-300">{uploadText(email, AHP_WORDS, false)}</p>
            <label className="flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
              <input
                type="checkbox"
                checked={candidates.length > 0 && ticked.size === candidates.length}
                onChange={(e) => setTicked(e.target.checked ? new Set(candidates.map((c) => c.key)) : new Set())}
                disabled={phase !== 'choose' || candidates.length === 0}
                className="accent-blue-600"
              />
              {SELECT_ALL}
            </label>
            <ul className="max-h-72 overflow-y-auto">{candidates.map(row)}</ul>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => void close()}
                disabled={phase === 'moving'}
                className="px-4 py-2 text-sm text-gray-800 dark:text-gray-200 border border-gray-300 dark:border-gray-600 rounded-md disabled:opacity-50"
              >
                {NOT_NOW}
              </button>
              <button
                type="button"
                onClick={() => void move()}
                disabled={phase !== 'choose' || ticked.size === 0}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-md disabled:opacity-50"
              >
                {phase === 'moving' ? MOVING : moveButton(ticked.size, AHP_WORDS)}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
