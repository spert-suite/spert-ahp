// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/** Measures texts in the page's own font, each once. Returns 0 where there is no layout (jsdom). */
export function textMeasurer(fontSize: number): (text: string) => number {
  const known = new Map<string, number>();
  return (text) => {
    const before = known.get(text);
    if (before !== undefined) return before;
    const span = document.createElement('span');
    span.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font-size:${fontSize}px`;
    span.textContent = text;
    document.body.appendChild(span);
    const { width } = span.getBoundingClientRect();
    span.remove();
    known.set(text, width);
    return width;
  };
}
