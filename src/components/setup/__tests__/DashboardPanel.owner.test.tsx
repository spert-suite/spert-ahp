// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect, vi, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { AuthContext } from '../../../contexts/AuthContext';
import { StorageContext } from '../../../contexts/StorageContext';
import DashboardPanel from '../DashboardPanel';
import { TILE_CORNER_SLOT } from '../tileCorner';
import type { CollaboratorRole, ModelIndexEntry, UseAHPReturn } from '../../../types/ahp';

/**
 * The tile's ONE corner icon.
 *  - v0.21.2 (FRAME26 follow-up A1): Delete only on the decisions you own in cloud storage; every tile in local storage.
 *  - v0.21.8 (A-01 tile Leave): the OWNER FIELD decides, never the role. Any other cloud member gets Leave, in Delete's
 *    slot, at Delete's size, and never both. The glyph is the suite's door-and-arrow.
 */
afterEach(() => cleanup());

const ME = 'me';

function tile(title: string, role: CollaboratorRole, order: number, owner?: string): ModelIndexEntry {
  const e: ModelIndexEntry = { modelId: `m-${title}`, title, status: 'open', createdAt: 1_790_000_000_000, order, role };
  if (owner !== undefined) e.owner = owner;
  return e;
}

const MODELS = [
  tile('Owned', 'owner', 0, ME),
  tile('Edited', 'editor', 1, 'them'),
  tile('Viewed', 'viewer', 2, 'them'),
];

function setup(mode: 'cloud' | 'local', models: ModelIndexEntry[], signedIn = true) {
  const storage = {
    listModels: vi.fn(async () => models),
    reorderModels: vi.fn(async () => {}),
    deleteModel: vi.fn(async () => {}),
  };
  const ahpState = {
    storage,
    loadModel: vi.fn(async () => {}),
    createModel: vi.fn(async () => {}),
    leaveModel: vi.fn(async () => {}),
  } as unknown as UseAHPReturn;
  const auth = { user: mode === 'cloud' && signedIn ? { uid: ME } : null, loading: false, firebaseAvailable: false };
  const storageCtx = { adapter: storage, mode, isCloudAvailable: mode === 'cloud', cloudDataLoaded: true, setCloudDataLoaded: () => {} };
  function Wrapper({ children }: { children: ReactNode }) {
    return (
      <AuthContext.Provider value={auth as never}>
        <StorageContext.Provider value={storageCtx as never}>{children}</StorageContext.Provider>
      </AuthContext.Provider>
    );
  }
  render(<DashboardPanel ahpState={ahpState} userId={ME} onDecisionOpened={() => {}} />, { wrapper: Wrapper });
}

const trash = (title: string) => screen.queryByRole('button', { name: `Delete decision: ${title}` });
const leave = (title: string) => screen.queryByRole('button', { name: `Leave decision: ${title}` });
const loaded = (title: string) => screen.findByRole('button', { name: `Load decision: ${title}` });

describe('the tile’s delete button', () => {
  it('cloud: only on the tile you own (by the owner field), not on the ones you edit or view', async () => {
    setup('cloud', MODELS);
    await loaded('Owned');
    expect(trash('Owned')).not.toBeNull();
    expect(trash('Edited')).toBeNull();
    expect(trash('Viewed')).toBeNull();
  });

  it('local: on every tile, whatever role the entry carries (local storage is unchanged)', async () => {
    setup('local', MODELS);
    await loaded('Owned');
    expect(trash('Owned')).not.toBeNull();
    expect(trash('Edited')).not.toBeNull();
    expect(trash('Viewed')).not.toBeNull();
  });
});

