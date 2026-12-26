// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut as firebaseSignOut, OAuthProvider, GoogleAuthProvider, type User } from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, getDb, isFirebaseAvailable, replaceFirestoreInstance } from '../lib/firebase';
import { claimPendingInvitationsAndNotify } from '../lib/claimPendingInvitations';
import { clearPendingInviteToken } from '../lib/captureInviteTokenFromUrl';
import { writeSpertahpProfile, writeSpertsuiteProfile } from '../lib/profileWrites';
import {
  TOS_VERSION,
  APP_ID,
  hasAcceptedCurrentTos,
  recordLocalAcceptance,
  setPendingAcceptanceWrite,
  pendingAcceptanceWriteFor,
  clearPendingAcceptanceWrite,
  clearLocalAcceptance,
  clearLocalConsent,
} from '../lib/consent';
import { runSignOutCleanup } from '../lib/signOutCleanupRegistry';
import { bumpSynthesisGeneration } from '../lib/synthesisGeneration';
import { hasHint, removeHint, runBootPhase, writeHint } from '../account/keys';
import {
  flushParticipants,
  goToCollection,
  holdPlan,
  resetPendingWrites,
  settlePendingWrites,
} from '../account/pendingWrites';
import { forgetTouched, mintHeldId, putHeld } from '../account/records';
import { SESSION_ENDED, currentSessionEnd, endSession, sessionGeneration, untilSessionEnds } from '../account/sessionEnd';
import { dropOrphanKeptRecords } from '../account/upload';
import { setCurrentUidSource } from '../account/session';
import { beginAccountAttribution, forgetAccountAttribution } from '../account/attribution';
import { AHP_WORDS } from '../account/words';
import { signedOutAnnouncement, type Provider } from '../lib/spert-account';
import TermsDialog from '../components/account/TermsDialog';

/*
 * Signing in and out (ACCT26: ACCOUNT-CONTRACT v5, §6, §8, §9; adopted in v0.23.0).
 *
 * Signing in means the account (D1): there is no storage mode. The page is in one of three states:
 *   - restoring: the hint says a session lives here; the frame is drawn, the body waits (I10), bounded at 8 s;
 *   - signedOut: this browser's decisions;
 *   - signedIn: the account's decisions, once settled (auth reported AND the Terms check finished).
 *
 * The Terms check passes without reading when this browser holds a current acceptance, or a pending acceptance write
 * for this account; otherwise it reads `users/{uid}`, and an unreachable read lets the person through (O8). It never
 * awaits a write: an interactive sign-in's acceptance record is written unawaited, and a failure is `spert/setup-failed`
 * ("Signed in, but your agreement to the Terms couldn't be recorded…"), never a sign-out (§6.3).
 *
 * Sign-outs (§8): by choice (the Account dialog; flush, up to 5 s, then I9's question), started by the app (a changed
 * Terms; a change of person, §6.2), and not started by this page (§8.3: another tab, a revoked token). A page-level
 * reason, recorded BEFORE Firebase is told, tells this page's own sign-out from §8.3, so it never fires on its own echo,
 * however many times Firebase reports it. Nothing in the browser store is ever deleted (I4).
 */

export type AccountStatus = 'restoring' | 'signedOut' | 'signedIn';
export type SignInResult = { ok: true } | { ok: false; code: string } | { cancelled: true };
export interface AccountNotice {
  kind: 'terms' | 'elsewhere';
  held: boolean;
  /** Something unsent could not be held: the notice adds "Some changes in this tab weren't saved." (D20, K8). */
  lost: boolean;
}
/** I9's question at a sign-out by choice (§8.1, K8): offer "Keep" only when something can be kept. */
export interface UnsentQuestion {
  canKeep: boolean;
  lost: boolean;
}

