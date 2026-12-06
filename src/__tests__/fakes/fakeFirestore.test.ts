// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * The fake's control (ACCT26 T4): it refuses a `get` of a missing project exactly as it refuses another account's, and
 * it refuses a create that names anyone but its creator. A fake that failed either would make T4 prove nothing.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { fake, firestoreModule as fs, resetFake, seedDoc } from './fakeFirestore';

const ref = (id: string) => fs.doc(null, 'spertahp_projects', id);

beforeEach(() => {
  resetFake();
  fake.authUid = 'me';
});

describe('fakeFirestore enforces the AHP rules the upload depends on', () => {
  it('refuses a get of a missing project with permission-denied', async () => {
    await expect(fs.getDoc(ref('nope'))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it("refuses a get of another account's project the same way", async () => {
    seedDoc('spertahp_projects/theirs', { owner: 'them', members: { them: 'owner' } });
    await expect(fs.getDoc(ref('theirs'))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('answers a get of a project this account is a member of', async () => {
    seedDoc('spertahp_projects/mine', { owner: 'me', members: { me: 'owner' } });
    expect((await fs.getDoc(ref('mine'))).exists()).toBe(true);
  });

  it('refuses a create naming another member, and allows one naming only its creator', async () => {
    await expect(fs.setDoc(ref('a'), { owner: 'me', members: { me: 'owner', x: 'editor' } })).rejects.toMatchObject({
      code: 'permission-denied',
    });
    await fs.setDoc(ref('b'), { owner: 'me', members: { me: 'owner' } });
    expect(fake.log).toEqual(['set spertahp_projects/b']);
  });

  it("allows settings and the acceptance record only on the person's own document", async () => {
    await fs.setDoc(fs.doc(null, 'spertahp_settings', 'me'), { exportAttribution: { name: 'A', identifier: '' } });
    await expect(fs.setDoc(fs.doc(null, 'spertahp_settings', 'you'), {})).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(fs.getDoc(fs.doc(null, 'users', 'you'))).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('offline: a server read rejects, while getDocs answers from the empty memory cache', async () => {
    seedDoc('spertahp_projects/mine', { owner: 'me', members: { me: 'owner' } });
    fake.offline = true;
    const q = fs.query(fs.collection(null, 'spertahp_projects'), fs.where('members.me', 'in', ['owner']));
    await expect(fs.getDocsFromServer(q)).rejects.toMatchObject({ code: 'unavailable' });
    expect((await fs.getDocs(q)).size).toBe(0);
  });
});
