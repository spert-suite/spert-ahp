// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.21.8 (A-01 tile Leave), through the real App: a Leave from a dashboard tile reaches App's notice, "You left
 * “‹name›”.", by DashboardPanel's onLeft, as ManagePanel's does; and the tile is given useAHP's own leaveModel.
 * DashboardPanel is a stub here: the tile, its gate, confirm and refusal are DashboardPanel.tileLeave.test.tsx's.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { UseAHPReturn } from '../types/ahp';

vi.mock('../components/setup/DashboardPanel', () => ({
  default: ({ ahpState, leftNotice, onLeft }: { ahpState: UseAHPReturn; leftNotice?: string | null; onLeft?: (name: string) => void }) => (
    <div>
      <button
        type="button"
        onClick={() => {
          ahpState.leaveModel('m-tile').then(
            () => onLeft?.('Pick a vendor'),
            () => {},
          );
        }}
      >
        Stub tile leave
      </button>
      {leftNotice && <p role="status">{leftNotice}</p>}
    </div>
  ),
}));

import App from '../App';
import { TestProvidersWithAdapter } from './test-utils';
import { LocalStorageAdapter } from '../storage/LocalStorageAdapter';

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: false, media: query, onchange: null,
    addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {},
    dispatchEvent: () => false,
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('App and the tile’s Leave', () => {
  it('passes useAHP’s leaveModel the tile’s id, and shows "You left “‹name›”." after it', async () => {
    const adapter = new LocalStorageAdapter();
    const leave = vi.spyOn(adapter, 'leaveModel').mockResolvedValue(undefined);
    render(<TestProvidersWithAdapter adapter={adapter}><App /></TestProvidersWithAdapter>);
    fireEvent.click(screen.getByRole('button', { name: 'Stub tile leave' }));
    expect((await screen.findByRole('status')).textContent).toBe('You left “Pick a vendor”.');
    expect(leave).toHaveBeenCalledWith('m-tile');
  });
});
