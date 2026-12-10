// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useCallback, useId, useRef } from 'react';
import { useAuth, type UnsentQuestion as Question } from '../../contexts/AuthContext';
import { useAccount } from '../../contexts/accountContextValue';
import { countable } from '../../account/upload';
import { AHP_WORDS } from '../../account/words';
import {
  ACCOUNT_SIGNED_IN_TITLE,
  ACCOUNT_SIGNED_OUT_TITLE,
  CLOSE,
  KEEP_AND_SIGN_OUT,
  UNSENT_LOST_ADDENDUM,
  MICROSOFT_NOTE,
  NO_FIREBASE_TEXT,
  REVIEW,
  SETUP_FAILED,
  SIGN_IN_WITH_GOOGLE,
  SIGN_IN_WITH_MICROSOFT,
  SIGN_OUT,
  SIGN_OUT_ANYWAY,
  SIGNING_IN,
  SIGNING_OUT,
  STAY_SIGNED_IN,
  UNSENT_PROMPT,
  accountFullName,
  accountSavedText,
  accountSignedOutText,
  candidatesText,
  chipFirstName,
  signInErrorMessage,
  signOutHint,
  type Provider,
} from '../../lib/spert-account';
import { GoogleLogo, MicrosoftLogo } from '../shell/AuthProviderLogos';
import Segments from './Segments';
import { useSignIn } from './useSignIn';
import { useDialog } from './useDialog';

const BRAND = '#0070f3';
const PANEL = 'relative bg-white dark:bg-gray-800 rounded-lg shadow-xl w-full max-w-md outline-none';
const TITLE = 'text-base font-semibold text-gray-900 dark:text-gray-100 outline-none';
const TEXT = 'text-sm text-gray-700 dark:text-gray-300';
const MUTED = 'text-xs text-gray-600 dark:text-gray-400';
const ERROR = 'p-3 rounded-md text-xs border bg-red-50 border-red-200 text-red-900 dark:bg-red-900/20 dark:border-red-800 dark:text-red-200';
const BTN_SECONDARY =
  'px-4 py-2 text-sm text-gray-800 dark:text-gray-200 border border-gray-300 dark:border-gray-600 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50';
const BTN_PRIMARY = 'px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-md disabled:opacity-50';

/**
 * I9's question (§8.1), when a sign-out by choice finds changes the account does not have. Labelled by its prompt. It
 * never offers to keep what it cannot keep, and names what it cannot (K8, D20).
 */
function UnsentQuestion({ question, onChoose }: { question: Question; onChoose: (c: 'stay' | 'keep' | 'anyway') => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const promptRef = useRef<HTMLParagraphElement>(null);
  const promptId = useId();
  const stay = useCallback(() => onChoose('stay'), [onChoose]);
  useDialog(ref, promptRef, stay);
  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/40" onClick={(e) => e.stopPropagation()}>
      <div ref={ref} role="alertdialog" aria-modal="true" aria-labelledby={promptId} className={`${PANEL} p-5 space-y-4`}>
        <p id={promptId} ref={promptRef} tabIndex={-1} className={`${TEXT} font-medium outline-none`}>
          {UNSENT_PROMPT}
        </p>
        {question.lost && <p className={TEXT}>{UNSENT_LOST_ADDENDUM}</p>}
        <div className="flex flex-col gap-2">
          <button type="button" onClick={stay} className={BTN_PRIMARY}>
            {STAY_SIGNED_IN}
          </button>
          {question.canKeep && (
            <button type="button" onClick={() => onChoose('keep')} className={BTN_SECONDARY}>
              {KEEP_AND_SIGN_OUT}
            </button>
          )}
          <button type="button" onClick={() => onChoose('anyway')} className={BTN_SECONDARY}>
            {SIGN_OUT_ANYWAY}
          </button>
        </div>
      </div>
    </div>
  );
}

function ProviderButton({
  provider,
  busy,
  disabled,
  onClick,
}: {
  provider: Provider;
  busy: Provider | null;
  disabled: boolean;
  onClick: () => void;
}) {
  const label = provider === 'google' ? SIGN_IN_WITH_GOOGLE : SIGN_IN_WITH_MICROSOFT;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy !== null}
      className="flex-1 basis-0 flex items-center justify-center gap-2 px-3 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-medium rounded-md disabled:opacity-50 disabled:cursor-not-allowed"
    >
      {provider === 'google' ? <GoogleLogo /> : <MicrosoftLogo />}
      {busy === provider ? SIGNING_IN : label}
    </button>
  );
}

