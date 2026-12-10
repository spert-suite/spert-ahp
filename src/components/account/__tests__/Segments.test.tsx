// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * A ® in running text is scaled to its line. The frame's bare `.sf-mark` is the brand mark (12 px, raised a fixed 9 px,
 * for the 24 px title); in the account dialogs' 14-16 px text it stood far above the line. Since v0.23.2 every mark
 * rendered from the account module is the frame's own inline mark, `.sf-mark.sf-mark--inline` (stylesheet v5, contract
 * §13, D17), which the frame sizes in em; AHP's v0.23.1 app class is gone from index.css and from every source file.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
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

/** Every file under `src`, recursively. */
function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}
/** v0.23.1's app class, spelled so this file does not contain it. */
const OLD_CLASS = ['ahp', 'mark', 'inline'].join('-');

describe('a mark in running text is the frame’s inline mark (v0.23.2, D17)', () => {
  it('Segments renders every ® as .sf-mark.sf-mark--inline, the glyph alone', () => {
    const { container } = render(<p><Segments value={accountSignedOutText(AHP_WORDS)} /></p>);
    const marks = Array.from(container.querySelectorAll('.sf-mark'));
    expect(marks.map((m) => [m.className, m.textContent])).toEqual([['sf-mark sf-mark--inline', '®']]);
  });

  it('inside the About page it stays the bare .sf-mark, which the frame scales there itself', () => {
    const { container } = render(<p><Segments value={accountSignedOutText(AHP_WORDS)} inline={false} /></p>);
    expect(container.querySelector('.sf-mark')?.className).toBe('sf-mark');
  });

  it('the vendored frame sizes .sf-mark--inline in em, as FRAME §4 sizes the About page’s marks (0.6 em, raised 0.4 em)', () => {
    const frame = rule(css('styles/spert-frame.css'), '.sf-mark.sf-mark--inline');
    expect(frame).not.toBeNull();
    expect(frame).toMatch(/font-size:\s*0\.6em;/);
    expect(frame).toMatch(/vertical-align:\s*0\.4em;/);
  });

  it('no source file uses v0.23.1’s app class any more (must-find control: the frame class is found)', () => {
    const files = filesUnder(join(process.cwd(), 'src')).filter((f) => /\.(tsx?|css)$/.test(f));
    expect(files.filter((f) => readFileSync(f, 'utf8').includes(OLD_CLASS))).toEqual([]);
    expect(files.filter((f) => readFileSync(f, 'utf8').includes('sf-mark--inline')).length).toBeGreaterThan(2);
  });

  it('control: the frame’s brand mark is the fixed 12 px, raised 9 px, that running text must not take', () => {
    const frame = rule(css('styles/spert-frame.css'), '.sf-mark');
    expect(frame).toMatch(/font-size:\s*12px;/);
    expect(frame).toMatch(/vertical-align:\s*9px;/);
  });
});
