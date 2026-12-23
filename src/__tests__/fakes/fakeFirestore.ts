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
  /**
   * Reads from the server reject `unavailable`; `getDocs` answers from the memory cache, as the SDK does: the last list
   * this query read, marked `fromCache`, or nothing at a cold load (v0.23.2: `memoryLocalCache` uses the LRU collector,
   * so a list read earlier stays cached, contract §9.4, C3).
   */
  offline: boolean;
  /**
   * Writes never settle (offline writes under memoryLocalCache), or reject `unavailable`. 'late' (v0.23.3): a write is
   * seen by every later read at once, as the SDK's own view has it, and is answered only by `answerWrites()`: a slow
   * connection, or one that is away and comes back.
   */
  writes: 'ok' | 'hang' | 'fail' | 'late';
  /** v0.23.3: hold every `getDoc` of this path until `releaseGets()` (a decision that is slow to open). */
  holdGets: string | null;
  /** v0.23.3: `onSnapshot` listens: the document at once, after each settled write, and again when one is refused. */
  listen: boolean;
  /** Every write that reached the "server", in order: `set|update|delete <path>`. Refused writes are not logged. */
  log: string[];
  /** Hold every `getDoc` of a `users/*` path until `releaseUsersRead()` (an asynchronous Terms check, T8). */
  holdUsersReads: boolean;
  /** v0.23.2, for order assertions: `end#<n>` when instance n ends, `get <path>#<n>` and `list <path>#<n>` per read. */
  events: string[];
  /** Hold every server list read until the instance ends (it then rejects `aborted`), design review -07. */
  holdListReads: boolean;
  /**
   * v0.23.4: what `getDocFromCache` finds, when that is not what the server holds: another copy of the document (someone
   * else's write has not reached this tab yet), or null for none.
   */
  cached: Data | null | undefined;
}

export const fake: FakeState = {
  docs: new Map(),
  authUid: null,
  offline: false,
  writes: 'ok',
  holdGets: null,
  listen: false,
  log: [],
  holdUsersReads: false,
  events: [],
  holdListReads: false,
  cached: undefined,
};

let heldUserReads: (() => void)[] = [];
let heldGets: ((error?: Error) => void)[] = [];
/** The answers 'late' writes are waiting for, in order. */
let lateAnswers: (() => void)[] = [];

/** Answers every 'late' write so far, in order, and those made from now on at once; or the first `n`, and no more. */
export function answerWrites(n?: number): void {
  if (n === undefined) fake.writes = 'ok';
  const answers = lateAnswers.splice(0, n ?? lateAnswers.length);
  answers.forEach((f) => f());
  for (const path of listeners.keys()) notify(path);
}
/** Answers the held reads; `failed`: with an error (v0.23.6). */
export function releaseGets(failed = false): void {
  fake.holdGets = null;
  const waiting = heldGets;
  heldGets = [];
  waiting.forEach((f) => f(failed ? unavailable() : undefined));
}

// ── Listeners (v0.23.3; only while `fake.listen`) ──────────────────────────────────────────────────────────────────

interface Listener {
  next: (s: unknown) => void;
  err?: (e: Error) => void;
  /** v0.23.6, as the SDK: only a listener that asks for them is told when nothing but the metadata has changed. */
  metadata: boolean;
  /** The data and the flag it was last told. */
  told?: { data: string; pending: boolean };
}
const listeners = new Map<string, Set<Listener>>();

/**
 * Tells the listeners of `path`, a moment later, as the SDK does (v0.23.6; measured on the real one): a write made here is
 * told at once, marked `hasPendingWrites`, and again when it is answered. That second time nothing but the mark has
 * changed, so a listener that did not ask for metadata is not told.
 */
function notify(path: string, own: 'accepted' | 'refused' | null = null): void {
  setTimeout(() => {
    const here = listeners.get(path);
    if (!here) return;
    const [col, id] = path.split('/') as [string, string];
    const ref: DocRef = { kind: 'doc', path, id, col };
    const data = fake.docs.get(path);
    if (canGet(ref, data)) {
      const json = JSON.stringify(data);
      const tell = (pending: boolean) => here.forEach((l) => {
        const silent = l.told?.data === json && (l.told.pending === pending || !l.metadata);
        l.told = { data: json, pending };
        if (!silent) l.next({ ...snap(ref, data), metadata: { hasPendingWrites: pending, fromCache: false } });
      });
      if (own === 'accepted') tell(true);
      if (own === 'refused') here.forEach((l) => { l.told = undefined; }); // it had been told what was refused
      tell(lateAnswers.length > 0);
      return;
    }
    listeners.delete(path); // as the SDK: an error ends the listener
    here.forEach((l) => l.err?.(denied()));
  }, 0);
}

// ── Instances (v0.23.2, contract §8 step 2, P2; Story Map's R7 M2 and M3, this repo's design review -12) ──────────────

