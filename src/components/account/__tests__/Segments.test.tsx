// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.1: a ® in running text is scaled to its line. The frame's bare `.sf-mark` is the brand mark (12 px, raised a
 * fixed 9 px, for the 24 px title); in the account dialogs' 14-16 px text it stood far above the line. Marks rendered
 * from the account module carry `.ahp-mark-inline`, which index.css sizes in em, as FRAME §4 sizes the About page's.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import Segments from '../Segments';
import { accountSignedOutText } from '../../../lib/spert-account';
import { AHP_WORDS } from '../../../account/words';

const css = (file: string) => readFileSync(join(process.cwd(), 'src', ...file.split('/')), 'utf8');
/** The declarations of the rule whose selector is exactly `sel`, or null. */
function rule(text: string, sel: string): string | null {
  const i = text.indexOf(`${sel} {`);
  return i === -1 ? null : text.slice(i + sel.length + 2, text.indexOf('}', i));
}

describe('a mark in running text is scaled to its line (v0.23.1)', () => {
  it('Segments renders every ® as the frame’s .sf-mark plus .ahp-mark-inline, the glyph alone', () => {
    const { container } = render(<p><Segments value={accountSignedOutText(AHP_WORDS)} /></p>);
    const marks = Array.from(container.querySelectorAll('.sf-mark'));
    expect(marks.map((m) => [m.className, m.textContent])).toEqual([['sf-mark ahp-mark-inline', '®']]);
  });

  it('inside the About page it stays the bare .sf-mark, which the frame scales there itself', () => {
    const { container } = render(<p><Segments value={accountSignedOutText(AHP_WORDS)} inline={false} /></p>);
    expect(container.querySelector('.sf-mark')?.className).toBe('sf-mark');
  });

  it('index.css sizes .ahp-mark-inline in em, as FRAME §4 sizes the About page’s marks (0.6 em, raised 0.4 em)', () => {
    const own = rule(css('index.css'), '.sf-mark.ahp-mark-inline');
    expect(own).not.toBeNull();
    expect(own).toMatch(/font-size:\s*0\.6em;/);
    expect(own).toMatch(/vertical-align:\s*0\.4em;/);
  });

  it('control: the frame’s brand mark is the fixed 12 px, raised 9 px, that running text must not take', () => {
    const frame = rule(css('styles/spert-frame.css'), '.sf-mark');
    expect(frame).toMatch(/font-size:\s*12px;/);
    expect(frame).toMatch(/vertical-align:\s*9px;/);
  });
});
