// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it, expect } from 'vitest';

/**
 * ACCT26 T10: the SPERT® Suite account module, vendored byte for byte from the canonical copy in spert-suite-docs
 * (`suite/frame/spert-account.ts`, ACCOUNT-CONTRACT §13). Every word a signed-in or signed-out person sees about their
 * account comes from it, and William approved each one; a local edit would change approved words in one app only.
 *
 * If this fails because the canonical file changed (its ACCOUNT_VERSION rose): copy it again (`cp`), check `md5 -q`
 * against the md5 the campaign gives you, and update PINNED in the same commit. Never edit the vendored copy.
 */
const PINNED = '92b4b85e8e0f9dc1933775d96ffab478'; // ACCOUNT_VERSION 2 (D15: two upload-failure reasons)
const SRC = join(process.cwd(), 'src');
const VENDORED = join(SRC, 'lib', 'spert-account.ts');

/** A second copy anywhere under src/ would be a fork: it carries the module's own canonical banner. */
const BANNER = 'CANONICAL COPY: spert-suite-docs/suite/frame/spert-account.ts';

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

describe('the vendored account module', () => {
  it('is byte-identical to the canonical copy whose md5 is pinned here', () => {
    const md5 = createHash('md5').update(readFileSync(VENDORED)).digest('hex');
    expect(md5).toBe(PINNED);
  });

  it('exists once under src/ (no second copy carries its banner)', () => {
    const copies = filesUnder(SRC)
      .filter((f) => /\.(?:ts|tsx)$/.test(f) && !f.includes('__tests__'))
      .filter((f) => readFileSync(f, 'utf8').includes(BANNER))
      .map((f) => relative(SRC, f));
    expect(copies).toEqual(['lib/spert-account.ts']);
  });
});
