// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, beforeEach } from 'vitest';
import { hasAcceptedCurrentTos, pendingAcceptanceWriteFor, readPendingAcceptanceWrite, recordLocalAcceptance } from '../consent';

// The stored values are literals on purpose: each names a real edition. A user
// who accepted the October 26, 2026 editions must be asked again for the
// December 31, 2026 editions; one who accepted December 31 must not be.
describe('consent — local acceptance record', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('asks again when the stored acceptance is the October 26, 2026 edition', () => {
    localStorage.setItem('ahp/tos-accepted-version', '10-26-2026');
    expect(hasAcceptedCurrentTos()).toBe(false);
  });

  it('does not ask again when the stored acceptance is the December 31, 2026 edition', () => {
    localStorage.setItem('ahp/tos-accepted-version', '12-31-2026');
    expect(hasAcceptedCurrentTos()).toBe(true);
  });

  it('asks when nothing has been accepted on this device', () => {
    expect(hasAcceptedCurrentTos()).toBe(false);
  });

  it('records the current edition, which then counts as accepted', () => {
    recordLocalAcceptance();
    expect(localStorage.getItem('ahp/tos-accepted-version')).toBe('12-31-2026');
    expect(hasAcceptedCurrentTos()).toBe(true);
  });
});

// An acceptance still to be written counts only for its own person and its own edition.
describe('consent — the note of an acceptance still to be written', () => {
  const note = (v: unknown) => localStorage.setItem('ahp/tos-write-pending', typeof v === 'string' ? v : JSON.stringify(v));
  beforeEach(() => {
    localStorage.clear();
  });

  it('counts for its own person and the December 31, 2026 edition', () => {
    note({ uid: 'ana', version: '12-31-2026' });
    expect(pendingAcceptanceWriteFor('ana')).toBe(true);
    expect(pendingAcceptanceWriteFor('ben')).toBe(false);
  });

  it('does not count when it is for the October 26, 2026 edition', () => {
    note({ uid: 'ana', version: '10-26-2026' });
    expect(pendingAcceptanceWriteFor('ana')).toBe(false);
  });

  it('a bare uid (v0.23.0, v0.23.1) stays a note for the October 26, 2026 edition, and does not count', () => {
    note('ana');
    expect(readPendingAcceptanceWrite()).toEqual({ uid: 'ana', version: '10-26-2026' });
    expect(pendingAcceptanceWriteFor('ana')).toBe(false);
  });
});
