// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * v0.23.3's tests: decisions that can be compared, in either storage, and the page's own controls for them. The App, its
 * providers and both adapters are real; only Firebase is fake (harness.tsx). Nothing here is mocked for the rules under
 * test, so a test says what a person would see and what is stored.
 */
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, vi } from 'vitest';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import type { CollaboratorRole, ComparisonMap, ItemOrder, ModelDoc, StructuredItem } from '../../types/ahp';
import { fake, readDoc, seedDoc } from '../fakes/fakeFirestore';
import { chip, flush, h1, makeUser, mountApp, openTile, seedAcceptance, seedAccountDecision, seedAdopted, seedBrowserDecision, signInInteractive } from './harness';

export type Store = 'browser' | 'account';
export const STORES: readonly Store[] = ['browser', 'account'];
export const wait = (ms: number) => act(async () => { await new Promise((r) => setTimeout(r, ms)); });

const item = (label: string): StructuredItem => ({ id: `id-${label}`, label, description: '' });
const LOCAL_USER = 'user-local-1';

export interface Comparable {
  id: string;
  title: string;
  factors?: string[];
  alternatives?: string[];
  meta?: Partial<ModelDoc>;
  comparisons?: { criteria?: ComparisonMap; factors?: Record<string, ComparisonMap> };
  /** Account only: ana's role in a decision ben owns. */
  as?: CollaboratorRole;
}

/** Seeds one decision with factors and alternatives (Cost, Risk; A, B). */
export async function seedComparable(store: Store, d: Comparable): Promise<void> {
  const criteria = (d.factors ?? ['Cost', 'Risk']).map(item);
  const alternatives = (d.alternatives ?? ['A', 'B']).map(item);
  const criteriaMatrix = d.comparisons?.criteria ?? {};
  const alternativeMatrices = Object.fromEntries(Object.entries(d.comparisons?.factors ?? {}).map(([f, c]) => [`id-${f}`, c]));
  if (store === 'browser') {
    await seedBrowserDecision(d.title, LOCAL_USER, d.id);
    const local = new LocalStorageAdapter();
    await local.updateStructure(d.id, { criteria, alternatives, structureVersion: 1 });
    await local.updateModel(d.id, { completionTier: 4, ...d.meta });
    await local.updateResponse(d.id, LOCAL_USER, { criteriaMatrix, alternativeMatrices });
    return;
  }
  const shared = d.as && d.as !== 'owner';
  seedAccountDecision(d.id, d.title, shared ? 'ben' : 'ana', shared ? { ana: d.as as 'editor' | 'viewer' } : {});
  const path = `spertahp_projects/${d.id}`;
  const doc = readDoc(path)!;
  const responses = doc['responses'] as Record<string, object>;
  seedDoc(path, {
    ...doc, criteria, alternatives, completionTier: 4, ...d.meta,
    responses: { ...responses, ana: { ...responses['ana'], criteriaMatrix, alternativeMatrices } },
  });
}

/** Mounts the page at its Decisions list, signed in as ana for the account. */
export async function mountAt(store: Store): Promise<void> {
  seedAdopted(store === 'account' ? 'cloud' : 'local');
  if (store === 'browser') {
    mountApp();
    await flush();
    return;
  }
  seedAcceptance('ana');
  seedAcceptance('ben');
  mountApp();
  await flush();
  await signInInteractive(makeUser('ana'));
  if (document.querySelector('[data-sf="account"]')) fireEvent.keyDown(document, { key: 'Escape' });
  await flush();
}

/** Seeds, mounts and opens Plan. */
export async function openPlan(store: Store, ...decisions: Comparable[]): Promise<void> {
  for (const d of decisions) await seedComparable(store, d);
  await mountAt(store);
  await openTile('Plan');
  expect(h1()).toBe('Plan');
}

export const go = async (page: string) => {
  await act(async () => { fireEvent.click(within(screen.getByRole('navigation')).getByRole('button', { name: page })); });
};
export const brand = async () => { await act(async () => { fireEvent.click(document.querySelector('.sf-brand')!); }); };
/** A layer's button on the Compare page: 'Decision Factors', or a factor. */
export const layer = async (name: string) => { await act(async () => { fireEvent.click(screen.getByRole('button', { name })); }); };
/** Sets the nth pair on the page to 5. */
export const rate = async (nth = 0) => {
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Set comparison to position -4' })[nth]!); });
};
export const completed = () => /\((\d+\/\d+) completed\)/.exec(document.querySelector('main')!.textContent!)?.[1] ?? null;
export const pageText = () => document.querySelector('main')!.textContent!;

