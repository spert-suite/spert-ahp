// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * ACCT26, D15a: Export Attribution is the account's while signed in (spertahp_settings/{uid}) and the browser's own
 * while signed out, and nothing is copied between them: an edit signed in reaches the account and not localStorage;
 * signed out the browser's value shows; after sign-out the account's value is nowhere in browser storage.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, screen, within } from '@testing-library/react';

vi.mock('firebase/firestore', async () => (await import('../fakes/fakeFirestore')).firestoreModule);
vi.mock('firebase/auth', async () => (await import('../fakes/fakeAuth')).authModule);
vi.mock('../../lib/firebase', async () => (await import('../fakes/fakeAuth')).firebaseLibModule);
vi.mock('../../lib/callables', async () => (await import('../fakes/fakeCallables')).callablesModule);

import { flush, freshPage, makeUser, mountApp, seedAcceptance, seedAdopted, signInInteractive, signOutViaDialog, snapshotStorage } from './harness';
import { fake, readDoc, seedDoc } from '../fakes/fakeFirestore';
import { forgetAccountAttribution, getExportAttribution, isAttributionEditable, loadAccountAttribution, setExportAttribution } from '../../account/attribution';

beforeEach(freshPage);
afterEach(() => vi.unstubAllGlobals());

const BROWSER = { name: 'Browser Person', identifier: 'B-1' };
const nameField = () => screen.getByLabelText('Name') as HTMLInputElement;

async function goToSettings(): Promise<void> {
  fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Settings' }));
  await flush();
}

describe('Export Attribution follows the account while signed in (D15a)', () => {
  it('signed in: an edit reaches the account document, not localStorage; signed out: the browser’s shows; none left', async () => {
    seedAdopted('local');
    localStorage.setItem('ahp/exportAttribution', JSON.stringify(BROWSER));
    seedAcceptance('ana');
    mountApp();
    await flush();
    await goToSettings();
    expect(nameField().value).toBe('Browser Person');

    await signInInteractive(makeUser('ana'));
    fireEvent.keyDown(document, { key: 'Escape' });
    await goToSettings();
    expect(nameField().value).toBe(''); // the account starts with none: nothing was copied in (I12)
    fireEvent.change(nameField(), { target: { value: 'Account Person' } });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 700));
    });
    expect(readDoc('spertahp_settings/ana')?.['exportAttribution']).toEqual({ name: 'Account Person', identifier: '' });
    expect(JSON.parse(localStorage.getItem('ahp/exportAttribution')!)).toEqual(BROWSER);

    await signOutViaDialog();
    await goToSettings();
    expect(nameField().value).toBe('Browser Person');
    expect(JSON.stringify(snapshotStorage())).not.toContain('Account Person');
  });
});

describe('Export Attribution is read once per account, and never overwritten before it is read (v0.23.2, -06)', () => {
  afterEach(() => vi.useRealTimers());

  it('while the account is unreachable mid-session, the 15 s retries leave the field’s value alone and write nothing', async () => {
    seedAdopted('cloud');
    seedAcceptance('ana');
    seedDoc('spertahp_settings/ana', { exportAttribution: { name: 'Ana Ruiz', identifier: 'S1' } });
    mountApp();
    await flush();
    await signInInteractive(makeUser('ana'));
    fireEvent.keyDown(document, { key: 'Escape' });
    await goToSettings();
    expect(nameField().value).toBe('Ana Ruiz');
    fake.offline = true;
    fake.log = [];
    fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: 'Decisions' }));
    await flush();
    expect(document.querySelector('[data-account-body="unreachable"]')).not.toBeNull();
    await goToSettings();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_100); // R3's retry, while still offline
      await vi.advanceTimersByTimeAsync(15_100);
    });
    expect(nameField().value).toBe('Ana Ruiz');
    expect(fake.log.filter((l) => l.includes('spertahp_settings'))).toEqual([]);
  });

  it('before the account’s value has been read, a change writes nothing and the value stays as it was', async () => {
    forgetAccountAttribution(); // a fresh session (the module keeps an account's value until its sign-out)
    fake.authUid = 'ana';
    fake.offline = true;
    await loadAccountAttribution('ana'); // the read fails
    expect(isAttributionEditable()).toBe(false);
    setExportAttribution({ name: 'Typed too early', identifier: '' });
    expect(getExportAttribution()).toEqual({ name: '', identifier: '' });
    fake.offline = false;
    await loadAccountAttribution('ana');
    expect(isAttributionEditable()).toBe(true);
    forgetAccountAttribution();
  });
});
