// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

/**
 * An in-memory `firebase/firestore` that enforces AHP's rules as written (spert-landing-page `firestore.rules`
 * :1185-1262 for `spertahp_projects`, :1271-1278 for profiles and settings, and the `users/{uid}` record), ACCT26.
 *
 * The one property the account contract's T4 rests on (§7.1): a `get` of a MISSING project is refused with
 * `permission-denied`, exactly like a `get` of another account's. A permissive mock that answers "not found" would let a
 * retry tell the two apart, which the real rules never do. `fakeFirestore.test.ts` holds that property and the create
 * rule.
 *
 * Use: `vi.mock('firebase/firestore', async () => (await import('<path>/fakes/fakeFirestore')).firestoreModule)`, and
 * set `fake.authUid` (or use fakeAuth, which keeps it in step). The state is module-level; call `resetFake()` first.
 */

type Data = Record<string, unknown>;

export interface FakeState {
  docs: Map<string, Data>;
  authUid: string | null;
  /** Reads from the server reject `unavailable`; `getDocs` answers from the (empty) memory cache, as the SDK does. */
  offline: boolean;
  /** Writes never settle (offline writes under memoryLocalCache), or reject `unavailable`. */
  writes: 'ok' | 'hang' | 'fail';
  /** Every write that reached the "server", in order: `set|update|delete <path>`. Refused writes are not logged. */
  log: string[];
  /** Hold every `getDoc` of a `users/*` path until `releaseUsersRead()` (an asynchronous Terms check, T8). */
  holdUsersReads: boolean;
}

export const fake: FakeState = {
  docs: new Map(),
  authUid: null,
  offline: false,
  writes: 'ok',
  log: [],
  holdUsersReads: false,
};

let heldUserReads: (() => void)[] = [];

export function releaseUsersRead(): void {
  const r = heldUserReads;
  heldUserReads = [];
  r.forEach((f) => f());
}

export function resetFake(): void {
  fake.docs = new Map();
  fake.authUid = null;
  fake.offline = false;
  fake.writes = 'ok';
  fake.log = [];
  fake.holdUsersReads = false;
  heldUserReads = [];
}

export function seedDoc(path: string, data: Data): void {
  fake.docs.set(path, structuredClone(data));
}

export function readDoc(path: string): Data | undefined {
  const d = fake.docs.get(path);
  return d ? structuredClone(d) : undefined;
}

function denied(): Error {
  return Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
}
function unavailable(): Error {
  return Object.assign(new Error('Failed to get document because the client is offline.'), { code: 'unavailable' });
}

// ── References ───────────────────────────────────────────────────────────────────────────────────────────────────

interface DocRef { kind: 'doc'; path: string; id: string; col: string }
interface ColRef { kind: 'col'; path: string }
interface Where { kind: 'where'; field: string; op: string; value: unknown }
interface Query { kind: 'query'; col: ColRef; wheres: Where[] }

const DELETE = { __fakeDelete: true };
const SERVER_TS = { __fakeServerTimestamp: true };

function members(d: Data | undefined): Record<string, string> {
  const m = d?.['members'];
  return m && typeof m === 'object' ? (m as Record<string, string>) : {};
}

// ── The rules ────────────────────────────────────────────────────────────────────────────────────────────────────

function canGet(ref: DocRef, existing: Data | undefined): boolean {
  const uid = fake.authUid;
  if (!uid) return false;
  if (ref.col === 'spertahp_projects') return existing !== undefined && uid in members(existing);
  if (ref.col === 'spertahp_settings' || ref.col === 'users') return ref.id === uid;
  if (ref.col === 'spertahp_profiles' || ref.col === 'spertsuite_profiles') return true;
  return false;
}

const OWNER_ONLY_FIELDS = ['owner', 'resultsVisibility', 'synthesis', 'publishedSynthesisId'];

/** An editor may change anything but the owner-only fields, and may never add a member or move the owner. */
function editorMayWrite(existing: Data, next: Data): boolean {
  const changed = (k: string) => JSON.stringify(existing[k]) !== JSON.stringify(next[k]);
  if (OWNER_ONLY_FIELDS.some(changed)) return false;
  const before = members(existing);
  return Object.keys(members(next)).every((k) => k in before);
}

