// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import { cloneElement, isValidElement, type ReactElement } from 'react';
import { sensitivitySweep } from '../../../core/math/synthesis';

/**
 * The sensitivity chart's "Weight of <factor>" (v0.23.9). It was drawn inside the chart at y = 305, and the chart is
 * 300 px high, so most of it was cut off. A long factor name also ran off both sides on a phone, which no margin mends.
 * It is now a line of text under the chart: outside the drawing nothing cuts it, and it wraps.
 *
 * jsdom cannot see the cut itself, only where the label is. The cut was checked in a browser at 1280 and 390 px.
 */
vi.mock('recharts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('recharts')>();
  return {
    ...mod,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      isValidElement(children)
        ? cloneElement(children as ReactElement<{ width: number; height: number }>, { width: 600, height: 300 })
        : null,
  };
});

import SensitivityChart from '../SensitivityChart';

afterEach(() => cleanup());

describe('the sensitivity chart names its horizontal axis', () => {
  it('once, below the drawing and not inside it', () => {
    const { container } = render(
      <SensitivityChart
        sweep={sensitivitySweep([0.6, 0.4], [[0.9, 0.3], [0.1, 0.7]], 0)}
        crossovers={[]}
        alternatives={['A', 'B'].map((label) => ({ id: label, label, description: '' }))}
        criterionName="Total cost of ownership"
      />,
    );
    const chart = container.querySelector('svg.recharts-surface');
    expect(chart).not.toBeNull();
    const label = screen.getByText('Weight of Total cost of ownership');
    expect(label.closest('svg')).toBeNull();
    expect(chart!.compareDocumentPosition(label) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
