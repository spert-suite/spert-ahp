// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { beforeSend, redactUrl } from '../siteAnalytics';

// Privacy Policy 1.5 §2.8: page addresses reach Vercel "with any query string or project identifier removed".
// SPERT AHP has no router: the app is always at `/`, and the only identifier the address bar ever carries is the
// invite token in `/?invite=<token>`. Any other path is not the app's, and is replaced whole.
const ORIGIN = 'https://ahp.spertsuite.com';

describe('redactUrl', () => {
  it('the invitation link: drops the invite token and the fragment, keeps the root', () => {
    expect(redactUrl(`${ORIGIN}/?invite=Q7f3kLm9XzP2aB4c#main`)).toBe(`${ORIGIN}/`);
  });

  it('drops every query parameter, not only invite', () => {
    expect(redactUrl(`${ORIGIN}/?invite=abc123&modelId=8hY2kq0Lr4Tz&utm_source=email`)).toBe(`${ORIGIN}/`);
  });

  it('the root with nothing to remove is unchanged', () => {
    expect(redactUrl(`${ORIGIN}/`)).toBe(`${ORIGIN}/`);
  });

  it('the skip link fragment alone is dropped', () => {
    expect(redactUrl(`${ORIGIN}/#main`)).toBe(`${ORIGIN}/`);
  });

  it('a path the app never produces, carrying a decision id, becomes /[id]', () => {
    expect(redactUrl(`${ORIGIN}/8hY2kq0Lr4TzWm1aBc9D?invite=abc123#results`)).toBe(`${ORIGIN}/[id]`);
  });

  it('a deeper unknown path collapses to one /[id], so not even its depth leaks', () => {
    expect(redactUrl(`${ORIGIN}/spertahp_projects/8hY2kq0Lr4Tz/responses?invite=abc123#x`)).toBe(`${ORIGIN}/[id]`);
    expect(redactUrl(`${ORIGIN}/index.html?invite=abc123`)).toBe(`${ORIGIN}/[id]`);
  });

  it('drops credentials in the address, if any', () => {
    expect(redactUrl('https://user:secret@ahp.spertsuite.com/?invite=abc123')).toBe(`${ORIGIN}/`);
  });

  it('an address it cannot parse is replaced, never passed through', () => {
    expect(redactUrl('not a url ?invite=abc123')).toBe('/[id]');
  });
});

describe('beforeSend', () => {
  it('redacts page views and custom events alike, and never returns null', () => {
    for (const type of ['pageview', 'event'] as const) {
      const out = beforeSend({ type, url: `${ORIGIN}/8hY2kq0Lr4Tz?invite=abc123#main` });
      expect(out).toEqual({ type, url: `${ORIGIN}/[id]` });
    }
  });
});

describe('wiring', () => {
  const SRC = 'src';
  const self = 'src/lib/__tests__/siteAnalytics.test.ts';

  function walk(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
  }

  it('main.tsx mounts the redacting wrapper, never a bare <Analytics />', () => {
    const main = readFileSync('src/main.tsx', 'utf8');
    expect(main).toContain('<SiteAnalytics />');
    expect(main).not.toMatch(/<Analytics\b/);
    expect(main).not.toContain('@vercel/analytics');
  });

  it('@vercel/analytics is imported in exactly one file, siteAnalytics.ts', () => {
    const importers = walk(SRC)
      .filter((p) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(p))
      .map((p) => relative('.', p).split('\\').join('/'))
      // An import, a dynamic import or a require; prose naming the package (the changelog) is not one.
      .filter((p) => p !== self && /(?:from|import\s*\(?|require\()\s*['"]@vercel\/analytics/.test(readFileSync(p, 'utf8')));
    expect(importers).toEqual(['src/lib/siteAnalytics.ts']);
  });

  it('index.html loads no analytics script of its own, which would bypass the redaction', () => {
    const html = readFileSync('index.html', 'utf8');
    expect(html).not.toMatch(/vercel\/analytics|_vercel\/insights|vercel-scripts/);
  });
});
