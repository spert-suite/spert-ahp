// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import SynthesisConfidenceBadge from '../SynthesisConfidenceBadge';
import type { ConfidenceResult } from '../../../types/ahp';

/**
 * v0.21.2 (FRAME26 follow-up A5): the confidence badge's breakdown opens from the keyboard and by touch. It was
 * `hidden group-hover:block` on a plain span, reachable only by pointing. The badge is now a button named
 * "Synthesis confidence: RED" (W5) that toggles the breakdown, with aria-expanded; Escape closes it. jsdom has no CSS,
 * so "shown" is read from the breakdown's own class: `block` when open, `hidden` when closed (hover adds
 * `group-hover:block` either way).
 */
afterEach(() => cleanup());

const CONFIDENCE = {
  level: 'RED',
  signals: { voterCount: 1, avgCR: 0.05, kendallW: 1, maxCV: 0, pairCoverage: 1 },
} as unknown as ConfidenceResult;

function setup() {
  render(<SynthesisConfidenceBadge confidence={CONFIDENCE} />);
  const button = screen.getByRole('button', { name: 'Synthesis confidence: RED' });
  const panel = document.getElementById(button.getAttribute('aria-controls')!)!;
  const shown = () => panel.classList.contains('block') && !panel.classList.contains('hidden');
  return { button, panel, shown };
}

describe('the confidence badge', () => {
  it('is a button named "Synthesis confidence: RED", its visible text the level alone, closed at first', () => {
    const { button, panel, shown } = setup();
    expect(button.getAttribute('type')).toBe('button');
    expect(button.querySelector('.sr-only')!.textContent).toBe('Synthesis confidence:');
    expect(button.textContent).toBe('Synthesis confidence: RED');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(panel.textContent).toContain('Voters:');
    expect(panel.className).toContain('group-hover:block');
    expect(shown()).toBe(false);
  });

  it('a click (or tap, Enter, Space: all reach a button as a click) opens the breakdown, and a second closes it', () => {
    const { button, shown } = setup();
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(shown()).toBe(true);
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(shown()).toBe(false);
  });

  it('Escape closes it and leaves focus on the badge', () => {
    const { button, shown } = setup();
    fireEvent.click(button);
    expect(shown()).toBe(true);
    fireEvent.keyDown(button, { key: 'Escape' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(shown()).toBe(false);
    expect(document.activeElement).toBe(button);
  });
});
