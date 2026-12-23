// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

const own = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

/**
 * `next`, with every part of it that says the same as the same part of `prev` replaced by that part: a decision that
 * arrives again with nothing new in it is then the very object the page has, and nothing is drawn or worked out again
 * (v0.23.6). For plain data. The order of an object's keys says nothing, and a key that holds undefined is no key.
 */
export function keepSame<T>(prev: unknown, next: T): T {
  if (Object.is(prev, next)) return next;
  if (typeof prev !== 'object' || prev === null || typeof next !== 'object' || next === null) return next;
  if (Array.isArray(prev) !== Array.isArray(next)) return next;
  const [a, b] = [prev as Record<string, unknown>, next as Record<string, unknown>];
  const out: Record<string, unknown> = Array.isArray(next) ? ([] as never) : {};
  let same = Object.keys(a).every((k) => own(b, k) || a[k] === undefined);
  for (const k of Object.keys(b)) {
    const was = own(a, k) ? a[k] : undefined;
    out[k] = keepSame(was, b[k]);
    if (!Object.is(out[k], was)) same = false;
  }
  return (same ? prev : out) as T;
}
