// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * Where the voter radar's factor names go (v0.23.10). recharts writes each name on one line and sizes the radar without
 * looking at the names, so on a phone the names at the sides ran out of the chart.
 *
 * `layOutLabels` wraps the names and makes the radar smaller, step by step, until they all fit. If they never do, it puts
 * numbers around the radar instead, and the chart lists the names under it.
 */

export const LABEL_FONT = 11;
export const LABEL_LINE = 12;
/** From the end of a spoke to its label: recharts' own distance (`tickSize`). */
export const LABEL_GAP = 8;
/** Extra room under a name above the radar, for letters like "p": the scale's top percentage is right below it. */
export const LABEL_LIFT = 3;
const MAX_LINES = 3;
/** Below this radius the shapes are too small to compare, so numbers are better. */
const MIN_RADIUS = 84;
const RADIUS_STEP = 3;
/** Kept free between two labels, and beside the chart's edges. */
const CLEAR = 2;

/** The part of the chart that the radar and its labels may use: down to the legend. The radar's centre is `cx`, `cy`. */
export interface LabelSpace {
  width: number;
  bottom: number;
  cx: number;
  cy: number;
}

export interface SpokeLabel {
  lines: string[];
  anchor: 'start' | 'middle' | 'end';
  /** Where the lines are, from the end of the spoke: above it, level with it or below it. */
  side: 'above' | 'level' | 'below';
}

export interface LabelLayout {
  radius: number;
  labels: SpokeLabel[];
  /** True when the labels are numbers, and the names have to be listed. */
  numbered: boolean;
}

interface Box { left: number; right: number; top: number; bottom: number }

/** The first spoke points straight up; the others follow clockwise. `y` grows downwards, as on the screen. */
function direction(index: number, count: number): { x: number; y: number } {
  const angle = (2 * Math.PI * index) / count;
  return { x: Math.sin(angle), y: -Math.cos(angle) };
}

function placeOf({ x, y }: { x: number; y: number }): Pick<SpokeLabel, 'anchor' | 'side'> {
  const anchor = Math.abs(x) < 1e-6 ? 'middle' : x > 0 ? 'start' : 'end';
  const side = Math.abs(y) < 0.7 ? 'level' : y < 0 ? 'above' : 'below';
  return { anchor, side };
}

/** Breaks a name between words, into as few lines as the room allows. A single word can still be wider than the room. */
function wrap(name: string, room: number, widthOf: (text: string) => number): string[] {
  const lines: string[] = [];
  for (const word of name.split(/\s+/).filter(Boolean)) {
    const longer = lines.length > 0 ? `${lines.at(-1)} ${word}` : word;
    if (lines.length > 0 && widthOf(longer) <= room) lines[lines.length - 1] = longer;
    else lines.push(word);
  }
  return lines;
}

function boxOf(label: SpokeLabel, x: number, y: number, widthOf: (text: string) => number): Box {
  const wide = Math.max(0, ...label.lines.map(widthOf));
  const high = (label.lines.length - 1) * LABEL_LINE + LABEL_FONT;
  const left = { start: x, middle: x - wide / 2, end: x - wide }[label.anchor];
  const top = { above: y - LABEL_LIFT - high, level: y - high / 2, below: y }[label.side];
  return { left, right: left + wide, top, bottom: top + high };
}

function overlap(a: Box, b: Box): boolean {
  return a.left < b.right + CLEAR && b.left < a.right + CLEAR && a.top < b.bottom && b.top < a.bottom;
}

function fits(box: Box, radius: number, { width, bottom, cx, cy }: LabelSpace): boolean {
  const inside = box.left >= CLEAR && box.right <= width - CLEAR && box.top >= 0 && box.bottom <= bottom;
  const dx = Math.max(box.left - cx, 0, cx - box.right);
  const dy = Math.max(box.top - cy, 0, cy - box.bottom);
  return inside && Math.hypot(dx, dy) >= radius;
}

/** The labels for a radar of this radius, or null if one of them does not fit. */
function labelsAt(radius: number, names: string[], space: LabelSpace, widthOf: (text: string) => number): SpokeLabel[] | null {
  const labels: SpokeLabel[] = [];
  const boxes: Box[] = [];
  for (const [i, name] of names.entries()) {
    const to = direction(i, names.length);
    const place = placeOf(to);
    const x = space.cx + to.x * (radius + LABEL_GAP);
    const y = space.cy + to.y * (radius + LABEL_GAP);
    const room = { start: space.width - x, middle: 2 * Math.min(x, space.width - x), end: x }[place.anchor] - 2 * CLEAR;
    const label = { ...place, lines: wrap(name, room, widthOf) };
    const box = boxOf(label, x, y, widthOf);
    if (label.lines.length > MAX_LINES || !fits(box, radius, space) || boxes.some((other) => overlap(box, other))) return null;
    labels.push(label);
    boxes.push(box);
  }
  return labels;
}

/** Labels as they are, on one line each: for a chart whose width is not known yet, and where nothing fits. */
function unfitted(names: string[]): SpokeLabel[] {
  return names.map((name, i) => ({ ...placeOf(direction(i, names.length)), lines: [name] }));
}

export function layOutLabels(
  names: string[],
  largestRadius: number,
  space: LabelSpace | null,
  widthOf: (text: string) => number,
): LabelLayout {
  if (!space) return { radius: largestRadius, labels: unfitted(names), numbered: false };
  const numbers = names.map((_, i) => String(i + 1));
  for (const texts of [names, numbers]) {
    for (let radius = largestRadius; radius >= Math.min(MIN_RADIUS, largestRadius); radius -= RADIUS_STEP) {
      const labels = labelsAt(radius, texts, space, widthOf);
      if (labels) return { radius, labels, numbered: texts === numbers };
    }
  }
  return { radius: largestRadius, labels: unfitted(numbers), numbered: true };
}
