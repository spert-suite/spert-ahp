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

import { chip, decisionOrSettingsWrites, emitAuth, flush, freshPage, makeUser, mountApp, openTile, seedAccountDecision, seedAcceptance, seedAdopted, seedBrowserDecision, signInInteractive, signOutViaDialog, uploadDialog } from './harness';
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

describe('T14 (v0.23.2): K8 through the app', () => {
  async function signedInWithPlan(): Promise<void> {
    seedAdopted('cloud');
    seedAccountDecision('acct-1', 'Plan', 'ana');
    seedAcceptance('ana');
    mountApp();
    await flush();
    await signInInteractive(makeUser('ana'));
  }

  it('only a write that cannot be held is pending: the question offers no "Keep", and says what was not saved', async () => {
    await signedInWithPlan();
    vi.stubGlobal('confirm', () => true);
    fake.writes = 'hang';
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete decision: Plan' })));
    await flush();
    fireEvent.click(chip());
    await act(async () => fireEvent.click(within(document.querySelector('[data-sf="account"]') as HTMLElement).getByRole('button', { name: 'Sign out' })));
    const q = await screen.findByRole('alertdialog', {}, { timeout: 8000 });
    expect(within(q).queryByRole('button', { name: 'Keep them in this browser and sign out' })).toBeNull();
    expect(within(q).getByRole('button', { name: 'Stay signed in' })).toBeTruthy();
    expect(within(q).getByRole('button', { name: 'Sign out anyway' })).toBeTruthy();
    expect(q.textContent).toContain("Some changes in this tab weren't saved.");
  }, 12000);

  it('-03: a sign-out elsewhere during a move holds nothing, and the next sign-in makes one account decision', async () => {
    seedAdopted('cloud');
    seedAcceptance('ana');
    await seedBrowserDecision('Laptop');
    mountApp();
    await flush();
    await signInInteractive(makeUser('ana'));
    fireEvent.click(within(document.querySelector('[data-account-notice="candidates"]') as HTMLElement).getByRole('button', { name: 'Review…' }));
    await flush();
    const d = uploadDialog()!;
    fireEvent.click(within(d).getByRole('checkbox', { name: /Laptop/ }));
    fake.writes = 'hang';
    await act(async () => fireEvent.click(within(d).getByRole('button', { name: 'Move 1 decision' })));
    await flush();
    await act(async () => emitAuth(null)); // another tab signed out (§8.3)
    await flush();
    expect(Object.keys(localStorage).filter((k) => k.startsWith('ahp/acct/held/'))).toEqual([]);
    fake.writes = 'ok';
    await signInInteractive(makeUser('ana'));
    await flush();
    const owned = [...fake.docs.keys()].filter((k) => k.startsWith('spertahp_projects/') && readDoc(k)?.['owner'] === 'ana');
    expect(owned).toHaveLength(1);
    expect(screen.queryByText(/Unsent changes to/)).toBeNull();
  });

  it('the Export Attribution pause is flushed and awaited by a sign-out by choice (it is a flush participant)', async () => {
    await signedInWithPlan();
    fireEvent.keyDown(document, { key: 'Escape' });
    fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Settings' }));
    await flush();
    fake.log = [];
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ana Ruiz' } });
    await signOutViaDialog();
    expect(fake.log).toContain('set spertahp_settings/ana');
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });
});

describe('T14 (v0.23.2): the upload dialog never outlives its session (-03, Story Map probe 3)', () => {
  it('a result screen showing at a sign-out elsewhere is gone at the next opening', async () => {
    seedAdopted('cloud');
    seedAcceptance('ana');
    await seedBrowserDecision('Laptop');
    await seedBrowserDecision('Vendor');
    mountApp();
    await flush();
    await signInInteractive(makeUser('ana'));
    const line = () => document.querySelector('[data-account-notice="candidates"]') as HTMLElement;
    fireEvent.click(within(line()).getByRole('button', { name: 'Review…' }));
    await flush();
    fireEvent.click(within(uploadDialog()!).getByRole('checkbox', { name: /Laptop/ }));
    await act(async () => fireEvent.click(within(uploadDialog()!).getByRole('button', { name: 'Move 1 decision' })));
    await flush();
    expect(uploadDialog()?.textContent).toContain('Moved 1 decision');
    await act(async () => emitAuth(null)); // signed out elsewhere, with the result screen up
    await flush();
    await signInInteractive(makeUser('ana'));
    await flush();
    fireEvent.click(within(line()).getByRole('button', { name: 'Review…' }));
    await flush();
    expect(uploadDialog()?.textContent).not.toContain('Moved 1 decision');
    expect(within(uploadDialog()!).getByRole('button', { name: 'Not now' })).toBeTruthy();
  });
});
