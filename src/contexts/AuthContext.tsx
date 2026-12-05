// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  OAuthProvider,
  GoogleAuthProvider,
  type User,
} from 'firebase/auth';
import { doc, getDoc, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db, isFirebaseAvailable } from '../lib/firebase';
import { claimPendingInvitationsAndNotify } from '../lib/claimPendingInvitations';
import { clearPendingInviteToken } from '../lib/captureInviteTokenFromUrl';
import { writeSpertahpProfile, writeSpertsuiteProfile } from '../lib/profileWrites';
import {
  TOS_VERSION,
  APP_ID,
  hasAcceptedCurrentTos,
  recordLocalAcceptance,
  setWritePending,
  clearWritePending,
  consumeWritePending,
  peekWritePending,
  clearLocalConsent,
} from '../lib/consent';
import { performSignOutWithCleanup } from '../lib/performSignOutWithCleanup';
import ConsentModal from '../components/shell/ConsentModal';

export interface AuthContextType {
  user: User | null;
  loading: boolean;
  firebaseAvailable: boolean;
  signInError: string | null;
  clearSignInError: () => void;
  signInWithMicrosoft: () => Promise<void>;
  signInWithGoogle: () => Promise<void>;
  signOut: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextType | null>(null);

/**
 * Write or update the consent record at users/{uid} in Firestore.
 * Throws on Firestore failure so the caller can keep TOS_WRITE_PENDING
 * set and surface an error to the user (A7 fix).
 *
 * Three cases:
 *  (a) New user → full setDoc with appId
 *  (b) Existing user, outdated tosVersion → merge update WITHOUT appId
 *  (c) Existing user, current version → no write
 */
async function writeConsentRecord(user: User): Promise<void> {
  if (!db) return;
  const userRef = doc(db, 'users', user.uid);
  const snap = await getDoc(userRef);

  if (!snap.exists()) {
    await setDoc(userRef, {
      acceptedAt: serverTimestamp(),
      tosVersion: TOS_VERSION,
      privacyPolicyVersion: TOS_VERSION,
      appId: APP_ID,
      authProvider: user.providerData[0]?.providerId ?? 'unknown',
    });
  } else {
    const data = snap.data();
    if (data['tosVersion'] !== TOS_VERSION) {
      await setDoc(
        userRef,
        {
          acceptedAt: serverTimestamp(),
          tosVersion: TOS_VERSION,
          privacyPolicyVersion: TOS_VERSION,
          authProvider: user.providerData[0]?.providerId ?? 'unknown',
        },
        { merge: true },
      );
    }
  }
}

/**
 * Verify a returning user's stored consent matches the current TOS_VERSION.
 * Returns true if accepted (current), false if missing or outdated.
 * On Firestore error, returns true (non-blocking — let the user through).
 */
async function checkReturningUserConsent(user: User): Promise<boolean> {
  if (!db) return true;
  try {
    const userRef = doc(db, 'users', user.uid);
    const snap = await getDoc(userRef);
    if (!snap.exists() || snap.data()['tosVersion'] !== TOS_VERSION) {
      return false;
    }
    recordLocalAcceptance();
    return true;
  } catch (err) {
    console.error('Failed to check consent record:', (err as { code?: string }).code ?? 'unknown');
    return true;
  }
}

/**
 * Write or update the per-app and suite-wide profile documents, which other members' screens read by uid for this
 * person's name and email. Background-writes — see src/lib/profileWrites.ts. Both writes are fire-and-forget and use
 * { merge: true }; failures are logged.
 */
function writeUserProfile(user: User): void {
  writeSpertahpProfile(user);
  writeSpertsuiteProfile(user);
}

/**
 * Path 3, a null auth event. The full cleanup runs only after AuthProvider has seen a user (`hadUser`, from its
 * lastUserRef): a revoked session, or the second event of a sign-out. A signed-out load's startup null clears only the
 * consent cache (v0.21.5, R12(b)). Never throws, so the caller's setUser(null) and setLoading(false) always run.
 */
async function handleNullAuthEvent(hadUser: boolean): Promise<void> {
  try {
    if (hadUser) {
      await performSignOutWithCleanup();
    } else {
      clearLocalConsent();
    }
  } catch (err) {
    console.error('[AuthContext] sign-out cleanup failed:', (err as { code?: string }).code ?? 'unknown');
  }
}

// The invitation claim (claimPendingInvitationsAndNotify) lives in src/lib/claimPendingInvitations.ts since v0.21.3
// (WI-3): this file must export nothing new, or react-refresh/only-export-components adds a lint problem. It is still
// called at the three sites below, before setUser; it never throws synchronously.

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(isFirebaseAvailable);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [pendingProvider, setPendingProvider] = useState<'google' | 'microsoft' | null>(null);
  // The last user this provider's onAuthStateChanged callback saw: undefined before the first event, null after a null
  // one. StrictMode's mount, cleanup and remount finish before Firebase delivers its first event, which it does
  // asynchronously, so the one live subscription still finds it undefined.
  const lastUserRef = useRef<User | null | undefined>(undefined);

  const clearSignInError = useCallback(() => setSignInError(null), []);

