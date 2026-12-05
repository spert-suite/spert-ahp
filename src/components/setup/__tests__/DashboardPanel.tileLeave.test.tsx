// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.21.8 (A-01 tile Leave): the tile's Leave reaches the EXISTING Leave flow.
 *  - the confirm is LeaveDecision's alertdialog and wording, as a modal outside the tile;
 *  - the write is useAHP's leaveModel, given the tile's id; the cloud delete is never called;
 *  - success: "You left “‹name›”." (App's notice, through onLeft), the list reloads, and focus is left as after a tile
 *    Delete (the button is gone, so on the page's body);
 *  - refusal: the suite's reason table, shown (role="alert") until the next Leave begins; focus back on the tile's Leave;
 *  - Cancel and Escape: nothing written, focus back on the tile's Leave.
 * The notice's owner is mirrored here as App holds it (leftNotice state, set by onLeft); App's own wiring is pinned by
 * src/__tests__/leave-tile-app.test.tsx.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { useState, type ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { AuthContext } from '../../../contexts/AuthContext';
import { StorageContext } from '../../../contexts/StorageContext';
import DashboardPanel from '../DashboardPanel';
import { leftNotice as leftNoticeText } from '../../../lib/leaveDecision';
import type { ModelIndexEntry, UseAHPReturn } from '../../../types/ahp';

const ME = 'me';
const SHARED: ModelIndexEntry = { modelId: 'm-shared', title: 'Pick a vendor', status: 'open', createdAt: 1, order: 0, role: 'editor', owner: 'them' };
const MINE: ModelIndexEntry = { modelId: 'm-mine', title: 'My own', status: 'open', createdAt: 2, order: 1, role: 'owner', owner: ME };

let consoleError: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  consoleError.mockRestore();
});

function setup(leave: (id: string) => Promise<void> = async () => {}) {
  let left = false;
  const storage = {
    listModels: vi.fn(async () => (left ? [MINE] : [SHARED, MINE])),
    reorderModels: vi.fn(async () => {}),
    deleteModel: vi.fn(async () => {}),
  };
  const leaveModel = vi.fn(async (id?: string) => {
    await leave(id!);
    left = true;
  });
  const loadModel = vi.fn(async () => {});
  const ahpState = { storage, loadModel, createModel: vi.fn(async () => {}), leaveModel } as unknown as UseAHPReturn;
  const auth = { user: { uid: ME }, loading: false, firebaseAvailable: true };
  const storageCtx = { adapter: storage, mode: 'cloud', isCloudAvailable: true, cloudDataLoaded: true, setCloudDataLoaded: () => {} };
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AuthContext.Provider value={auth as never}>
        <StorageContext.Provider value={storageCtx as never}>{children}</StorageContext.Provider>
      </AuthContext.Provider>
    );
  }
  // App's notice, as App holds it.
  function Host() {
    const [notice, setNotice] = useState<string | null>(null);
    return (
      <DashboardPanel
        ahpState={ahpState}
        userId={ME}
        onDecisionOpened={() => {}}
        leftNotice={notice}
        onLeft={(name) => setNotice(leftNoticeText(name))}
      />
    );
  }
  render(<Host />, { wrapper: Wrapper });
  return { storage, leaveModel, loadModel };
}

const tileLeave = () => screen.getByRole('button', { name: 'Leave decision: Pick a vendor' });
const dialog = () => screen.queryByRole('alertdialog');
const dialogButton = (name: string) => within(dialog()!).getByRole('button', { name });

async function openConfirm() {
  fireEvent.click(await screen.findByRole('button', { name: 'Leave decision: Pick a vendor' }));
  expect(dialog()).not.toBeNull();
}