export interface StoredComparisons { criteria: ComparisonMap; factors: Record<string, ComparisonMap> }
/** The person's comparisons as stored, by factor label. */
export function stored(store: Store, id: string): StoredComparisons {
  const r = store === 'browser'
    ? JSON.parse(localStorage.getItem(`ahp/models/${id}/responses/${LOCAL_USER}`)!)
    : (readDoc(`spertahp_projects/${id}`)!['responses'] as Record<string, { criteriaMatrix: ComparisonMap; alternativeMatrices: Record<string, ComparisonMap> }>)['ana'];
  const factors = r.alternativeMatrices as Record<string, ComparisonMap>;
  return { criteria: r.criteriaMatrix, factors: Object.fromEntries(Object.entries(factors).map(([k, v]) => [k.replace('id-', ''), v])) };
}
type Answers = { criteriaMatrix: ComparisonMap; alternativeMatrices: Record<string, ComparisonMap>; itemOrder?: ItemOrder; orderBefore?: ItemOrder };
/**
 * A response's comparisons by the names of their two items, whatever places they are stored at: 'Cost: A>B' is 5 when A
 * was set over B by 5, and so is 'Cost: B>A' when that is 1/5. Always the direction whose value is 1 or more. It does
 * not use core/answerOrder.ts, which it is here to judge.
 */
export function byName(r: Answers, list: { criteria: StructuredItem[]; alternatives: StructuredItem[] }): Record<string, number> {
  const ids = (x: StructuredItem[]) => x.map((i) => i.id);
  const order = r.itemOrder ?? r.orderBefore ?? { criteria: ids(list.criteria), alternatives: ids(list.alternatives) };
  const out: Record<string, number> = {};
  const add = (name: string, m: ComparisonMap, of: string[]) => {
    for (const [key, v] of Object.entries(m)) {
      const [a, b] = key.split(',').map((n) => (of[Number(n)] ?? `nothing at ${n}`).replace('id-', '')) as [string, string];
      out[v >= 1 ? `${name}: ${a}>${b}` : `${name}: ${b}>${a}`] = Math.round((v >= 1 ? v : 1 / v) * 1e6) / 1e6;
    }
  };
  add('Factors', r.criteriaMatrix, order.criteria);
  for (const [f, m] of Object.entries(r.alternativeMatrices)) add(f.replace('id-', ''), m, order.alternatives);
  return out;
}
/** A person's stored response, as it is. */
export function storedResponse(store: Store, id: string, uid = 'ana'): Answers & { lastModifiedAt: number } {
  return store === 'browser'
    ? JSON.parse(localStorage.getItem(`ahp/models/${id}/responses/${LOCAL_USER}`)!)
    : (readDoc(`spertahp_projects/${id}`)!['responses'] as Record<string, Answers & { lastModifiedAt: number }>)[uid]!;
}
export const storedByName = (store: Store, id: string, uid = 'ana') =>
  byName(storedResponse(store, id, uid), store === 'browser' ? JSON.parse(localStorage.getItem(`ahp/models/${id}/structure`)!) : (readDoc(`spertahp_projects/${id}`) as never));
/** The rows of the matrix on the page, in the same words as `byName`, without the layer's name. */
export function shownByName(): Record<string, number> {
  const out: Record<string, number> = {};
  for (const slider of document.querySelectorAll('main input[type=range]')) {
    const [, a, b] = /comparison: (.*) vs (.*)$/.exec(slider.getAttribute('aria-label')!)!;
    const words = slider.closest('.comparison-slider-wrap')!.nextElementSibling!.textContent!;
    const value = /\((?:1\/)?(\d+)\)/.exec(words);
    if (value) out[words.startsWith(`${b} `) ? `${b}>${a}` : `${a}>${b}`] = Number(value[1]);
  }
  return out;
}