  useEffect(() => {
    if (!auth) return;

    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        // Path 3: the full cleanup runs only after this provider has seen a user (lastUserRef); a signed-out load's
        // startup null clears only the consent cache (v0.21.5, R12(b)). See handleNullAuthEvent.
        //
        // DOUBLE-CLEANUP NOTE: a sign-out runs performSignOutWithCleanup, and its own null event then runs it again
        // here, so every step and every registerSignOutCleanup callback must stay idempotent.
        const hadUser = lastUserRef.current != null;
        lastUserRef.current = null;
        await handleNullAuthEvent(hadUser);
        setUser(null);
        setLoading(false);
        return;
      }
      lastUserRef.current = firebaseUser;

      // A7: peek only — do not consume the flag until the Firestore
      // consent write has succeeded.
      const isPendingWrite = peekWritePending();

      if (isPendingWrite) {
        // Branch A: user just accepted consent and signed in
        try {
          await writeConsentRecord(firebaseUser);
        } catch (err) {
          console.error('Consent record write failed:', (err as { code?: string }).code ?? 'unknown');
          setSignInError('Could not finalize cloud access — please try signing in again.');
          await performSignOutWithCleanup();
          setLoading(false);
          return;
        }
        consumeWritePending();
        writeUserProfile(firebaseUser);
        claimPendingInvitationsAndNotify(firebaseUser);
        recordLocalAcceptance();
        setUser(firebaseUser);
        setLoading(false);
      } else {
        // Branch B: returning user (existing session on app load)
        if (hasAcceptedCurrentTos()) {
          // Fast path: local cache matches current version
          writeUserProfile(firebaseUser);
          claimPendingInvitationsAndNotify(firebaseUser);
          setUser(firebaseUser);
          setLoading(false);
        } else {
          // Need to verify with Firestore
          const isValid = await checkReturningUserConsent(firebaseUser);
          if (isValid) {
            writeUserProfile(firebaseUser);
            claimPendingInvitationsAndNotify(firebaseUser);
            setUser(firebaseUser);
            setLoading(false);
          } else {
            // Version mismatch or no record — sign out and force re-consent
            await performSignOutWithCleanup();
            setLoading(false);
          }
        }
      }
    });

    return unsubscribe;
  }, []);

  const initiateSignIn = useCallback(async (provider: 'google' | 'microsoft'): Promise<void> => {
    if (!auth) return;

    try {
      // D1: set pending-write flag INSIDE the try so any pre-popup throw
      // can be cleaned up by the catch block below.
      setWritePending();

      if (provider === 'google') {
        const googleProvider = new GoogleAuthProvider();
        await signInWithPopup(auth, googleProvider);
      } else {
        const msProvider = new OAuthProvider('microsoft.com');
        msProvider.setCustomParameters({ prompt: 'select_account' });
        await signInWithPopup(auth, msProvider);
      }
      // onAuthStateChanged handles the rest (Branch A)
    } catch (err) {
      const error = err as { code?: string };
      // Prevent a stale pending flag from contaminating the next auth event.
      clearWritePending();
      if (
        error.code === 'auth/popup-closed-by-user' ||
        error.code === 'auth/cancelled-popup-request'
      ) {
        // User dismissed or double-clicked — silent return.
        return;
      }
      if (error.code === 'auth/popup-blocked') {
        setSignInError(
          'Sign-in was blocked by your browser. Please allow popups for this site and try again.',
        );
        throw err;
      }
      if (error.code === 'auth/account-exists-with-different-credential') {
        setSignInError(
          'An account with this email already exists using a different sign-in method. Please use the other provider (Google or Microsoft) — whichever you signed in with the first time.',
        );
        return;
      }
      console.error('Sign-in error:', error.code ?? 'unknown');
      // Re-throw so StorageSection can surface the error to the user
      throw err;
    }
  }, []);

  const handleSignInRequest = useCallback(
    async (provider: 'google' | 'microsoft'): Promise<void> => {
      if (hasAcceptedCurrentTos()) {
        // Already accepted — go straight to auth
        await initiateSignIn(provider);
      } else {
        // Need consent first — show modal, defer auth until accepted
        setPendingProvider(provider);
        setShowConsentModal(true);
      }
    },
    [initiateSignIn],
  );

  const handleConsentAccept = useCallback(() => {
    recordLocalAcceptance();
    setShowConsentModal(false);
    if (pendingProvider) {
      void initiateSignIn(pendingProvider);
      setPendingProvider(null);
    }
  }, [pendingProvider, initiateSignIn]);

  const handleConsentCancel = useCallback(() => {
    setShowConsentModal(false);
    setPendingProvider(null);
  }, []);

  // User-initiated sign-out (path 1), which the Settings page's Sign out button (StorageSection) uses since v0.21.5. It
  // drops the pending invite token (WI-3 ruling R12), so the next person on this tab inherits no invitation;
  // performSignOutWithCleanup keeps it, because it also runs after a revoked session or a failed consent write.
  // It deletes every decision stored on this browser in cloud mode ('all'): Settings warns first and names any that are
  // not in the cloud (v0.21.6, A-01 E, decision 11). The involuntary paths above keep those (the cleanup's default).
  const handleSignOut = useCallback(async (): Promise<void> => {
    clearPendingInviteToken();
    await performSignOutWithCleanup({ localModels: 'all' });
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        firebaseAvailable: isFirebaseAvailable,
        signInError,
        clearSignInError,
        signInWithMicrosoft: () => handleSignInRequest('microsoft'),
        signInWithGoogle: () => handleSignInRequest('google'),
        signOut: handleSignOut,
      }}
    >
      {children}
      {showConsentModal && (
        <ConsentModal onAccept={handleConsentAccept} onCancel={handleConsentCancel} />
      )}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}

/**
 * Extracts the first name from a user's displayName, handling Microsoft's
 * "Last, First" format. Per ARCHITECTURE.md §22.3.
 */
export function getFirstName(user: User | null): string {
  if (!user) return '';
  const name = user.displayName || user.email || '';
  // Microsoft "Last, First Middle" → take the part after the comma, then first token
  const afterComma = name.includes(',') ? (name.split(',')[1]?.trim() ?? name) : name;
  return afterComma.split(/\s+/)[0] || afterComma;
}