export interface AuthContextType {
  user: User | null;
  status: AccountStatus;
  /** `status === 'restoring'`. */
  loading: boolean;
  firebaseAvailable: boolean;
  restoreTimedOut: boolean;
  retryRestore: () => void;
  continueWithoutSigningIn: () => Promise<void>;
  /** The Terms gate, then the popup. Resolves when the popup settles. */
  requestSignIn: (provider: Provider) => Promise<SignInResult>;
  signingIn: Provider | null;
  setupFailed: boolean;
  clearSetupFailed: () => void;
  /** 'asked' when changes have not reached the account: `unsent` is the question (§8.1); the answer goes to resolveUnsent. */
  signOutByChoice: () => Promise<'done' | 'asked'>;
  /**
   * I9's question while it is open. A session that ends meanwhile (another tab, a revoked token, a change of person)
   * closes it: that sign-out was not this page's, so §8.3 (or §6.2) holds and says so (v0.23.2, blind PR review -01).
   */
  unsent: UnsentQuestion | null;
  resolveUnsent: (choice: 'stay' | 'keep' | 'anyway') => Promise<void>;
  signingOut: boolean;
  notice: AccountNotice | null;
  dismissNotice: () => void;
  /** For the polite live region after a sign-out by choice. */
  announcement: string;
  /** Rises at every interactive sign-in's settle, so the upload offer may open (§7.2). */
  interactiveSignIns: number;
  /**
   * The settle was this page's first, a restore (not interactive) of the session whose hint was present at load: D10's
   * tightening (§7.2, as Story Map's C2-07), so the first-visit offer opens for the session the boot phase found.
   */
  settledByRestoreWithHint: boolean;
}

export const AuthContext = createContext<AuthContextType | null>(null);

/** The restore wait's bound (§9.1): kept for v0.23.0; William measures it on production after the release (D15). */
export const RESTORE_TIMEOUT_MS = 8000;
/** The sign-out flush's bound (§8.1): the same. */
export const FLUSH_TIMEOUT_MS = 5000;

setCurrentUidSource(() => (auth ? (auth.currentUser?.uid ?? null) : undefined));

function nowMs(): number {
  return typeof performance !== 'undefined' ? performance.now() : 0;
}
/** When this page began, for the restore timing line (§9.1; no personal data in it). */
const PAGE_T0 = nowMs();

async function writeConsentRecord(user: User): Promise<void> {
  const db = getDb();
  if (!db) return;
  const userRef = doc(db, 'users', user.uid);
  const snap = await getDoc(userRef);
  const base = {
    acceptedAt: serverTimestamp(),
    tosVersion: TOS_VERSION,
    privacyPolicyVersion: TOS_VERSION,
    authProvider: user.providerData[0]?.providerId ?? 'unknown',
  };
  if (!snap.exists()) await setDoc(userRef, { ...base, appId: APP_ID });
  else if (snap.data()['tosVersion'] !== TOS_VERSION) await setDoc(userRef, base, { merge: true });
}

/**
 * 'current', or 'old': missing or outdated. A read that fails is 'unread': it lets the person through (O8), and so does a
 * read ended by a sign-out (`aborted`), but it says nothing about what they accepted. It stores nothing: the caller stores
 * the acceptance, only for 'current', and only while its session is current (C1).
 */
async function checkReturningUserConsent(user: User): Promise<'current' | 'old' | 'unread'> {
  const db = getDb();
  if (!db) return 'unread';
  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    return snap.exists() && snap.data()['tosVersion'] === TOS_VERSION ? 'current' : 'old';
  } catch (err) {
    console.error('Failed to check consent record:', (err as { code?: string }).code ?? 'unknown');
    return 'unread';
  }
}

function errCode(err: unknown): string {
  const c = (err as { code?: unknown } | null)?.code;
  return typeof c === 'string' ? c : 'unknown';
}

/**
 * Holds every decision with unsent changes for `uid` (I3, I9, D12, K8): each participant saves through its normal path
 * (a write the guard refuses stays unconfirmed), then each decision is kept, as the page last had it with its unsent
 * changes re-applied, under that account only. `lost` when something unsent could not be held.
 */
