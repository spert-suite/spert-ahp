// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import { cloneElement, isValidElement, type ReactElement } from 'react';
import type { StructuredItem } from '../../../types/ahp';

/**
 * The voter radar's scale (v0.23.9). Until then its axis had no `domain`, and recharts gives this axis five
 * whole-number ticks by default (`tickCount: 5`, `allowDecimals: false`): 0, 1, 2, 3, 4, whatever the data. Priorities
 * are fractions of 1, so every voter's shape sat in the innermost quarter of the chart.
 *
 * The axis now ends at the largest priority, rounded up to the next 20%. These tests measure the SHAPES against the
 * full length of a spoke, not only the tick labels: with `domain` and `ticks` but no `allowDecimals`, recharts still
 * rounds the axis's end up to 1. The labels are then the same, but they, the rings and the shapes fill only the inner
 * 60% of the chart. The outermost ring shrinks with them, so measuring against the rings would not show it.
 *
 * jsdom has no layout, so `ResponsiveContainer` is replaced by a fixed 600 × 350 chart.
 */
vi.mock('recharts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('recharts')>();
  return {
    ...mod,
    ResponsiveContainer: ({ children }: { children: ReactElement }) =>
      isValidElement(children)
        ? cloneElement(children as ReactElement<{ width: number; height: number }>, { width: 600, height: 350 })
        : null,
  };
});

import VoterRadarChart from '../VoterRadarChart';

/**
 * recharts starts an animation once the time given to `requestAnimationFrame`'s callback has passed `performance.now()`.
 * In a browser that is one clock. In jsdom it is two, 1 to 2 seconds apart (more on a busy machine), and the shapes then
 * stayed at the centre until `expectReach` gave up. One clock here too (v0.23.10).
 */
beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => window.setTimeout(() => callback(performance.now()), 16));
  vi.stubGlobal('cancelAnimationFrame', (id: number) => window.clearTimeout(id));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const criteria: StructuredItem[] = ['Cost', 'Speed', 'Weight', 'Range'].map((label, i) => ({ id: `c${i}`, label, description: '' }));

function renderChart(individualPriorities: Record<string, number[]>) {
  return render(
    <VoterRadarChart criteria={criteria} individualPriorities={individualPriorities} profileMap={{}} currentUserId="ana" />,
  ).container;
}

function tickLabels(container: HTMLElement): (string | null)[] {
  return [...container.querySelectorAll('.recharts-polar-radius-axis-tick-value')].map((t) => t.textContent);
}

/** The corners of a drawn path. The first is the first factor's, whose spoke points straight up. */
function points(path: Element | null | undefined): { x: number; y: number }[] {
  const numbers = (path?.getAttribute('d') ?? '').match(/-?\d+(\.\d+)?(e-?\d+)?/g)?.map(Number) ?? [];
  return numbers.flatMap((x, i) => (i % 2 === 0 ? [{ x, y: numbers[i + 1]! }] : []));
}

/** How far up the first factor's spoke each voter's shape reaches, as a share of the whole spoke. */
function reach(container: HTMLElement): number[] {
  const spoke = container.querySelector('.recharts-polar-grid-angle line')!;
  const [centre, top] = ['y1', 'y2'].map((name) => Number(spoke.getAttribute(name))) as [number, number];
  return [...container.querySelectorAll('.recharts-radar-polygon path')].map((p) => (centre - points(p)[0]!.y) / (centre - top));
}

/** Waits for the drawing to finish: recharts grows the shapes out of the centre. */
async function expectReach(container: HTMLElement, expected: number[]) {
  await waitFor(() => {
    const got = reach(container);
    expect(got).toHaveLength(expected.length);
    got.forEach((share, i) => expect(share).toBeCloseTo(expected[i]!, 3));
  }, { timeout: 4000 });
}

describe('the voter radar is drawn on a scale that suits the priorities', () => {
  it.each([
    { name: 'a largest priority of 50%', ana: [0.5, 0.25, 0.15, 0.1], ben: [0.15, 0.2, 0.4, 0.25], top: 0.6, ticks: ['0%', '15%', '30%', '45%', '60%'] },
    { name: 'a largest priority of 82%', ana: [0.82, 0.06, 0.06, 0.06], ben: [0.1, 0.3, 0.3, 0.3], top: 1, ticks: ['0%', '25%', '50%', '75%', '100%'] },
    { name: 'a largest priority of 30%', ana: [0.3, 0.25, 0.25, 0.2], ben: [0.2, 0.3, 0.25, 0.25], top: 0.4, ticks: ['0%', '10%', '20%', '30%', '40%'] },
  ])('fits $name, and the shapes fill the chart to match', async ({ ana, ben, top, ticks }) => {
    const container = renderChart({ ana, ben });
    expect(tickLabels(container)).toEqual(ticks);
    await expectReach(container, [ana[0]! / top, ben[0]! / top]);
  });

  it('counts every voter: the largest priority may be the last one\'s', async () => {
    const container = renderChart({ ana: [0.25, 0.25, 0.25, 0.25], ben: [0.1, 0.1, 0.1, 0.7] });
    expect(tickLabels(container)).toEqual(['0%', '20%', '40%', '60%', '80%']);
    await expectReach(container, [0.25 / 0.8, 0.1 / 0.8]);
  });

  // 0.1 + 0.2 + 0.3 is 0.6000000000000001 in floating point. It is 60%, not a reason to go to 80%.
  it('does not take a rounding error for a larger priority', () => {
    const container = renderChart({ ana: [0.1 + 0.2 + 0.3, 0.2, 0.1, 0.1], ben: [0.3, 0.3, 0.2, 0.2] });
    expect(tickLabels(container).at(-1)).toBe('60%');
  });

  it('never goes below a 20% axis or above 100%', () => {
    expect(tickLabels(renderChart({ ana: [0, 0, 0, 0], ben: [0, 0, 0, 0] }))).toEqual(['0%', '5%', '10%', '15%', '20%']);
    cleanup();
    expect(tickLabels(renderChart({ ana: [1, 0, 0, 0], ben: [0, 1, 0, 0] })).at(-1)).toBe('100%');
  });
});