/** A viewer may only leave: their own members entry goes, nothing else in `members` changes. */
function viewerMayLeave(uid: string, existing: Data, next: Data): boolean {
  const after = members(next);
  return !(uid in after) && Object.keys(after).length === Object.keys(members(existing)).length - 1;
}

function canWriteProject(uid: string, existing: Data | undefined, next: Data | null): boolean {
  if (next === null) return existing !== undefined && members(existing)[uid] === 'owner';
  if (existing === undefined) {
    const m = members(next);
    return next['owner'] === uid && m[uid] === 'owner' && Object.keys(m).length === 1;
  }
  const role = members(existing)[uid];
  if (role === 'owner') return true;
  if (role === 'editor') return editorMayWrite(existing, next);
  return role === 'viewer' && viewerMayLeave(uid, existing, next);
}

function canWrite(ref: DocRef, existing: Data | undefined, next: Data | null): boolean {
  const uid = fake.authUid;
  if (!uid) return false;
  if (ref.col === 'spertahp_projects') return canWriteProject(uid, existing, next);
  return ['spertahp_settings', 'users', 'spertahp_profiles', 'spertsuite_profiles'].includes(ref.col) && ref.id === uid;
}

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────────────────────────

function applyUpdate(base: Data, patch: Data): Data {
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(patch)) {
    const parts = k.split('.');
    let cur: Data = out;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i]!;
      if (typeof cur[p] !== 'object' || cur[p] === null) cur[p] = {};
      cur = cur[p] as Data;
    }
    const last = parts[parts.length - 1]!;
    if (v === DELETE) delete cur[last];
    else cur[last] = v === SERVER_TS ? Date.now() : structuredClone(v);
  }
  return out;
}

function stamp(d: Data): Data {
  const out: Data = {};
  for (const [k, v] of Object.entries(d)) out[k] = v === SERVER_TS ? Date.now() : v;
  return structuredClone(out);
}

function snap(ref: DocRef, data: Data | undefined) {
  return { id: ref.id, ref, exists: () => data !== undefined, data: () => (data ? structuredClone(data) : undefined) };
}

function settle<T>(value: () => T): Promise<T> {
  if (fake.writes === 'hang') return new Promise<T>(() => {});
  if (fake.writes === 'fail') return Promise.reject(unavailable());
  try {
    return Promise.resolve(value());
  } catch (e) {
    return Promise.reject(e);
  }
}

function commitWrite(ref: DocRef, next: Data | null): void {
  const existing = fake.docs.get(ref.path);
  if (!canWrite(ref, existing, next)) throw denied();
  if (next === null) {
    fake.docs.delete(ref.path);
    fake.log.push(`delete ${ref.path}`);
  } else {
    fake.docs.set(ref.path, next);
    fake.log.push(`${existing ? 'update' : 'set'} ${ref.path}`);
  }
}

function runQuery(q: Query | ColRef) {
  const col = q.kind === 'query' ? q.col : q;
  const wheres = q.kind === 'query' ? q.wheres : [];
  const uid = fake.authUid;
  if (!uid) throw denied();
  if (col.path === 'spertahp_projects') {
    // The list rule: the query's filter must prove membership.
    const w = wheres.find((x) => x.field === `members.${uid}`);
    if (!w) throw denied();
  }
  const out: ReturnType<typeof snap>[] = [];
  for (const [path, data] of fake.docs) {
    const [c, id] = path.split('/') as [string, string];
    if (c !== col.path) continue;
    const ok = wheres.every((w) => {
      const v = w.field.split('.').reduce<unknown>((acc, p) => (acc as Data | undefined)?.[p], data);
      return w.op === 'in' ? (w.value as unknown[]).includes(v) : w.op === '==' ? v === w.value : true;
    });
    if (ok) out.push(snap({ kind: 'doc', path, id, col: c }, data));
  }
  return {
    docs: out,
    size: out.length,
    empty: out.length === 0,
    forEach: (fn: (s: ReturnType<typeof snap>) => void) => out.forEach(fn),
    metadata: { fromCache: false },
  };
}

