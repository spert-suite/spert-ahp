// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { cloneElement, useEffect, type ReactElement } from 'react';

/**
 * The voter radar's labels (v0.23.10). recharts writes each factor's name on one line, whatever the chart's width, so
 * on a phone the names at the sides were cut off. It also turned the percentages sideways, in #ccc.
 *
 * jsdom has no layout: every character is taken to be 6 px wide, and `ResponsiveContainer` is replaced by a chart of the
 * width under test, which reports that width as the real one does. What is really drawn was checked in a browser.
 */
const CHAR = 6;
let width = 326;
let legendHeight = 24;

vi.mock('recharts', async (importOriginal) => {
  const mod = await importOriginal<typeof import('recharts')>();
  return {
    ...mod,
    ResponsiveContainer: ({ children, height, onResize }: { children: ReactElement; height: number; onResize?: (w: number, h: number) => void }) => {
      useEffect(() => onResize?.(width, height), [onResize, height]);
      return cloneElement(children as ReactElement<{ width: number; height: number }>, { width, height });
    },
  };
});

import VoterRadarChart from '../VoterRadarChart';

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    const isLegend = this.classList.contains('recharts-legend-wrapper');
    return new DOMRect(0, 0, this.tagName === 'SPAN' ? (this.textContent ?? '').length * CHAR : 0, isLegend ? legendHeight : 0);
  });
});
afterEach(() => {
  cleanup();
  legendHeight = 24;
  vi.restoreAllMocks();
});

const SHORT = ['Purchase price', 'Battery life', 'Performance', 'Weight'];
const LONG = [
  'Total cost of ownership over five years including support and replacement parts',
  'Battery life in everyday use, measured away from a power outlet',
  'Performance with large spreadsheets and video calls',
  'Weight and size when carried between buildings',
  'Keyboard and screen comfort for a full working day',
  'Manufacturer’s reputation for warranty service and repairs',
];

function renderChart(names: string[], atWidth: number) {
  width = atWidth;
  const criteria = names.map((label, i) => ({ id: `c${i}`, label, description: '' }));
  const priorities = names.map(() => 1 / names.length);
  return render(
    <VoterRadarChart criteria={criteria} individualPriorities={{ ana: priorities, ben: priorities }} profileMap={{}} currentUserId="ana" />,
  ).container;
}

/** The text beside each spoke, with the left and right end of its widest line. */
function spokeLabels(container: HTMLElement) {
  return [...container.querySelectorAll('.recharts-polar-angle-axis-tick text')].map((text) => {
    const lines = [...text.querySelectorAll('tspan')].map((t) => t.textContent ?? '');
    const wide = Math.max(...lines.map((l) => l.length)) * CHAR;
    const x = Number(text.getAttribute('x'));
    const left = { start: x, middle: x - wide / 2, end: x - wide }[text.getAttribute('text-anchor') ?? 'start']!;
    return { text: lines.join(' '), lines: lines.length, left, right: left + wide };
  });
}

function listed(container: HTMLElement) {
  return [...container.querySelectorAll('ol li')].map((li) => li.textContent);
}

function expectInside(container: HTMLElement) {
  for (const { text, left, right } of spokeLabels(container)) {
    expect(left, text).toBeGreaterThanOrEqual(0);
    expect(right, text).toBeLessThanOrEqual(width);
  }
}

describe('the factor names around the voter radar', () => {
  it('are whole, inside the chart, on a phone', () => {
    const container = renderChart(SHORT, 326);
    expect(spokeLabels(container).map((l) => l.text)).toEqual(SHORT);
    expectInside(container);
    expect(listed(container)).toEqual([]);
  });

  it('stay on one line where there is room', () => {
    const container = renderChart(SHORT, 896);
    expect(spokeLabels(container).map((l) => [l.text, l.lines])).toEqual(SHORT.map((name) => [name, 1]));
    expect(listed(container)).toEqual([]);
  });

  it('wrap where a long name does not fit on one line', () => {
    const container = renderChart(LONG, 896);
    expect(spokeLabels(container).map((l) => l.text)).toEqual(LONG);
    expect(Math.max(...spokeLabels(container).map((l) => l.lines))).toBeGreaterThan(1);
    expectInside(container);
  });

  it('become numbers, with the whole names listed under the chart, when they cannot fit', () => {
    const container = renderChart(LONG, 326);
    expect(spokeLabels(container).map((l) => l.text)).toEqual(['1', '2', '3', '4', '5', '6']);
    expectInside(container);
    expect(listed(container)).toEqual(LONG.map((name, i) => `${i + 1}. ${name}`));
  });

  it('are listed too when one word is wider than the space beside the radar', () => {
    const word = 'Internationalization/localizationrequirements';
    const container = renderChart(['Cost', word, 'Speed', 'Weight'], 326);
    expect(spokeLabels(container).map((l) => l.text)).toEqual(['1', '2', '3', '4']);
    expect(listed(container)[1]).toBe(`2. ${word}`);
  });

  it('stay clear of a legend of several rows: the chart grows instead', () => {
    legendHeight = 72;
    const container = renderChart(SHORT, 326);
    const bottomName = container.querySelectorAll('.recharts-polar-angle-axis-tick text')[2]!;
    expect(bottomName.textContent).toBe('Performance');
    const chartHeight = Number(container.querySelector('.recharts-wrapper > svg')!.getAttribute('height'));
    expect(chartHeight).toBe(350 + 48);
    expect(Number(bottomName.getAttribute('y')) + 12).toBeLessThanOrEqual(chartHeight - 5 - legendHeight);
  });

  it('each keep their own spoke when two factors have the same name', () => {
    expect(spokeLabels(renderChart(['Cost', 'Speed', 'Cost', 'Weight'], 896)).map((l) => l.text)).toEqual(['Cost', 'Speed', 'Cost', 'Weight']);
  });
});

describe('the percentages of the voter radar', () => {
  const percentages = (container: HTMLElement) => [...container.querySelectorAll('.recharts-polar-radius-axis-tick-value')];

  it('are upright', () => {
    const ticks = percentages(renderChart(SHORT, 326));
    expect(ticks).toHaveLength(5);
    for (const tick of ticks) expect(tick.getAttribute('transform') ?? 'rotate(0,').toMatch(/^rotate\(0,/);
  });

  it('are drawn in the app\'s text grey in both themes, not recharts\' #ccc', () => {
    for (const tick of percentages(renderChart(SHORT, 326))) {
      expect(tick.getAttribute('fill')).not.toBe('#ccc');
      expect([...tick.classList]).toEqual(expect.arrayContaining(['fill-gray-600', 'dark:fill-gray-300']));
    }
  });

  it('stand beside the first factor\'s spoke, each at its own ring', () => {
    const container = renderChart(['Cost', 'Speed', 'Weight'], 326);
    const spoke = container.querySelector('.recharts-polar-grid-angle line')!;
    const [cx, cy, top] = ['x1', 'y1', 'y2'].map((name) => Number(spoke.getAttribute(name))) as [number, number, number];
    percentages(container).forEach((tick, i) => {
      expect(Number(tick.getAttribute('x')) - cx).toBeGreaterThan(0);
      expect(Number(tick.getAttribute('x')) - cx).toBeLessThan(10);
      expect(Number(tick.getAttribute('y'))).toBeCloseTo(cy + ((top - cy) * i) / 4, 3);
    });
  });
});
