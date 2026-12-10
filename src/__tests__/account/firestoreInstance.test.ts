// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 v0.23.2, contract §8 step 2 (P2): every sign-out ends the Firestore instance and starts another, and every
 * Firestore call reads the CURRENT instance at the moment of use (`getDb()`). Story Map's R7 measured why (M3: without
 * it, a person's unsent write is sent when they sign in again in this page) and what an ended instance does (M2: it
 * refuses every call). This repo's design review measured the third fact (-12): a read in flight at the end rejects
 * `aborted`.
 *
 * Two halves:
 *  - structural: `lib/firebase` exports no instance constant, and no source file imports one;
 *  - behaviour, through the rules-faithful fake: after a replacement, the adapter, the Terms read, the attribution read
 *    and the profile writes all reach the NEW instance, and the old one refuses.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);

import { getDoc, doc } from 'firebase/firestore';
import { currentFakeDb, fake, readDoc, resetFake, seedDoc, type FakeDb } from '../fakes/fakeFirestore';
import { getDb, replaceFirestoreInstance } from '../../lib/firebase';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { getExportAttribution, loadAccountAttribution } from '../../account/attribution';
import { writeSpertahpProfile } from '../../lib/profileWrites';
import { authState, makeUser, resetAuth } from '../fakes/fakeAuth';
import { seedAccountDecision } from './harness';

const SRC = join(process.cwd(), 'src');
function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}
/** The names each source file imports from `lib/firebase` (any relative spelling of it). */
function importsFromFirebaseLib(): { file: string; names: string[] }[] {
  const re = /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"](?:\.{1,2}\/)+(?:lib\/)?firebase['"]/g;
  return filesUnder(SRC)
    .filter((f) => /\.tsx?$/.test(f) && !f.includes('__tests__'))
    .flatMap((file) =>
      [...readFileSync(file, 'utf8').matchAll(re)].map((m) => ({
        file,
        names: (m[1] ?? '').split(',').map((n) => n.trim().replace(/^type\s+/, '').split(/\s+as\s+/)[0]!).filter(Boolean),
      })),
    );
}

describe('the Firestore instance is read at the moment of use (ACCT26 P2)', () => {
  it('lib/firebase exports getDb and replaceFirestoreInstance, and no instance constant', () => {
    const text = readFileSync(join(SRC, 'lib', 'firebase.ts'), 'utf8');
    expect(text).toMatch(/export function getDb\(\)/);
    expect(text).toMatch(/export async function replaceFirestoreInstance\(\)/);
    expect(text).not.toMatch(/export const db\b/);
  });

  it('no source file imports an instance constant from lib/firebase (must-find: getDb is imported by five)', () => {
    const imports = importsFromFirebaseLib();
    expect(imports.filter((i) => i.names.includes('db')).map((i) => i.file)).toEqual([]);
    expect(imports.filter((i) => i.names.includes('getDb')).length).toBeGreaterThanOrEqual(5);
  });
});

describe('after a replacement, every caller reaches the new instance; the old refuses', () => {
  beforeEach(() => {
    localStorage.clear();
    resetFake();
    resetAuth();
    authState.currentUser = makeUser('uid-a');
    fake.authUid = 'uid-a';
  });

  it('replaceFirestoreInstance starts a new instance and ends the old one', async () => {
    const before = getDb() as unknown as FakeDb;
    await replaceFirestoreInstance();
    const after = getDb() as unknown as FakeDb;
    expect(after).toBe(currentFakeDb());
    expect(after.n).toBeGreaterThan(before.n);
    expect(before.ended).toBe(true);
    await expect(getDoc(doc(before as never, 'users', 'uid-a'))).rejects.toMatchObject({ code: 'failed-precondition' });
  });

  it('the account adapter, made before the replacement, lists and writes through the new instance', async () => {
    seedAccountDecision('m1', 'Decision one', 'uid-a');
    const adapter = new FirestoreAdapter('uid-a');
    await replaceFirestoreInstance();
    fake.events = [];
    expect((await adapter.listModelsFromServer()).map((e) => e.modelId)).toEqual(['m1']);
    expect(fake.events).toEqual([`list spertahp_projects#${currentFakeDb().n}`]); // read through the CURRENT instance
    await adapter.updateModel('m1', { title: 'Renamed' });
    expect(readDoc('spertahp_projects/m1')?.['title']).toBe('Renamed');
  });

  it('the attribution read and the profile write reach the new instance', async () => {
    seedDoc('spertahp_settings/uid-a', { exportAttribution: { name: 'Ada', identifier: 'A-1' } });
    await replaceFirestoreInstance();
    await loadAccountAttribution('uid-a');
    expect(getExportAttribution()).toEqual({ name: 'Ada', identifier: 'A-1' });
    writeSpertahpProfile({ uid: 'uid-a', displayName: 'Ada', email: 'ADA@example.test', photoURL: null } as never);
    await Promise.resolve();
    expect(readDoc('spertahp_profiles/uid-a')?.['email']).toBe('ada@example.test');
  });

  it('a read in flight when the instance ends rejects aborted, as measured (design review -12)', async () => {
    fake.holdUsersReads = true;
    seedDoc('users/uid-a', { tosVersion: 'x' });
    const reading = getDoc(doc(getDb() as never, 'users', 'uid-a'));
    await Promise.resolve();
    await replaceFirestoreInstance();
    await expect(reading).rejects.toMatchObject({ code: 'aborted' });
  });
});