function holdUnsent(uid: string): { held: boolean; lost: boolean } {
  flushParticipants();
  const plan = holdPlan();
  for (const h of plan.holds) {
    const own = h.bundle.collaborators.find((c) => c.userId === uid);
    putHeld(uid, {
      heldId: mintHeldId(),
      sourceId: h.modelId,
      title: h.bundle.meta.title,
      shared: !own || own.role !== 'owner',
      heldAt: Date.now(),
      bundle: h.bundle,
    });
  }
  return { held: plan.holds.length > 0, lost: plan.lost };
}

/**
 * §8's shared steps, in Story Map's order (`account/session.ts`, v0.62.0), idempotent. First the session ends
 * (`sessionEnd.ts`): every locked step waiting on the network gives up, and a sign-in handler that started before now
 * stops after its read (C1); the page forgets what it saw touched while signed out (§7.2). Then: (1) listeners; (2) AHP
 * has no Connect AI; the pending writes are forgotten (callers hold first) and the Firestore instance is replaced (P2:
 * a write still queued for this person is never sent if they sign in again in this page), BEFORE steps 3-5, none of
 * which needs the old instance; (3) the account's data held in the page; (4) the hint and the acceptance; (5) `signOut`.
 */
async function sharedSteps(opts: { signOut: boolean; keepHintAndAcceptance?: boolean }): Promise<void> {
  endSession();
  forgetTouched();
  bumpSynthesisGeneration();
  goToCollection(); // closes the open decision: its listener stops (1), and the page is the collection screen (6)
  await runSignOutCleanup();
  resetPendingWrites();
  await replaceFirestoreInstance();
  forgetAccountAttribution(); // (3) AHP's only account data held in the page
  if (!opts.keepHintAndAcceptance) {
    removeHint(); // (4)
    clearLocalConsent();
  }
  if (opts.signOut && auth?.currentUser) await firebaseSignOut(auth); // (5)
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AccountStatus>(() => {
    runBootPhase();
    if (!isFirebaseAvailable || !auth) return 'signedOut';
    return hasHint() ? 'restoring' : 'signedOut';
  });
  const [user, setUser] = useState<User | null>(null);
  const [restoreTimedOut, setRestoreTimedOut] = useState(false);
  const [restoreAttempt, setRestoreAttempt] = useState(0);
  const [signingIn, setSigningIn] = useState<Provider | null>(null);
  const [setupFailed, setSetupFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [notice, setNotice] = useState<AccountNotice | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [interactiveSignIns, setInteractiveSignIns] = useState(0);
  const [settledByRestoreWithHint, setSettledByRestoreWithHint] = useState(false);
  /** The hint as this page found it at load (after the boot phase), and whether any settle has happened since. */
  const hintAtLoadRef = useRef(hasHint());
  const settledOnceRef = useRef(false);
  const [termsRequest, setTermsRequest] = useState<((accepted: boolean) => void) | null>(null);
  const [unsent, setUnsent] = useState<UnsentQuestion | null>(null);
  /** The person and the session the open question is about: its answer acts only while that session lasts (-01). */
  const askedRef = useRef<{ uid: string; gen: number } | null>(null);

  const statusRef = useRef(status);
  statusRef.current = status; // eslint-disable-line react-hooks/refs -- the auth handler reads the latest state
  /** The last user the auth callback saw: undefined before the first event, null after a null one. */
  const lastUserRef = useRef<User | null | undefined>(undefined);
  /** Why THIS page is ending the session (§8.1, §8.2), recorded before Firebase is told. */
  const reasonRef = useRef<'choice' | 'terms' | null>(null);
  const popupRef = useRef<Provider | null>(null);
  const popupConsumedRef = useRef(false);
  const pendingInteractiveUidRef = useRef<string | null>(null);
  const continuedWithoutRef = useRef(false);
  const chainRef = useRef<Promise<void>>(Promise.resolve());
  const loggedRestoreRef = useRef(false);

  const writeAcceptance = useCallback((u: User) => {
    setPendingAcceptanceWrite(u.uid);
    writeConsentRecord(u).then(
      () => {
        if (pendingAcceptanceWriteFor(u.uid)) clearPendingAcceptanceWrite();
      },
      (err: unknown) => {
        // §6.3: the rules let a person write their own record, so permission-denied here is a code fault.
        console.error('Consent record write failed:', errCode(err));
        setSetupFailed(true);
      },
    );
  }, []);

  const settleSignedOut = useCallback(() => {
    lastUserRef.current = null;
    setUser(null);
    setStatus('signedOut');
    setRestoreTimedOut(false);
  }, []);

  /** The session the question was about has ended: the question closes, and its answer can no longer act (-01). */
  const closeQuestion = useCallback(() => {
    askedRef.current = null;
    setUnsent(null);
    setSigningOut(false);
  }, []);

  /** A null event: §8.3 when this page saw a user and did not start the sign-out; §9.3 on a load never signed in. */
  const onNullEvent = useCallback(async (): Promise<void> => {
    const prev = lastUserRef.current;
    const reason = reasonRef.current;
    reasonRef.current = null;
    closeQuestion();
    if (prev && reason === null) {
      const h = holdUnsent(prev.uid);
      await sharedSteps({ signOut: false });
      setNotice({ kind: 'elsewhere', ...h });
    } else if (!prev) {
      // §9.3: what a session that ended while the page was closed left behind, and kept records whose copy is gone (P5).
      removeHint();
      clearLocalAcceptance();
      dropOrphanKeptRecords();
    }
    continuedWithoutRef.current = false;
    settleSignedOut();
  }, [settleSignedOut, closeQuestion]);

  /**
   * §6.2, a change of person: hold the first person's unsent changes for them, run steps 1-3, show the loading state.
   * Never step 4 (the hint and the acceptance now belong to the second person) and never step 5.
   */
  const onPersonChange = useCallback(async (prevUid: string): Promise<void> => {
    closeQuestion();
    holdUnsent(prevUid);
    clearPendingInviteToken();
    await sharedSteps({ signOut: false, keepHintAndAcceptance: true });
    setUser(null);
    setStatus('restoring');
  }, [closeQuestion]);

  /**
   * The Terms check (§9.1). 'signedOut' when it ended the session (§8.2). 'ended' when the session that started it ended
   * during its read (C1: the person chose "Continue without signing in", or a sign-out came from elsewhere): nothing is
   * stored and nothing settles. This is the handler's only await after `gen` is taken, so it is the one check site.
   */
  const termsCheck = useCallback(
    async (u: User, interactive: boolean, gen: number): Promise<'local' | 'read' | 'pending' | 'signedOut' | 'ended'> => {
      if (interactive) {
        recordLocalAcceptance();
        writeAcceptance(u);
        return 'local';
      }
      // K6: only a pending write for the current Terms version passes; an older one is neither a pass nor retried.
      if (pendingAcceptanceWriteFor(u.uid)) return 'pending';
      if (hasAcceptedCurrentTos()) return 'local';
      const record = await checkReturningUserConsent(u);
      if (sessionGeneration() !== gen) return 'ended';
      if (record !== 'old') {
        // O8: a record that could not be read is let through and checked again at the next load, so nothing is stored.
        if (record === 'current') recordLocalAcceptance();
        return 'read';
      }
      // §8.2: the Terms changed. Held where the session still allows; the notice says so.
      lastUserRef.current = u;
      reasonRef.current = 'terms';
      const h = holdUnsent(u.uid);
      await sharedSteps({ signOut: true });
      setNotice({ kind: 'terms', ...h });
      if (!auth?.currentUser) {
        reasonRef.current = null;
        settleSignedOut();
      }
      return 'signedOut';
    },
    [settleSignedOut, writeAcceptance],
  );

  const settleSignedIn = useCallback(
    (u: User, interactive: boolean, terms: 'local' | 'read' | 'pending'): void => {
      if (statusRef.current === 'signedOut') {
        // §6.2 steps 1 and 3: an open browser decision's pending save goes to the BROWSER store (I12), then the
        // collection screen. The adapter switches to the account's when the user is set below.
        flushParticipants();
        goToCollection();
      }
      resetPendingWrites();
      beginAccountAttribution(u.uid); // -02: the account's (empty, read-only) from the settle until its read succeeds
      writeHint();
      writeSpertahpProfile(u);
      writeSpertsuiteProfile(u);
      claimPendingInvitationsAndNotify(u);
      lastUserRef.current = u;
      setUser(u);
      setStatus('signedIn');
      setRestoreTimedOut(false);
      setSettledByRestoreWithHint(!interactive && hintAtLoadRef.current && !settledOnceRef.current);
      settledOnceRef.current = true;
      if (interactive) setInteractiveSignIns((n) => n + 1);
      else if (terms === 'pending') writeAcceptance(u);
      if (!loggedRestoreRef.current) {
        loggedRestoreRef.current = true;
        const ms = Math.round(nowMs() - PAGE_T0);
        console.info(`[spert-account] restore settled in ${ms} ms (hint: ${hasHint() ? 'yes' : 'no'}, terms: ${terms})`);
      }
    },
    [writeAcceptance],
  );

  const handleAuth = useCallback(
    async (u: User | null, interactive: boolean): Promise<void> => {
      if (!u) return onNullEvent();
      if (continuedWithoutRef.current && !interactive) {
        // "Continue without signing in" (§9.1): a restore that completes afterwards is ended, not shown.
        if (auth) await firebaseSignOut(auth);
        return;
      }
      continuedWithoutRef.current = false;
      const prev = lastUserRef.current;
      if (prev && prev.uid !== u.uid) await onPersonChange(prev.uid);
      // C1 (design review -02): taken AFTER the change of person, whose shared steps end the first person's session.
      const gen = sessionGeneration();
      const terms = await termsCheck(u, interactive, gen);
      if (terms !== 'signedOut' && terms !== 'ended') settleSignedIn(u, interactive, terms);
    },
    [onNullEvent, onPersonChange, termsCheck, settleSignedIn],
  );

  useEffect(() => {
    if (!auth) return;
    return onAuthStateChanged(auth, (u) => {
      const interactive =
        u !== null && (popupRef.current !== null || pendingInteractiveUidRef.current === u.uid);
      if (u && popupRef.current !== null) popupConsumedRef.current = true;
      pendingInteractiveUidRef.current = null;
      chainRef.current = chainRef.current.then(() => handleAuth(u, interactive)).catch((err: unknown) => {
        console.error('[spert-account] auth handling failed:', errCode(err));
      });
    });
  }, [handleAuth]);

  // §9.1: the wait with the hint is bounded.
  useEffect(() => {
    if (status !== 'restoring') return;
    const t = setTimeout(() => setRestoreTimedOut(true), RESTORE_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [status, restoreAttempt]);

  const retryRestore = useCallback(() => {
    setRestoreTimedOut(false);
    setRestoreAttempt((n) => n + 1);
  }, []);

  const popup = useCallback(async (provider: Provider): Promise<SignInResult> => {
    if (!auth) return { ok: false, code: 'auth/internal-error' };
    popupRef.current = provider;
    popupConsumedRef.current = false;
    setSigningIn(provider);
    try {
      const p =
        provider === 'google' ? new GoogleAuthProvider() : new OAuthProvider('microsoft.com');
      // §6.2: both providers show the account chooser, so a browser still signed in to someone else asks.
      p.setCustomParameters({ prompt: 'select_account' });
      const res = await signInWithPopup(auth, p);
      if (!popupConsumedRef.current) pendingInteractiveUidRef.current = res.user.uid;
      return { ok: true };
    } catch (err) {
      const code = errCode(err);
      console.info(`[spert-account] sign-in failed: ${code} (${provider})`);
      return { ok: false, code };
    } finally {
      popupRef.current = null;
      setSigningIn(null);
    }
  }, []);

  const requestSignIn = useCallback(
    async (provider: Provider): Promise<SignInResult> => {
      setSetupFailed(false);
      if (!hasAcceptedCurrentTos()) {
        const accepted = await new Promise<boolean>((resolve) => setTermsRequest(() => resolve));
        setTermsRequest(null);
        if (!accepted) return { cancelled: true };
        recordLocalAcceptance();
      }
      const r = await popup(provider);
      // D22 (§6.1): a popup that closes or fails signs no one in, so it forgets the Terms tick: whoever signs in next in
      // this tab is asked (v0.23.2, blind PR review -05).
      if (!('ok' in r && r.ok) && !auth?.currentUser) clearLocalAcceptance();
      return r;
    },
    [popup],
  );

  const completeSignOut = useCallback(
    async (keep: boolean, keepInvite: boolean, uid: string | null): Promise<void> => {
      if (keep && uid) holdUnsent(uid);
      if (!keepInvite) clearPendingInviteToken();
      reasonRef.current = 'choice';
      const hadSession = !!auth?.currentUser;
      await sharedSteps({ signOut: true });
      if (!hadSession) {
        reasonRef.current = null;
        settleSignedOut();
      }
      setSigningOut(false);
      setAnnouncement(signedOutAnnouncement(AHP_WORDS));
    },
    [settleSignedOut],
  );

  /**
   * §8.1. The person and the session are taken when the sign-out starts (-01; Story Map's `completeSignOut` reads the
   * uid the same way). The reason is NOT recorded during the flush or while the question is open: until this page tells
   * Firebase, a null event is a sign-out this page did not start (§8.3), which holds, runs the shared steps, says so,
   * and closes the question. `completeSignOut` records it just before `signOut`.
   */
  const signOutByChoice = useCallback(async (): Promise<'done' | 'asked'> => {
    const uid = lastUserRef.current?.uid ?? null;
    const gen = sessionGeneration();
    const ended = currentSessionEnd();
    setSigningOut(true);
    const t = nowMs();
    flushParticipants();
    const r = await untilSessionEnds(settlePendingWrites(FLUSH_TIMEOUT_MS), ended);
    const ms = Math.round(nowMs() - t);
    console.info(`[spert-account] flush settled in ${ms} ms (${r === SESSION_ENDED ? 'session ended' : r})`);
    if (r === SESSION_ENDED) return 'done'; // §8.3 or §6.2 ran meanwhile, and said so
    if (r !== 'ok') {
      setSigningOut(false);
      const plan = holdPlan();
      askedRef.current = uid ? { uid, gen } : null;
      setUnsent({ canKeep: plan.holds.length > 0, lost: plan.lost });
      return 'asked';
    }
    await completeSignOut(false, false, uid);
    return 'done';
  }, [completeSignOut]);

  const resolveUnsent = useCallback(
    async (choice: 'stay' | 'keep' | 'anyway'): Promise<void> => {
      const asked = askedRef.current;
      askedRef.current = null;
      setUnsent(null);
      // "Stay signed in" changes nothing; an answer to a question whose session has ended acts on nothing (-01).
      if (choice === 'stay' || !asked || asked.gen !== sessionGeneration()) return;
      setSigningOut(true);
      await completeSignOut(choice === 'keep', false, asked.uid);
    },
    [completeSignOut],
  );

  const continueWithoutSigningIn = useCallback(async (): Promise<void> => {
    // §9.1: a sign-out by choice that keeps the invite token.
    continuedWithoutRef.current = true;
    await completeSignOut(false, true, lastUserRef.current?.uid ?? null);
    settleSignedOut();
  }, [completeSignOut, settleSignedOut]);

  return (
    <AuthContext.Provider
      value={{
        user,
        status,
        loading: status === 'restoring',
        firebaseAvailable: isFirebaseAvailable,
        restoreTimedOut,
        retryRestore,
        continueWithoutSigningIn,
        requestSignIn,
        signingIn,
        setupFailed,
        clearSetupFailed: () => setSetupFailed(false),
        signOutByChoice,
        unsent,
        resolveUnsent,
        signingOut,
        notice,
        dismissNotice: () => setNotice(null),
        announcement,
        interactiveSignIns,
        settledByRestoreWithHint,
      }}
    >
      {children}
      {termsRequest && <TermsDialog onAccept={() => termsRequest(true)} onCancel={() => termsRequest(false)} />}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