describe('the confirm', () => {
  it('is LeaveDecision’s alertdialog and wording, modal, and opening it neither writes nor opens the decision', async () => {
    const f = setup();
    await openConfirm();
    const d = dialog()!;
    expect(d.getAttribute('aria-modal')).toBe('true');
    expect(screen.getByRole('alertdialog', { name: 'Leave this decision?' })).toBe(d);
    expect(d.textContent).toContain(
      'You will no longer see “Pick a vendor” or be able to open it. Its owner can add you back at any time, without asking you.',
    );
    expect(within(d).getByRole('button', { name: 'Leave decision' })).toBeTruthy();
    expect(within(d).getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(d.closest('[data-sf="tiles"]'), 'outside the tile grid').toBeNull();
    expect(f.leaveModel).not.toHaveBeenCalled();
    expect(f.loadModel).not.toHaveBeenCalled();
  });

  it('Enter on the tile’s Leave opens the confirm, not the decision', async () => {
    const f = setup();
    const b = await screen.findByRole('button', { name: 'Leave decision: Pick a vendor' });
    b.focus();
    fireEvent.keyDown(b, { key: 'Enter' });
    expect(f.loadModel).not.toHaveBeenCalled();
  });
});

describe('a Leave from the tile', () => {
  it('writes through leaveModel with the tile’s id, says "You left", reloads the list, and never deletes', async () => {
    const f = setup();
    await openConfirm();
    const listsBefore = f.storage.listModels.mock.calls.length;
    await act(async () => {
      fireEvent.click(dialogButton('Leave decision'));
    });
    expect(f.leaveModel).toHaveBeenCalledTimes(1);
    expect(f.leaveModel).toHaveBeenCalledWith('m-shared');
    expect(f.storage.deleteModel).not.toHaveBeenCalled();
    expect((await screen.findByRole('status')).textContent).toBe('You left “Pick a vendor”.');
    expect(f.storage.listModels.mock.calls.length).toBeGreaterThan(listsBefore);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Load decision: Pick a vendor' })).toBeNull());
    expect(dialog()).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('focus after a successful Leave is left as after a tile Delete: on the page, not on any control', async () => {
    setup();
    await openConfirm();
    await act(async () => {
      fireEvent.click(dialogButton('Leave decision'));
    });
    await waitFor(() => expect(dialog()).toBeNull());
    // After the whole flow has settled: the notice is up and the list has reloaded without the decision.
    await screen.findByRole('status');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Load decision: Pick a vendor' })).toBeNull());
    await act(async () => {});
    expect(document.activeElement).toBe(document.body);
  });
});

describe('a refused Leave', () => {
  const refusal = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });

  it('is shown with the suite’s reason, not swallowed; no notice; the tile stays; focus back on its Leave', async () => {
    const f = setup(async () => {
      throw refusal;
    });
    await openConfirm();
    await act(async () => {
      fireEvent.click(dialogButton('Leave decision'));
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('You couldn’t leave “Pick a vendor”: the server refused it. Nothing was changed.');
    expect(alert.textContent).not.toContain('Missing or insufficient');
    expect(screen.queryByRole('status')).toBeNull();
    expect(dialog()).toBeNull();
    expect(screen.getByRole('button', { name: 'Load decision: Pick a vendor' })).toBeTruthy();
    expect(document.activeElement).toBe(tileLeave());
    expect(f.storage.deleteModel).not.toHaveBeenCalled();
  });

  it('the refusal stays until the next Leave is begun', async () => {
    setup(async () => {
      throw refusal;
    });
    await openConfirm();
    await act(async () => {
      fireEvent.click(dialogButton('Leave decision'));
    });
    await screen.findByRole('alert');
    fireEvent.click(tileLeave());
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('Cancel and Escape', () => {
  it('Cancel: nothing is written, the confirm closes, focus back on the tile’s Leave', async () => {
    const f = setup();
    await openConfirm();
    fireEvent.click(dialogButton('Cancel'));
    expect(dialog()).toBeNull();
    expect(f.leaveModel).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(tileLeave());
  });

  it('Escape: the same', async () => {
    const f = setup();
    await openConfirm();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(dialog()).toBeNull();
    expect(f.leaveModel).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(tileLeave());
  });
});