function emptyResult() {
  return { docs: [], size: 0, empty: true, forEach: () => {}, metadata: { fromCache: true } };
}

// ── The module ───────────────────────────────────────────────────────────────────────────────────────────────────

export const firestoreModule = {
  doc: (_db: unknown, col: string, id: string): DocRef => ({ kind: 'doc', path: `${col}/${id}`, id, col }),
  collection: (_db: unknown, path: string): ColRef => ({ kind: 'col', path }),
  where: (field: string, op: string, value: unknown): Where => ({ kind: 'where', field, op, value }),
  query: (col: ColRef, ...wheres: Where[]): Query => ({ kind: 'query', col, wheres }),
  deleteField: () => DELETE,
  serverTimestamp: () => SERVER_TS,
  initializeFirestore: () => ({}),
  memoryLocalCache: () => ({}),

  async getDoc(ref: DocRef) {
    if (fake.offline) throw unavailable();
    if (fake.holdUsersReads && ref.col === 'users') await new Promise<void>((r) => heldUserReads.push(r));
    const existing = fake.docs.get(ref.path);
    if (!canGet(ref, existing)) throw denied();
    return snap(ref, existing);
  },
  async getDocFromServer(ref: DocRef) {
    return firestoreModule.getDoc(ref);
  },
  async getDocs(q: Query | ColRef) {
    if (fake.offline) return emptyResult();
    return runQuery(q);
  },
  async getDocsFromServer(q: Query | ColRef) {
    if (fake.offline) throw unavailable();
    return runQuery(q);
  },
  setDoc(ref: DocRef, data: Data, opts?: { merge?: boolean }): Promise<void> {
    return settle(() => {
      const existing = fake.docs.get(ref.path);
      const next = opts?.merge && existing ? applyUpdate(existing, data) : stamp(data);
      commitWrite(ref, next);
    });
  },
  updateDoc(ref: DocRef, patch: Data): Promise<void> {
    return settle(() => {
      const existing = fake.docs.get(ref.path);
      if (!existing) throw Object.assign(new Error('No document to update'), { code: 'not-found' });
      commitWrite(ref, applyUpdate(existing, patch));
    });
  },
  deleteDoc(ref: DocRef): Promise<void> {
    return settle(() => commitWrite(ref, null));
  },
  writeBatch() {
    const ops: (() => void)[] = [];
    return {
      update: (ref: DocRef, patch: Data) => {
        ops.push(() => {
          const existing = fake.docs.get(ref.path);
          if (!existing) throw Object.assign(new Error('No document to update'), { code: 'not-found' });
          commitWrite(ref, applyUpdate(existing, patch));
        });
      },
      set: (ref: DocRef, data: Data) => ops.push(() => commitWrite(ref, stamp(data))),
      commit: () => settle(() => ops.forEach((o) => o())),
    };
  },
  runTransaction<T>(_db: unknown, fn: (tx: unknown) => Promise<T>): Promise<T> {
    if (fake.writes === 'hang') return new Promise<T>(() => {});
    if (fake.writes === 'fail') return Promise.reject(unavailable());
    const ops: (() => void)[] = [];
    const tx = {
      get: async (ref: DocRef) => firestoreModule.getDoc(ref),
      set: (ref: DocRef, data: Data) => ops.push(() => commitWrite(ref, stamp(data))),
      update: (ref: DocRef, patch: Data) =>
        ops.push(() => commitWrite(ref, applyUpdate(fake.docs.get(ref.path) ?? {}, patch))),
      delete: (ref: DocRef) => ops.push(() => commitWrite(ref, null)),
    };
    return fn(tx).then((r) => {
      ops.forEach((o) => o());
      return r;
    });
  },
  onSnapshot(_ref: DocRef, _next: unknown, _err?: unknown) {
    return () => {};
  },
};