/** A Firestore instance of the fake. `terminate` ends it; then every call through it is refused. */
export interface FakeDb {
  n: number;
  ended: boolean;
}
let instances = 0;
const newDb = (): FakeDb => ({ n: ++instances, ended: false });
let current: FakeDb = newDb();
/** Reads waiting on a hold, by instance: `terminate` rejects them `aborted`, as the SDK's EventManager does. */
const inFlight = new Map<FakeDb, ((e: Error) => void)[]>();
/** The last result of each query, for an offline `getDocs` (the LRU cache). */
const lastRead = new Map<string, ReturnType<typeof snap>[]>();

export function currentFakeDb(): FakeDb {
  return current;
}
/** What `lib/firebase`'s `replaceFirestoreInstance` does: a new instance at once, then the old one ended. */
export async function replaceFakeDb(): Promise<void> {
  const old = current;
  current = newDb();
  await firestoreModule.terminate(old);
}
export function instanceCount(): number {
  return instances;
}

function ended(): Error {
  return Object.assign(new Error('The client has already been terminated.'), { code: 'failed-precondition' });
}
function aborted(): Error {
  return Object.assign(new Error('Firestore shutting down'), { code: 'aborted' });
}
/** The instance a reference was made with: an ended one refuses (R7 M2). */
function live(db: FakeDb | null | undefined): void {
  if (db && db.ended) throw ended();
}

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
  fake.holdGets = null;
  fake.listen = false;
  heldGets = [];
  lateAnswers = [];
  listeners.clear();
  fake.log = [];
  fake.holdUsersReads = false;
  fake.events = [];
  fake.holdListReads = false;
  fake.cached = undefined;
  heldUserReads = [];
  current = newDb();
  inFlight.clear();
  lastRead.clear();
}

export function seedDoc(path: string, data: Data): void {
  fake.docs.set(path, structuredClone(data));
}

