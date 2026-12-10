// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * A fake `firebase/auth` and `lib/firebase` for the ACCT26 tests. It keeps `fake.authUid` (fakeFirestore) in step with
 * the signed-in user, so the rules see who is asking. Nothing here signs anyone in anywhere real.
 *
 *   vi.mock('firebase/auth', async () => (await import('<path>/fakes/fakeAuth')).authModule);
 *   vi.mock('<path>/lib/firebase', async () => (await import('<path>/fakes/fakeAuth')).firebaseLibModule);
 */
import { currentFakeDb, fake, replaceFakeDb } from './fakeFirestore';

export interface FakeUser {
  uid: string;
  email: string;
  displayName: string;
  providerData: { providerId: string }[];
}

type Listener = (u: FakeUser | null) => void;

export const authState: {
  currentUser: FakeUser | null;
  listeners: Listener[];
  /** What the next signInWithPopup does: sign this user in, or reject with this code. */
  nextPopup: { user: FakeUser } | { code: string } | null;
  popups: { provider: string; params: Record<string, string> }[];
  signOuts: number;
} = { currentUser: null, listeners: [], nextPopup: null, popups: [], signOuts: 0 };

export function makeUser(uid: string, name = `Person ${uid}`): FakeUser {
  return { uid, email: `${uid}@example.edu`, displayName: name, providerData: [{ providerId: 'google.com' }] };
}

export function resetAuth(): void {
  authState.currentUser = null;
  authState.listeners = [];
  authState.nextPopup = null;
  authState.popups = [];
  authState.signOuts = 0;
  fake.authUid = null;
}

/** Firebase reports a user (a restore, another tab's sign-in, a change of person) or null (a sign-out elsewhere). */
export function emitAuth(u: FakeUser | null): void {
  authState.currentUser = u;
  fake.authUid = u ? u.uid : null;
  authState.listeners.slice().forEach((l) => l(u));
}

export const fakeAuthInstance = {
  get currentUser() {
    return authState.currentUser;
  },
};

class Provider {
  params: Record<string, string> = {};
  constructor(public providerId: string) {}
  setCustomParameters(p: Record<string, string>) {
    this.params = p;
  }
}

export const authModule = {
  onAuthStateChanged(_auth: unknown, cb: Listener) {
    authState.listeners.push(cb);
    return () => {
      authState.listeners = authState.listeners.filter((l) => l !== cb);
    };
  },
  async signInWithPopup(_auth: unknown, provider: Provider) {
    authState.popups.push({ provider: provider.providerId, params: provider.params });
    const next = authState.nextPopup;
    authState.nextPopup = null;
    if (!next) throw Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' });
    if ('code' in next) throw Object.assign(new Error(next.code), { code: next.code });
    emitAuth(next.user);
    return { user: next.user };
  },
  async signOut() {
    authState.signOuts++;
    emitAuth(null);
  },
  GoogleAuthProvider: class extends Provider {
    constructor() {
      super('google.com');
    }
  },
  OAuthProvider: Provider,
};

export const firebaseLibModule = {
  auth: fakeAuthInstance,
  /** The fake Firestore's current instance (v0.23.2): a sign-out ends it and starts another, as `lib/firebase` does. */
  getDb: () => currentFakeDb(),
  replaceFirestoreInstance: () => replaceFakeDb(),
  functions: null,
  isFirebaseAvailable: true,
  INVITE_CLAIM_SETTLED_EVENT: 'spert:invite-claim-settled',
};
