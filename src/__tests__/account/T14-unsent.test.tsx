// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26 T14, I9 and D12 (§8.1): a sign-out by choice whose write never lands asks, at 5 s, with three choices. "Keep
 * them in this browser and sign out" holds the changes for THAT account only. At its next sign-in they are candidates
 * ("Unsent changes to ‹name›"), never sent until ticked, and then as a NEW decision; the decision they came from is never
 * written. Another account never sees them. (The change of person's hold is T6's.)
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { decisionOrSettingsWrites, flush, freshPage, makeUser, mountApp, openTile, seedAccountDecision, seedAcceptance, seedAdopted, signInInteractive, signOutViaDialog, uploadDialog } from './harness';
import { fake, readDoc } from '../fakes/fakeFirestore';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

describe('T14: unsent changes are kept for their account', () => {
  it('asks, holds for ana, offers them back to ana only, and moves them as a new decision when ticked', async () => {
    seedAdopted('cloud');
    seedAccountDecision('acct-1', 'Plan', 'ana');
    seedAcceptance('ana');
    seedAcceptance('ben');
    mountApp();
    await flush();
    await signInInteractive(makeUser('ana'));
    await openTile('Plan');
    fake.writes = 'hang';
    const title = screen.getByLabelText('Title');
    fireEvent.focus(title);
    fireEvent.change(title, { target: { value: 'Plan, unsent' } });
    fireEvent.blur(title);
    const original = readDoc('spertahp_projects/acct-1');

    await signOutViaDialog('Keep them in this browser and sign out');
    const held = Object.keys(localStorage).filter((k) => k.startsWith('ahp/acct/held/'));
    expect(held).toHaveLength(1);
    expect(held[0]!.startsWith('ahp/acct/held/ana/')).toBe(true);

    fake.writes = 'ok';
    fake.log = [];
    await signInInteractive(makeUser('ben'));
    expect(screen.queryByText('Unsent changes to Plan, unsent')).toBeNull();
    await signOutViaDialog();

    await signInInteractive(makeUser('ana'));
    expect(decisionOrSettingsWrites()).toEqual([]);
    const d = uploadDialog()!; // held for this account: the offer opens by itself (§7.2)
    const row = within(d).getByRole('checkbox', { name: /Unsent changes to Plan, unsent/ }) as HTMLInputElement;
    expect(row.checked).toBe(false);
    fireEvent.click(row);
    await act(async () => fireEvent.click(within(d).getByRole('button', { name: 'Move 1 decision' })));
    await flush();
    const created = decisionOrSettingsWrites().filter((l) => l.startsWith('set spertahp_projects/'));
    expect(created).toHaveLength(1);
    expect(created[0]).not.toBe('set spertahp_projects/acct-1');
    expect(readDoc(created[0]!.replace('set ', ''))?.['title']).toBe('Plan, unsent');
    expect(readDoc('spertahp_projects/acct-1')).toEqual(original);
  }, 30000);
});
