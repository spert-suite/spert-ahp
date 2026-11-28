// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import VoterBreakdownCard from '../VoterBreakdownCard';
import { voterLabel } from '../voterLabel';
import type { ProfileInfo } from '../../../hooks/useProfiles';

/**
 * v0.21.2 (FRAME26 follow-up A3; William's words W4, 2026-11-28): your own Individual Voter Rankings card reads "You"
 * when you have no display name, which is always so in local storage. It read the first eight characters of the
 * browser's internal id, "user-179…". The radar chart's legend uses the same `voterLabel`.
 */
afterEach(() => cleanup());

const LOCAL_ID = 'user-1790000000000-abc123';

function card(userId: string, currentUserId: string, profile?: ProfileInfo) {
  render(
    <VoterBreakdownCard
      userId={userId}
      currentUserId={currentUserId}
      profile={profile}
      factorWeights={undefined}
      alternativeScores={undefined}
      cr={undefined}
      incompleteCriteria={[]}
      criteriaItems={[]}
      alternativeItems={[]}
    />,
  );
  return screen.getByRole('button');
}

describe('the name on a voter card', () => {
  it('your own card, with no display name: "You"', () => {
    const b = card(LOCAL_ID, LOCAL_ID);
    expect(b.textContent).toContain('You');
    expect(b.textContent).not.toContain('user-179');
  });

  it('another voter with no profile: the shortened id, as before', () => {
    expect(card('abcdefghijklmnop', LOCAL_ID).textContent).toContain('abcdefgh…');
  });

  it('a voter with a display name, yourself included: the name', () => {
    expect(card(LOCAL_ID, LOCAL_ID, { displayName: 'Pat Lee', email: '' }).textContent).toContain('Pat Lee');
  });
});

describe('voterLabel, shared with the radar legend', () => {
  it.each([
    ['me', 'Pat Lee', 'me', 'Pat Lee'],
    ['me', undefined, 'me', 'You'],
    ['me', '  ', 'me', 'You'],
    ['abcdefghijk', undefined, 'me', 'abcdefgh…'],
  ])('voterLabel(%j, %j, %j) is %j', (id, name, current, want) => {
    expect(voterLabel(id, name, current)).toBe(want);
  });
});
