// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.21.7 (A-01 C): why useAHP.leaveModel cancels nothing before its write. Leave is offered only on the Manage tab;
 * App renders one page at a time, so on Manage ComparisonPanel is unmounted, and useMatrix cancels its 1500 ms save
 * timer on unmount. A comparison typed on Compare just before switching to Manage is therefore never saved after the
 * Leave (which the rules would refuse). If Leave ever moves somewhere a matrix stays mounted, this file fails, and
 * leaveModel must cancel that timer first.
 *
 * ComparisonPanel is a stub that drives the real useMatrix, so the test does not depend on how many items a decision
 * needs before a pair can be rated.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useMatrix } from '../hooks/useMatrix';

const onSave = vi.fn();

vi.mock('../components/comparison/ComparisonPanel', () => ({
  default: function StubComparisonPanel() {
    const m = useMatrix({ n: 2, tier: 4, layer: 'criteria', onSave });
    return (
      <button type="button" onClick={() => m.setComparison(0, 1, 3)}>
        Rate a pair
      </button>
    );
  },
}));

import App from '../App';
import { TestProviders } from './test-utils';

beforeEach(() => {
  onSave.mockClear();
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

const navRow = () => screen.getByRole('navigation');
const go = (label: string) => fireEvent.click(within(navRow()).getByRole('button', { name: label }));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rateOnCompare() {
  render(<TestProviders><App /></TestProviders>);
  await screen.findByText(/^Create a decision to name your goal/);
  fireEvent.click(screen.getByRole('button', { name: 'New Decision' }));
  await waitFor(() => expect(within(navRow()).queryByRole('button', { name: 'Manage' })).not.toBeNull());
  go('Compare');
  fireEvent.click(screen.getByRole('button', { name: 'Rate a pair' }));
}

describe('on the Manage tab, no save is pending for the open decision', () => {
  it('control: staying on Compare, the debounced save fires', async () => {
    await rateOnCompare();
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1), { timeout: 3000 });
  });

  it('switching to Manage unmounts Compare, and the pending save never fires', async () => {
    await rateOnCompare();
    go('Manage');
    expect(screen.queryByRole('button', { name: 'Rate a pair' }), 'Compare is not mounted on Manage').toBeNull();
    await wait(2000);
    expect(onSave).not.toHaveBeenCalled();
  });
});
