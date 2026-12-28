// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect } from 'vitest';
import { layOutLabels } from '../radarLabels';

/** The voter radar's label layout (v0.23.10), with every character 6 px wide. */
const widthOf = (text: string) => text.length * 6;
const phone = { width: 326, bottom: 321, cx: 163, cy: 175 };
const texts = (names: string[], space = phone, largest = 126) => {
  const layout = layOutLabels(names, largest, space, widthOf);
  return { ...layout, texts: layout.labels.map((l) => l.lines.join(' ')) };
};

describe('layOutLabels', () => {
  it('leaves the radar at its full size when the names fit', () => {
    expect(texts(['A', 'B', 'C', 'D'])).toMatchObject({ radius: 126, numbered: false, texts: ['A', 'B', 'C', 'D'] });
  });

  it('makes the radar only as small as the names need', () => {
    // "Weight" is 36 px: 163 - 36 - 8 (gap) - 2 (clear) = 117.
    const { radius, numbered } = texts(['A', 'Weight', 'C', 'D']);
    expect(numbered).toBe(false);
    expect(radius).toBeLessThanOrEqual(117);
    expect(radius).toBeGreaterThan(117 - 3);
  });

  it('uses numbers rather than a radar too small to read', () => {
    expect(texts(['A', 'Internationalization', 'C', 'D'])).toMatchObject({ radius: 126, numbered: true, texts: ['1', '2', '3', '4'] });
  });

  it('uses numbers rather than a name of more than three lines', () => {
    expect(texts(['A', 'aaaaa bbbbb ccccc', 'C', 'D']).numbered).toBe(false);
    expect(texts(['A', 'aaaaa bbbbb ccccc ddddd eeeee fffff ggggg hhhhh', 'C', 'D']).numbered).toBe(true);
  });

  it('uses numbers when neighbouring names would touch', () => {
    const wide = { width: 896, bottom: 321, cx: 448, cy: 175 };
    const many = Array.from({ length: 40 }, (_, i) => `Factor number ${i}`);
    expect(texts(many, wide).numbered).toBe(true);
    expect(texts(many.slice(0, 8), wide).numbered).toBe(false);
  });

  it('keeps names above the legend', () => {
    const { radius } = texts(['A', 'B', 'C', 'D'], { ...phone, bottom: 300 });
    expect(175 + radius + 8 + 11).toBeLessThanOrEqual(300);
  });

  it('still names every factor when not even numbers fit', () => {
    const many = Array.from({ length: 200 }, (_, i) => `Factor ${i}`);
    const layout = texts(many);
    expect(layout).toMatchObject({ radius: 126, numbered: true });
    expect(layout.texts).toHaveLength(200);
  });
});
