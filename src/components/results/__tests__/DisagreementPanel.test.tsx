// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import DisagreementPanel from '../DisagreementPanel';
import type { SynthesisBundle } from '../../../types/ahp';

/**
 * v0.21.2 (FRAME26 follow-up A3; William's words W2, 2026-11-28): with fewer than two voters, Disagreement Analysis
 * says what it needs and where voters come from. Until then it spoke of "Phase 1 (single-user mode)" and "Phase 2",
 * the project's own milestones, on every decision made alone.
 */
afterEach(() => cleanup());

function withVoters(ids: string[]): SynthesisBundle {
  return { summary: { votersIncluded: ids } } as unknown as SynthesisBundle;
}

const WORDS =
  "Disagreement analysis needs at least two voters. In cloud storage, the owner can add voters from the Manage tab's Sharing section.";

describe('Disagreement Analysis with fewer than two voters', () => {
  it.each([[[] as string[]], [['me']]])('with %j voters: the plain words, and no "Phase"', (ids) => {
    render(<DisagreementPanel synthesis={withVoters(ids)} />);
    expect(screen.getByText('Disagreement Analysis')).toBeTruthy();
    const p = screen.getByText(/^Disagreement analysis needs/);
    expect(p.textContent!.replace(/\s+/g, ' ').trim()).toBe(WORDS);
    expect(document.body.textContent).not.toMatch(/Phase/);
  });
});