export function storedMeta(store: Store, id: string): ModelDoc {
  return store === 'browser' ? JSON.parse(localStorage.getItem(`ahp/models/${id}/meta`)!) : (readDoc(`spertahp_projects/${id}`) as unknown as ModelDoc);
}
export function storedLabels(store: Store, id: string): string {
  const s = store === 'browser' ? JSON.parse(localStorage.getItem(`ahp/models/${id}/structure`)!) : readDoc(`spertahp_projects/${id}`)!;
  const names = (x: StructuredItem[]) => x.map((i) => i.label).join();
  return `${names(s.criteria)} / ${names(s.alternatives)}`;
}

/** Types into a text field and leaves it. */
export async function typeInto(field: HTMLElement, value: string, leave = true): Promise<void> {
  await act(async () => { fireEvent.focus(field); fireEvent.change(field, { target: { value } }); });
  if (leave) await act(async () => { fireEvent.blur(field); });
}
export const factorField = (n: number) => screen.getByLabelText(`Decision Factor ${n} label`) as HTMLInputElement;
export const titleField = () => screen.getByLabelText('Title') as HTMLInputElement;
/** Clicks "Remove" beside the item with this name. */
export const removeNamed = async (label: string) => {
  const field = [...document.querySelectorAll<HTMLInputElement>('input[name=itemLabel]')].find((i) => i.value === label)!;
  await act(async () => { fireEvent.click(within(field.parentElement!).getByTitle('Remove')); });
};
/** Drags an item by its handle with the keyboard, `rows` down or up. jsdom has no layout, so each row is given a place. */
export const dragNamed = async (label: string, rows: number) => {
  const fields = () => [...document.querySelectorAll<HTMLInputElement>('input[name=itemLabel]')];
  const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const top = fields().findIndex((f) => this.contains(f) || f.parentElement!.contains(this)) * 40;
    return { x: 0, y: top, top, left: 0, right: 300, bottom: top + 36, width: 300, height: 36, toJSON: () => ({}) };
  });
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const press = async (on: Element | Document, code: string) => {
    await act(async () => { on.dispatchEvent(new KeyboardEvent('keydown', { code, key: code, bubbles: true, cancelable: true })); });
    await wait(40);
  };
  const handle = within(fields().find((f) => f.value === label)!.parentElement!).getByTitle('Drag to reorder');
  handle.focus();
  await press(handle, 'Space');
  for (let i = 0; i < Math.round((Math.abs(rows) * 40) / 25); i++) await press(document, rows > 0 ? 'ArrowDown' : 'ArrowUp');
  await press(document, 'Space');
  await wait(60);
  rect.mockRestore();
};
export const removeItem = async (nth: number) => { await act(async () => { fireEvent.click(screen.getAllByTitle('Remove')[nth]!); }); };
export const addItem = async (kind: 'decision factor' | 'alternative', label: string) => {
  const field = screen.getByLabelText(`Add ${kind}`);
  await act(async () => { fireEvent.change(field, { target: { value: label } }); });
  await act(async () => { fireEvent.keyDown(field, { key: 'Enter' }); });
};

export interface HeldDecision { meta: ModelDoc; structure: { criteria: StructuredItem[] }; responses: Record<string, { criteriaMatrix: ComparisonMap; alternativeMatrices: Record<string, ComparisonMap> }> }
/** Ana's held decisions, by the decision they came from. */
export function held(): Record<string, HeldDecision> {
  const out: Record<string, HeldDecision> = {};
  for (const k of Object.keys(localStorage).filter((x) => x.startsWith('ahp/acct/held/ana/'))) {
    const h = JSON.parse(localStorage.getItem(k)!) as { sourceId: string; bundle: HeldDecision };
    out[h.sourceId] = h.bundle;
  }
  return out;
}
/** Clicks Sign out and returns the question, or null when nothing was asked. */
export async function signOutAsks(): Promise<HTMLElement | null> {
  if (!document.querySelector('[data-sf="account"]')) fireEvent.click(chip());
  const dialog = document.querySelector('[data-sf="account"]') as HTMLElement;
  await act(async () => { fireEvent.click(within(dialog).getByRole('button', { name: 'Sign out' })); });
  await waitFor(() => expect(screen.queryByRole('alertdialog') ?? (chip().getAttribute('aria-label') === 'Sign in' ? chip() : null)).not.toBeNull(), { timeout: 8000 });
  return screen.queryByRole('alertdialog');
}
export { fake };