/**
 * The Account dialog (ACCOUNT-CONTRACT §5): the chip's one dialog, in every app. No radios, no settings.
 * `role="dialog"`, `aria-modal`, labelled by its title, where focus starts; ×, Escape or the backdrop close it, and
 * focus returns to the chip. It stays open through a sign-in, switching to its signed-in view, unless the upload offer
 * opens.
 */
export default function AccountDialog() {
  const { status, user, firebaseAvailable, setupFailed, signOutByChoice, unsent: asking, resolveUnsent, signingOut } = useAuth();
  const { dialogOpen, closeAccountDialog, candidates, openUpload } = useAccount();
  const { error, busy, signIn } = useSignIn();
  const ref = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const signedIn = status === 'signedIn' && user !== null;
  // The focus key changes when the dialog opens and when it switches view, so focus starts on the title each time (§5).
  useDialog(ref, titleRef, closeAccountDialog, signingOut || busy !== null || asking !== null, `${dialogOpen}:${signedIn}`);

  if (!dialogOpen || status === 'restoring') return null;

  const handleSignOut = async () => {
    // 'asked': the question is the provider's (`unsent`), so a session that ends elsewhere meanwhile closes it (-01).
    if ((await signOutByChoice()) === 'done') closeAccountDialog();
  };

  const choose = async (c: 'stay' | 'keep' | 'anyway') => {
    await resolveUnsent(c);
    if (c !== 'stay') closeAccountDialog();
  };

  const counted = countable(candidates).length;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40"
      onClick={() => {
        if (!signingOut && busy === null && asking === null) closeAccountDialog();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-sf="account"
        onClick={(e) => e.stopPropagation()}
        className={`${PANEL} p-5 space-y-4`}
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} ref={titleRef} tabIndex={-1} className={TITLE}>
            {signedIn ? ACCOUNT_SIGNED_IN_TITLE : ACCOUNT_SIGNED_OUT_TITLE}
          </h2>
          <button
            type="button"
            onClick={closeAccountDialog}
            aria-label={CLOSE}
            className="text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200 text-xl leading-none"
          >
            ×
          </button>
        </div>

        {signedIn && user ? (
          <>
            <div className="flex items-center gap-3 rounded-lg bg-gray-50 dark:bg-gray-900 p-3">
              <span
                className="w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-white text-sm font-medium"
                style={{ backgroundColor: BRAND }}
                aria-hidden="true"
              >
                {(chipFirstName(user.displayName, user.email)[0] ?? '?').toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900 dark:text-gray-100 truncate">
                  {accountFullName(user.displayName, user.email)}
                </p>
                <p className={`${MUTED} truncate`}>{user.email}</p>
              </div>
            </div>
            <p className={TEXT}>{accountSavedText(AHP_WORDS)}</p>
            {candidates.length > 0 && (
              <p className={TEXT}>
                {counted > 0 && <>{candidatesText(counted, AHP_WORDS)} </>}
                <button type="button" onClick={openUpload} className="text-blue-700 dark:text-blue-300 underline">
                  {REVIEW}
                </button>
              </p>
            )}
            {setupFailed && (
              <div role="alert" className={ERROR}>
                <Segments value={signInErrorMessage(SETUP_FAILED, 'google', AHP_WORDS) ?? []} />
              </div>
            )}
            <div className="space-y-2">
              <button type="button" onClick={() => void handleSignOut()} disabled={signingOut} className={BTN_SECONDARY}>
                {signingOut ? SIGNING_OUT : SIGN_OUT}
              </button>
              <p className={MUTED}>
                <Segments value={signOutHint(AHP_WORDS)} />
              </p>
            </div>
          </>
        ) : (
          <>
            <p className={TEXT}>
              <Segments value={accountSignedOutText(AHP_WORDS)} />
            </p>
            <div className="flex gap-2">
              <ProviderButton provider="google" busy={busy} disabled={!firebaseAvailable} onClick={() => void signIn('google')} />
              <ProviderButton
                provider="microsoft"
                busy={busy}
                disabled={!firebaseAvailable}
                onClick={() => void signIn('microsoft')}
              />
            </div>
            <p className={MUTED}>{MICROSOFT_NOTE}</p>
            {!firebaseAvailable && <p className={MUTED}>{NO_FIREBASE_TEXT}</p>}
            {error && (
              <div role="alert" className={ERROR}>
                <Segments value={error} />
              </div>
            )}
          </>
        )}
      </div>
      {asking && <UnsentQuestion question={asking} onChoose={(c) => void choose(c)} />}
    </div>
  );
}
