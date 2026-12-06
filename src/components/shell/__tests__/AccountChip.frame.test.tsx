// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import AccountChip from '../AccountChip';

/**
 * The account chip on the frame (FRAME26, v0.19.0; its three states are ACCT26's since v0.23.0: Restoring, Signed out,
 * Signed in), at rest and on hover, in both themes.
 *
 * Before the frame, "Sign in" was `#0070f3` in an INLINE style: 3.22 : 1 on the dark header, and 3.90 on the frame's
 * dark ground, under the 4.5 bar, and no `dark:` class could ever reach it. On the frame, the chip's colours are the
 * stylesheet's: the state segment in `--sf-text-muted`, the action segment in `--sf-link`, and on hover the whole chip
 * on `--sf-hover` (`.sf-chip:hover`, canonical since the AHP pilot).
 *
 * ⚠️ jsdom has no paint, so this does not measure the rendered chip (frame-check measures it in Chrome, at rest). It
 * holds two things. First, that no colour is set on the chip by this app: no inline colour, and no colour, background
 * or hover utility on the chip or its segments (dead under the unlayered stylesheet, and misleading). Second, that the
 * stylesheet's colours meet the bars: text 4.5 : 1 at rest and on hover, the icons 3 : 1. Modelled on Scheduler's
 * `AuthButton.contrast.test.tsx`.
 */
const FRAME_CSS = join(process.cwd(), 'src', 'styles', 'spert-frame.css');

let authUser: unknown = null;
let authStatus = 'signedOut';
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: authUser, status: authStatus, firebaseAvailable: true, loading: authStatus === 'restoring' }),
}));

afterEach(() => { cleanup(); authUser = null; authStatus = 'signedOut'; });

function renderChip(state: 'restoring' | 'signed out' | 'signed in') {
  authUser = state === 'signed in' ? { uid: 'u1', displayName: 'Alexandra Ruiz', email: 'a@x.edu' } : null;
  authStatus = state === 'restoring' ? 'restoring' : state === 'signed in' ? 'signedIn' : 'signedOut';
  render(<AccountChip />);
  return screen.getByRole('button');
}

// ---- colour maths and readers (WCAG 2.x) --------------------
const rgb = (h: string) => [1, 3, 5].map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255);
const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const lum = (h: string) => { const [r, g, b] = rgb(h).map(lin) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)]; return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
function token(name: string): { light: string; dark: string } {
  const css = readFileSync(FRAME_CSS, 'utf8');
  const block = (sel: string) => { const i = css.indexOf(`${sel} {`); if (i === -1) throw new Error(`no ${sel}`); return css.slice(i, css.indexOf('}', i)); };
  const value = (body: string) => { const m = new RegExp(`--sf-${name}:\\s*(#[0-9a-f]{6});`, 'i').exec(body); if (!m) throw new Error(`no --sf-${name}`); return m[1]!.toLowerCase(); };
  return { light: value(block(':root')), dark: value(block(':root.dark, :root[data-theme="dark"]')) };
}

const STATES = ['restoring', 'signed out', 'signed in'] as const;

describe('the account chip on the frame (FRAME26)', () => {
  it.each(STATES)('%s: the frame’s chip and segments, and the contract’s accessible name (§4)', (state) => {
    const chip = renderChip(state);
    expect(chip.className).toBe('sf-chip');
    expect(chip.getAttribute('data-sf')).toBe('chip');
    expect(chip.getAttribute('data-sf-account')).toBe('1');
    // Restoring has no action segment (§4).
    expect(Array.from(chip.children).map((c) => c.className)).toEqual(
      state === 'restoring' ? ['sf-chip-state'] : ['sf-chip-state', 'sf-chip-act'],
    );
    expect(chip.getAttribute('aria-label')).toBe(
      { restoring: 'Account, checking sign-in', 'signed out': 'Sign in', 'signed in': 'Signed in as Alexandra. Open account.' }[state],
    );
  });

  it.each(STATES)('%s: no inline colour, and no colour, background or hover utility, on the chip or a segment', (state) => {
    const chip = renderChip(state);
    for (const el of [chip, ...Array.from(chip.querySelectorAll('*'))] as HTMLElement[]) {
      expect(el.style?.color ?? '', el.outerHTML.slice(0, 80)).toBe('');
      const cls = el.getAttribute('class') ?? '';
      expect(cls, el.outerHTML.slice(0, 80)).not.toMatch(/(?:^|\s)(?:[a-z-]+:)*hover:|(?:^|\s)bg-/);
    }
    for (const seg of Array.from(chip.children)) expect(seg.getAttribute('class')).not.toMatch(/\btext-/);
  });

  it('signed out: "Sign in" is the action segment, and the lock draws in currentColor in the state segment', () => {
    const chip = renderChip('signed out');
    const [state, act] = Array.from(chip.children) as [HTMLElement, HTMLElement];
    expect(act.textContent).toBe('Sign in');
    expect(state.textContent).toBe('Local only');
    expect(state.querySelector('svg')?.getAttribute('stroke')).toBe('currentColor');
  });

  it('the stylesheet: hover takes --sf-hover, and the segments take the muted and link colours', () => {
    const css = readFileSync(FRAME_CSS, 'utf8');
    expect(css).toMatch(/\.sf-chip:hover \{ background: var\(--sf-hover\); \}/);
    expect(css).toMatch(/\.sf-chip-state \{[^}]*color: var\(--sf-text-muted\)/);
    expect(css).toMatch(/\.sf-chip-act \{[^}]*color: var\(--sf-link\)/);
  });

  for (const theme of ['light', 'dark'] as const) {
    it(`${theme}: every chip text meets 4.5 : 1 at rest (page) and on hover (--sf-hover)`, () => {
      const grounds = { rest: token('page')[theme], hover: token('hover')[theme] };
      // Since v0.23.0 the first name and "Account" are in the state segment's muted colour, with no colour of their own.
      const texts = { 'Local only, Account, first name (muted)': token('text-muted')[theme], 'Sign in (link)': token('link')[theme] };
      for (const [g, ground] of Object.entries(grounds))
        for (const [what, fg] of Object.entries(texts))
          expect(contrast(fg, ground), `${what} ${fg} on ${g} ${ground}`).toBeGreaterThanOrEqual(4.5);
    });

    it(`${theme}: the icons meet 3 : 1 at rest and on hover`, () => {
      const grounds = [token('page')[theme], token('hover')[theme]];
      // The signed-in lock (local storage while signed in) is retired with storage modes (ACCT26 §4).
      const icons = { 'signed-out lock (muted)': token('text-muted')[theme], 'cloud (link)': token('link')[theme] };
      for (const ground of grounds)
        for (const [what, fg] of Object.entries(icons))
          expect(contrast(fg, ground), `${what} ${fg} on ${ground}`).toBeGreaterThanOrEqual(3);
    });
  }

  it('the old "Sign in" colour would fail on the dark ground (vacuity control)', () => {
    expect(contrast('#0070f3', token('page').dark)).toBeLessThan(4.5);
  });

  it('signed in: the cloud draws in currentColor in the action segment, and no lock is drawn', () => {
    const chip = renderChip('signed in');
    expect(chip.children[1]?.querySelector('svg')?.getAttribute('stroke')).toBe('currentColor');
    expect(chip.querySelectorAll('rect')).toHaveLength(0);
  });
});