/** v0.23.3: someone else's write lands: these fields of the document change, and its listeners are told. */
export function writeElsewhere(path: string, patch: Data): void {
  fake.docs.set(path, { ...fake.docs.get(path), ...structuredClone(patch) });
  notify(path);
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

interface DocRef { kind: 'doc'; path: string; id: string; col: string; db?: FakeDb | null }
interface ColRef { kind: 'col'; path: string; db?: FakeDb | null }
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
  // As the SDK: a field and one inside it can't both be named in one update.
  const names = Object.keys(patch);
  const twice = names.find((k) => names.some((other) => k.startsWith(`${other}.`)));
  if (twice) throw Object.assign(new Error(`Field '${twice}' is specified multiple times`), { code: 'invalid-argument' });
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

function settle<T>(value: () => T, db?: FakeDb | null): Promise<T> {
  if (db && db.ended) return Promise.reject(ended());
  if (fake.writes === 'hang') return new Promise<T>(() => {});
  if (fake.writes === 'fail') return Promise.reject(unavailable());
  if (fake.writes === 'late') {
    let error: unknown = null;
    let result: T | undefined;
    try {
      result = value();
    } catch (e) {
      error = e;
    }
    return new Promise<T>((resolve, reject) => lateAnswers.push(() => (error ? reject(error) : resolve(result as T))));
  }
  try {
    return Promise.resolve(value());
  } catch (e) {
    return Promise.reject(e);
  }
}

function commitWrite(ref: DocRef, next: Data | null, inTransaction = false): void {
  const existing = fake.docs.get(ref.path);
  const allowed = canWrite(ref, existing, next);
  // A refusal too: the SDK then shows the listener what the server holds. A transaction's is told only once it is done.
  notify(ref.path, inTransaction ? null : allowed ? 'accepted' : 'refused');
  if (!allowed) throw denied();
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

function queryKey(q: Query | ColRef): string {
  return JSON.stringify(q.kind === 'query' ? [q.col.path, q.wheres] : [q.path, []]);
}

function cachedResult(q: Query | ColRef) {
  const out = (lastRead.get(queryKey(q)) ?? []).map((s) => snap(s.ref, s.data()));
  return { docs: out, size: out.length, empty: out.length === 0, forEach: (fn: (s: ReturnType<typeof snap>) => void) => out.forEach(fn), metadata: { fromCache: true } };
}

function readQuery(q: Query | ColRef) {
  const r = runQuery(q);
  lastRead.set(queryKey(q), r.docs);
  return r;
}

// ── The module ───────────────────────────────────────────────────────────────────────────────────────────────────

export const firestoreModule = {
  doc: (db: FakeDb | null, col: string, id: string): DocRef => ({ kind: 'doc', path: `${col}/${id}`, id, col, db }),
  collection: (db: FakeDb | null, path: string): ColRef => ({ kind: 'col', path, db }),
  where: (field: string, op: string, value: unknown): Where => ({ kind: 'where', field, op, value }),
  query: (col: ColRef, ...wheres: Where[]): Query => ({ kind: 'query', col, wheres }),
  deleteField: () => DELETE,
  serverTimestamp: () => SERVER_TS,
  initializeFirestore: () => newDb(),
  memoryLocalCache: () => ({}),
  /** Ends `db`: reads in flight reject `aborted`; writes in flight never settle (R7 M3); later calls are refused. */
  async terminate(db: FakeDb): Promise<void> {
    db.ended = true;
    fake.events.push(`end#${db.n}`);
    const waiting = inFlight.get(db) ?? [];
    inFlight.delete(db);
    // The SDK rejects them a few ms after terminate() is called (design review -12: 5 ms), not within it.
    setTimeout(() => waiting.forEach((reject) => reject(aborted())), 0);
  },

  async getDoc(ref: DocRef) {
    live(ref.db);
    fake.events.push(`get ${ref.path}#${(ref.db ?? current).n}`);
    if (fake.offline) throw unavailable();
    if (fake.holdUsersReads && ref.col === 'users') {
      const db = ref.db ?? current;
      await new Promise<void>((resolve, reject) => {
        heldUserReads.push(resolve);
        inFlight.set(db, [...(inFlight.get(db) ?? []), reject]);
      });
    }
    if (fake.holdGets === ref.path) await new Promise<void>((resolve, reject) => heldGets.push((e) => (e ? reject(e) : resolve())));
    const existing = fake.docs.get(ref.path);
    if (!canGet(ref, existing)) throw denied();
    return snap(ref, existing);
  },
  /** The document as this tab has it: at once, offline too. Refused where the person may not read it, as if not there. */
  async getDocFromCache(ref: DocRef) {
    live(ref.db);
    fake.events.push(`cache ${ref.path}#${(ref.db ?? current).n}`);
    const existing = fake.docs.get(ref.path);
    if (fake.cached === null || !canGet(ref, existing)) throw unavailable();
    return snap(ref, fake.cached ?? existing);
  },
  async getDocFromServer(ref: DocRef) {
    return firestoreModule.getDoc(ref);
  },
  async getDocs(q: Query | ColRef) {
    live((q.kind === 'query' ? q.col : q).db);
    if (fake.offline) return cachedResult(q);
    return readQuery(q);
  },
  async getDocsFromServer(q: Query | ColRef) {
    const col = q.kind === 'query' ? q.col : q;
    live(col.db);
    fake.events.push(`list ${col.path}#${(col.db ?? current).n}`);
    if (fake.holdListReads) {
      const db = col.db ?? current;
      await new Promise<void>((_resolve, reject) => inFlight.set(db, [...(inFlight.get(db) ?? []), reject]));
    }
    if (fake.offline) throw unavailable();
    return readQuery(q);
  },
  setDoc(ref: DocRef, data: Data, opts?: { merge?: boolean }): Promise<void> {
    return settle(() => {
      const existing = fake.docs.get(ref.path);
      const next = opts?.merge && existing ? applyUpdate(existing, data) : stamp(data);
      commitWrite(ref, next);
    }, ref.db);
  },
  updateDoc(ref: DocRef, patch: Data): Promise<void> {
    return settle(() => {
      const existing = fake.docs.get(ref.path);
      if (!existing) throw Object.assign(new Error('No document to update'), { code: 'not-found' });
      commitWrite(ref, applyUpdate(existing, patch));
    }, ref.db);
  },
  deleteDoc(ref: DocRef): Promise<void> {
    return settle(() => commitWrite(ref, null), ref.db);
  },
  writeBatch(db?: FakeDb | null) {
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
      commit: () => settle(() => ops.forEach((o) => o()), db),
    };
  },
  runTransaction<T>(db: FakeDb | null, fn: (tx: unknown) => Promise<T>): Promise<T> {
    if (db && db.ended) return Promise.reject(ended());
    if (fake.writes === 'hang') return new Promise<T>(() => {});
    if (fake.writes === 'fail') return Promise.reject(unavailable());
    const ops: (() => void)[] = [];
    const tx = {
      get: async (ref: DocRef) => firestoreModule.getDoc(ref),
      set: (ref: DocRef, data: Data) => ops.push(() => commitWrite(ref, stamp(data), true)),
      update: (ref: DocRef, patch: Data) =>
        ops.push(() => commitWrite(ref, applyUpdate(fake.docs.get(ref.path) ?? {}, patch), true)),
      delete: (ref: DocRef) => ops.push(() => commitWrite(ref, null, true)),
    };
    return fn(tx).then((r) => {
      ops.forEach((o) => o());
      return r;
    });
  },
  onSnapshot(ref: DocRef, ...args: [Listener['next'], Listener['err']?] | [{ includeMetadataChanges?: boolean }, Listener['next'], Listener['err']?]) {
    if (!fake.listen) return () => {};
    const options = typeof args[0] === 'function' ? {} : args[0];
    const [next, err] = (typeof args[0] === 'function' ? args : args.slice(1)) as [Listener['next'], Listener['err']?];
    const one: Listener = { next, err, metadata: options.includeMetadataChanges === true };
    const here = listeners.get(ref.path) ?? new Set<Listener>();
    here.add(one);
    listeners.set(ref.path, here);
    notify(ref.path);
    return () => {
      here.delete(one);
    };
  },
};