describe('the tile’s Leave (v0.21.8)', () => {
  it('a cloud member who is not the owner gets Leave, named for the decision, and no Delete', async () => {
    setup('cloud', MODELS);
    await loaded('Edited');
    for (const t of ['Edited', 'Viewed']) {
      const b = leave(t);
      expect(b, t).not.toBeNull();
      expect(b!.getAttribute('title')).toBe('Leave decision');
      expect(trash(t), t).toBeNull();
    }
  });

  it('the owner (by the owner field) gets Delete and no Leave', async () => {
    setup('cloud', MODELS);
    await loaded('Owned');
    expect(trash('Owned')).not.toBeNull();
    expect(leave('Owned')).toBeNull();
  });

  it('local storage: Delete and no Leave on every tile, even one whose entry carries another owner', async () => {
    setup('local', [...MODELS, tile('Foreign', 'editor', 3, 'them')]);
    await loaded('Owned');
    for (const t of ['Owned', 'Edited', 'Viewed', 'Foreign']) {
      expect(trash(t), t).not.toBeNull();
      expect(leave(t), t).toBeNull();
    }
  });

  it('the owner FIELD decides, not the role: role "owner" without being the owner field gets Leave', async () => {
    setup('cloud', [tile('Co-owned', 'owner', 0, 'them')]);
    await loaded('Co-owned');
    expect(leave('Co-owned')).not.toBeNull();
    expect(trash('Co-owned')).toBeNull();
  });

  it('the owner field is the owner even when the entry’s role says editor', async () => {
    setup('cloud', [tile('Mine', 'editor', 0, ME)]);
    await loaded('Mine');
    expect(trash('Mine')).not.toBeNull();
    expect(leave('Mine')).toBeNull();
  });

  it('an empty owner field (the admin hold) and a missing one: Leave, so the remaining members can go', async () => {
    setup('cloud', [tile('Held', 'editor', 0, ''), tile('Ownerless', 'owner', 1)]);
    await loaded('Held');
    for (const t of ['Held', 'Ownerless']) {
      expect(leave(t), t).not.toBeNull();
      expect(trash(t), t).toBeNull();
    }
  });

  it('cloud with no one signed in: neither icon', async () => {
    setup('cloud', MODELS, false);
    await loaded('Owned');
    for (const t of ['Owned', 'Edited']) {
      expect(trash(t), t).toBeNull();
      expect(leave(t), t).toBeNull();
    }
  });

  it('an untitled decision is named as its tile names it', async () => {
    setup('cloud', [tile('', 'editor', 0, 'them')]);
    await loaded('Untitled decision');
    expect(leave('Untitled decision')).not.toBeNull();
  });
});

describe('Delete’s slot', () => {
  it('Leave and Delete both carry the shared slot classes: the same corner, the same size', async () => {
    expect(TILE_CORNER_SLOT).toBe('absolute top-3 right-3 rounded p-1');
    setup('cloud', MODELS);
    await loaded('Owned');
    const slot = TILE_CORNER_SLOT.split(' ');
    for (const b of [trash('Owned')!, leave('Edited')!]) {
      for (const c of slot) expect(b.classList.contains(c), `${b.getAttribute('aria-label')} has ${c}`).toBe(true);
    }
    const svgClass = (b: HTMLElement) => b.querySelector('svg')!.getAttribute('class');
    expect(svgClass(leave('Edited')!)).toBe(svgClass(trash('Owned')!));
    expect(svgClass(leave('Edited')!)).toBe('h-4 w-4');
  });

  it('each tile holds exactly one corner button', async () => {
    setup('cloud', MODELS);
    await loaded('Owned');
    for (const t of ['Owned', 'Edited', 'Viewed']) {
      const tileEl = screen.getByRole('button', { name: `Load decision: ${t}` });
      expect(tileEl.querySelectorAll('button').length, t).toBe(1);
    }
  });

  it('both icons are grey at rest and red on hover AND keyboard focus', async () => {
    setup('cloud', MODELS);
    await loaded('Owned');
    for (const b of [trash('Owned')!, leave('Edited')!]) {
      for (const c of ['text-gray-300', 'hover:text-red-500', 'focus-visible:text-red-500', 'focus-visible:bg-red-50', 'dark:focus-visible:text-red-400']) {
        expect(b.classList.contains(c), `${b.getAttribute('aria-label')} has ${c}`).toBe(true);
      }
    }
  });
});

describe('the Leave glyph', () => {
  it('is the suite’s door-and-arrow: 24-unit box, unfilled, a 2.25 round stroke, and exactly its three elements', async () => {
    setup('cloud', MODELS);
    await loaded('Edited');
    const svg = leave('Edited')!.querySelector('svg')!;
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('fill')).toBe('none');
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(svg.getAttribute('stroke-width')).toBe('2.25');
    expect(svg.getAttribute('stroke-linecap')).toBe('round');
    expect(svg.getAttribute('stroke-linejoin')).toBe('round');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect([...svg.children].map((c) => c.tagName.toLowerCase())).toEqual(['path', 'polyline', 'line']);
    expect(svg.querySelector('path')!.getAttribute('d')).toBe('M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4');
    expect(svg.querySelector('polyline')!.getAttribute('points')).toBe('16 17 21 12 16 7');
    const line = svg.querySelector('line')!;
    expect(['x1', 'y1', 'x2', 'y2'].map((a) => line.getAttribute(a))).toEqual(['21', '12', '9', '12']);
  });
});
