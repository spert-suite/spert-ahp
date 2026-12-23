// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.21.7 (A-01 C): the Leave decision button in the Sharing section.
 *  - The gate: offered when the signed-in person is a key of `members` and is NOT the `owner` field. Not "not the role
 *    'owner'": an entry saying 'owner' without the owner field can still leave. Never in local storage.
 *  - The confirm, in the ruled words; a refusal shown in the ruled words, and nothing else happens.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import { AuthContext } from '../../../contexts/AuthContext';
import { StorageContext } from '../../../contexts/StorageContext';
import type { CollaboratorRole, DecisionMembership, UseAHPReturn } from '../../../types/ahp';

vi.mock('../../../lib/callables', () => ({ callSendInvitationEmail: vi.fn() }));
vi.mock('../../../hooks/useProfiles', () => ({ useProfiles: () => ({}) }));

import SharingSection from '../SharingSection';
import { LeaveRefusal } from '../../../lib/leaveDecision';

afterEach(() => cleanup());

const ME = 'me';
const OWNER = 'the-owner';

interface Setup {
  mode?: 'cloud' | 'local';
  /** My role in collaborators[] (and members). */
  role: CollaboratorRole;
  /** The `owner` field; defaults to the other person. */
  ownerField?: string;
  membership?: DecisionMembership | null;
  leaveModel?: () => Promise<void>;
  title?: string;
  error?: string | null;
  /** false: the people are not known. */
  people?: boolean;
}

function setup({ mode = 'cloud', role, ownerField = OWNER, membership, leaveModel, title = 'Pick a vendor', error = null, people = true }: Setup) {
  const members: Record<string, CollaboratorRole> = { [OWNER]: 'owner', [ME]: role };
  const onLeft = vi.fn();
  const leave = vi.fn(leaveModel ?? (async () => {}));
  const ahpState = {
    modelId: 'm1',
    model: { title },
    loading: false,
    error,
    collaborators: people ? [
      { userId: OWNER, role: 'owner', isVoting: true },
      { userId: ME, role, isVoting: true },
    ] : [],
    membership: membership === undefined ? { owner: ownerField, members } : membership,
    leaveModel: leave,
    loadModel: vi.fn(async () => {}),
    storage: { listPendingInvites: vi.fn(async () => []) },
  } as unknown as UseAHPReturn;
  const auth = { user: { uid: ME }, loading: false, firebaseAvailable: true };
  const storageCtx = { mode, isCloudAvailable: true, cloudDataLoaded: true, setCloudDataLoaded: () => {} };
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AuthContext.Provider value={auth as never}>
        <StorageContext.Provider value={storageCtx as never}>{children}</StorageContext.Provider>
      </AuthContext.Provider>
    );
  }
  render(<SharingSection ahpState={ahpState} onLeft={onLeft} />, { wrapper: Wrapper });
  return { onLeft, leave };
}

const leaveButton = () => screen.queryByRole('button', { name: 'Leave decision' });

describe('the gate', () => {
  it.each(['editor', 'viewer'] as const)('%s: offered, under "This decision was shared with you."', (role) => {
    setup({ role });
    expect(screen.getByText('Sharing')).toBeTruthy();
    expect(screen.getByText('This decision was shared with you.')).toBeTruthy();
    expect(leaveButton()).not.toBeNull();
  });

  it('the owner field: not offered', () => {
    setup({ role: 'owner', ownerField: ME });
    expect(screen.getByText('Sharing')).toBeTruthy(); // the owner panel
    expect(leaveButton()).toBeNull();
  });

  it("the role 'owner' without the owner field: offered (it is the owner FIELD that decides)", () => {
    setup({ role: 'owner', ownerField: OWNER });
    expect(leaveButton()).not.toBeNull();
  });

  it('local storage: not offered', () => {
    setup({ mode: 'local', role: 'editor' });
    expect(leaveButton()).toBeNull();
  });

  it('no membership known yet (no snapshot): not offered', () => {
    setup({ role: 'editor', membership: null });
    expect(leaveButton()).toBeNull();
  });

  it('not a key of members: not offered', () => {
    setup({ role: 'editor', membership: { owner: OWNER, members: { [OWNER]: 'owner' } } });
    expect(leaveButton()).toBeNull();
  });
});

describe('“Couldn’t load sharing details”', () => {
  const box = () => screen.queryByText('Couldn’t load sharing details. Refresh the page to try again.');

  it('an error, and no people known: said', () => {
    setup({ role: 'owner', ownerField: ME, error: 'Model m1 not found', people: false });
    expect(box()).not.toBeNull();
  });

  it.each(['owner', 'editor'] as const)('an error of something else, the people known (%s): not said, and the section is there', (role) => {
    setup({ role, ownerField: role === 'owner' ? ME : OWNER, error: 'Save failed.' });
    expect(box()).toBeNull();
    expect(screen.queryByText('This decision was shared with you.') !== null).toBe(role === 'editor');
    expect(leaveButton() !== null).toBe(role === 'editor');
    expect(screen.queryByText('Sharing')).not.toBeNull();
  });

  it('no error, and no people known yet: not said', () => {
    setup({ role: 'owner', ownerField: ME, people: false });
    expect(box()).toBeNull();
  });
});

describe('the confirm', () => {
  it('asks, in the ruled words, and Cancel sends nothing', () => {
    const { leave } = setup({ role: 'editor' });
    fireEvent.click(leaveButton()!);
    const dialog = screen.getByRole('alertdialog', { name: 'Leave this decision?' });
    expect(
      within(dialog).getByText(
        'You will no longer see “Pick a vendor” or be able to open it. Its owner can add you back at any time, without asking you.',
      ),
    ).toBeTruthy();
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Leave decision', 'Cancel']);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(leave).not.toHaveBeenCalled();
  });

  it('confirmed: leaves, then reports the name for the Decisions notice', async () => {
    const { leave, onLeft } = setup({ role: 'viewer' });
    fireEvent.click(leaveButton()!);
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Leave decision' }));
    await waitFor(() => expect(onLeft).toHaveBeenCalledWith('Pick a vendor'));
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('an untitled decision is quoted as "Untitled decision"', () => {
    setup({ role: 'editor', title: '  ' });
    fireEvent.click(leaveButton()!);
    expect(screen.getByText(/You will no longer see “Untitled decision”/)).toBeTruthy();
  });
});

describe('a refusal is shown, never swallowed', () => {
  it.each([
    [Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }), 'the server refused it'],
    [Object.assign(new Error('offline'), { code: 'unavailable' }), 'the server could not be reached'],
    [new LeaveRefusal('not-member'), 'you are no longer a member of it'],
    [new LeaveRefusal('owner'), 'you are its owner'],
    [new Error('Some internal text'), 'something went wrong'],
  ])('%s → “%s”', async (err, reason) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { onLeft } = setup({ role: 'editor', leaveModel: async () => { throw err; } });
    fireEvent.click(leaveButton()!);
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Leave decision' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(`You couldn’t leave “Pick a vendor”: ${reason}. Nothing was changed.`);
    expect(onLeft).not.toHaveBeenCalled();
    expect(leaveButton(), 'the button is offered again').not.toBeNull();
  });
});
