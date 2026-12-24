// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useStorage } from '../contexts/StorageContext';
import {
  createModelDoc,
  createStructureDoc,
  createCollaboratorDoc,
  createResponseDoc,
} from '../core/models/AHPModel';
import {
  tryDeserializeSynthesis,
  type FirestoreSynthesis,
} from '../storage/firestoreSynthesisCodec';
import { allInListOrder, inListOrder, isOrder, namesNoItem, orderOf, sameOrder, withAnswers, withOrderBefore } from '../core/answerOrder';
import { sameItems } from '../core/resultsOrder';
import { useShownResults } from './useShownResults';
import { computeSynthesis } from './synthesisPipeline';
import { getSynthesisGeneration } from '../lib/synthesisGeneration';
import { hasEditOnItsWay, registerOpenDecision, takeInNewest } from '../account/pendingWrites';
import { dismissGuardedLoad, openedGuardedLoad } from '../lib/cloudLoadNotices';
import { keepSame } from '../lib/keepSame';
import type {
  AHPState,
  AHPAction,
  UseAHPReturn,
  ModelDoc,
  StructureDoc,
  CollaboratorDoc,
  ComparisonMap,
  ItemOrder,
  ResponseDoc,
  CollaboratorRole,
  DecisionMembership,
  StorageAdapter,
} from '../types/ahp';

const initialState: AHPState = {
  modelId: null,
  model: null,
  structure: null,
  collaborators: [],
  responses: {},
  synthesis: null,
  loading: false,
  error: null,
  membership: null,
};

/** The `owner` and `members` of a raw cloud document, or null when either is missing or malformed. */
function membershipOf(d: Record<string, unknown>): DecisionMembership | null {
  const owner = d['owner'];
  const members = d['members'];
  if (typeof owner !== 'string' || !members || typeof members !== 'object' || Array.isArray(members)) return null;
  return { owner, members: members as Record<string, CollaboratorRole> };
}

/** `action`, applied only while `modelId` is the open decision (v0.23.3, R3). */
const inDecision = (modelId: string, action: AHPAction): AHPAction => ({ type: 'IN_DECISION', modelId, action });

/** What a run depends on: the items and their names, the tier, who votes, and everyone's answers by item. No times. */
function runInputs({ structure, model, collaborators, responses }: AHPState): string {
  if (!structure) return '';
  const pairs = (m: ComparisonMap | undefined) => Object.entries(m ?? {}).sort(); // stored, the pairs can stand in any order
  const named = (items: StructureDoc['criteria']) => items.map(({ id, label }) => [id, label]);
  const answers = collaborators.map(({ userId, isVoting }) => {
    const r = responses[userId] && inListOrder(responses[userId], structure);
    return [userId, isVoting, r && [pairs(r.criteriaMatrix), structure.criteria.map((c) => pairs(r.alternativeMatrices[c.id]))]];
  });
  return JSON.stringify([named(structure.criteria), named(structure.alternatives), model?.completionTier, answers]);
}

/** A refused run's error is shown until something the run depended on has changed, by whoever's hand (v0.23.6). */
function reducer(state: AHPState, action: AHPAction): AHPState {
  const next = reduce(state, action);
  if (next === state || next.error === null || next.refusedOn === undefined || next.refusedOn === runInputs(next)) return next;
  return { ...next, error: null, refusedOn: undefined };
}

/**
 * v0.23.3 (R3): the results on the page are the ones the decision publishes, or none. Other results, or none, published
 * (a run elsewhere, an import over the open decision): the ones shown go, and the published ones follow in the same step
 * if they can be read. While a run is being stored its id is not yet published, so they stay.
 */
const stillPublished = (state: AHPState, { publishedSynthesisId: id }: ModelDoc) =>
  (id !== null && id === state.model?.publishedSynthesisId ? state.synthesis : null);

function reduce(state: AHPState, action: AHPAction): AHPState {
  switch (action.type) {
    case 'IN_DECISION':
      return state.modelId === action.modelId ? reduce(state, action.action) : state;
    case 'OPENING':
      return state.modelId === action.payload ? state : initialState;
    case 'MERGE_COMPARISONS': {
      const { userId, layer, comparisons, seen } = action.payload;
      const current = state.responses[userId];
      if (!current || !state.structure) return state;
      const next = withAnswers(current, state.structure, seen ?? orderOf(state.structure), layer, comparisons);
      return { ...state, responses: { ...state.responses, [userId]: { ...next, lastModifiedAt: Date.now() } } };
    }
    case 'SET_MODEL': {
      const { modelId, meta, structure } = action.payload;
      return { ...state, modelId, model: meta, structure, synthesis: stillPublished(state, meta), error: null };
    }
    case 'REREAD_MODEL':
      return { ...reduce(state, { type: 'SET_MODEL', payload: action.payload }), error: state.error };
    case 'TAKE_IN':
      return keepSame(state, { ...state, ...action.payload, synthesis: action.payload.synthesis ?? stillPublished(state, action.payload.model) });
    case 'SET_STRUCTURE': {
      // v0.23.4 (R2): the answers get the list before it in the same step, as the storage gives it to the stored ones.
      const responses = state.structure ? withOrderBefore(state.responses, state.structure).responses : state.responses;
      return { ...state, structure: action.payload, responses };
    }
    case 'SET_COLLABORATORS':
      return { ...state, collaborators: action.payload };
    case 'SET_RESPONSE':
      return {
        ...state,
        responses: {
          ...state.responses,
          [action.payload.userId]: action.payload.response,
        },
      };
    case 'SET_RESPONSES':
      return { ...state, responses: action.payload };
    case 'SET_SYNTHESIS':
      return { ...state, synthesis: action.payload };
    case 'SET_LOADING':
      // A run that starts, or ends well, has no refusal (v0.23.4: Results shows one beside older results too).
      return { ...state, loading: action.payload, error: null };
    case 'SET_ERROR':
      return { ...state, error: action.payload, refusedOn: action.refusedOn, loading: false };
    case 'CLEAR_SAVE_ERROR':
      return state.refusedOn !== undefined || state.error === null ? state : { ...state, error: null };
    case 'UPDATE_MODEL':
      return { ...state, model: state.model ? { ...state.model, ...action.payload } : null };
    case 'RESET':
      return initialState;
    default:
      return state;
  }
}

/** Stored results that cannot be read are no results; they do not keep their decision from opening. */
function unreadable(err: unknown): null {
  console.error('Stored results could not be read:', err);
  return null;
}

/**
 * A decision with its people, their responses (in the people's order) and its published results, or null when there is
 * none. All of it is read before any of it is shown (v0.23.3, R3): shown piece by piece, a decision with results stood
 * for a moment as "No synthesis results yet." and its comparisons as "Not set". In an account every part is the same
 * document, so it is listened to while it is read: the parts after the first then cost no round trip of their own.
 */
async function readDecision(storage: StorageAdapter, modelId: string) {
  const stopListening = storage.subscribeModel(modelId, () => {});
  try {
    const [data, collabs] = await Promise.all([storage.getModel(modelId), storage.getCollaborators(modelId)]);
    if (!data) return null;
    const { publishedSynthesisId } = data.meta;
    const [responses, synthesis] = await Promise.all([
      Promise.all(collabs.map((c) => storage.getResponse(modelId, c.userId))),
      publishedSynthesisId ? storage.getSynthesis(modelId, publishedSynthesisId).catch(unreadable) : null,
    ]);
    // Results from before v0.23.4 are confirmed by the save times of the voters they name, those who left included.
    const named = isOrder(synthesis?.summary.itemOrder) ? [] : Object.keys(synthesis?.summary.isVotingSnapshot ?? {});
    const left = named.filter((id) => !collabs.some((c) => c.userId === id));
    const leftResponses = await Promise.all(left.map((id) => storage.getResponse(modelId, id)));
    return { ...data, collabs, responses, synthesis, leftResponses };
  } finally {
    stopListening();
  }
}

/**
 * ACCT26: a write FirestoreAdapter's guard refused because the session changed or ended (`spert/wrong-user`). The edit
 * is not lost: it stays unconfirmed and the sign-out holds it for its own account (§6.2, §8.3). So it is not an error
 * here. true when refused that way; any other failure is thrown as before.
 */
async function refusedAsHeld(write: Promise<void>): Promise<boolean> {
  try {
    await write;
    return false;
  } catch (err) {
    if ((err as { code?: unknown } | null)?.code === 'spert/wrong-user') return true;
    throw err;
  }
}

export function useAHP(userId: string): UseAHPReturn {
  const { adapter: storage, mode } = useStorage();
  const [state, setState] = useState(initialState);
  // ACCT26: the decision as it is now, for holding unsent changes (ACCOUNT-CONTRACT §8.1, §8.3). Now, not as last drawn
  // (v0.23.6): a second change made before the first is drawn takes this as its base, and the first can be answered, and
  // so be no unsent change any more, before the second is.
  const latestRef = useRef<AHPState>(initialState);
  // As last drawn: a matrix that goes away with its decision saves what waits in it once that decision is closed.
  const drawnRef = useRef<AHPState>(initialState);
  useEffect(() => {
    drawnRef.current = state;
  });
  const dispatch = useCallback((action: AHPAction) => {
    const next = reducer(latestRef.current, action);
    if (next === latestRef.current) return;
    latestRef.current = next;
    setState(next);
  }, []);
  useEffect(
    () =>
      registerOpenDecision((modelId) => {
        const s = latestRef.current.modelId === modelId ? latestRef.current : drawnRef.current;
        if (s.modelId !== modelId || !s.model || !s.structure) return null;
        return {
          modelId: s.modelId,
          bundle: {
            meta: s.model,
            structure: s.structure,
            collaborators: s.collaborators,
            responses: s.responses,
            synthesis: null,
          },
        };
      }),
    [],
  );
  // v0.21.7: the id of a decision whose Leave is in flight, or has succeeded. While it is set, the subscription's
  // access-revoked event for that id is the Leave's own echo, and the Leave alone decides what the UI does.
  const leavingIdRef = useRef<string | null>(null);
  // v0.23.3 (R3): rises whenever a decision is opened, created or closed, so an opening that was overtaken while it
  // waited for its answer (another tile, the SPERT AHP title, a sign-out) shows nothing when the answer comes.
  const openingRef = useRef(0);
  // v0.23.4: rises with every failed save.
  const failuresRef = useRef(0);
  /** After a save succeeds: "Save failed" is over (v0.23.4), unless it was said since that save started (`before`). */
  const takeBackError = useCallback((modelId: string, before: number) => {
    if (failuresRef.current === before) dispatch(inDecision(modelId, { type: 'CLEAR_SAVE_ERROR' }));
  }, [dispatch]);

  const createModel = useCallback(async (title: string, goal: string): Promise<string> => {
    // v0.23.3 (R3): the open decision closes first, so nothing typed meanwhile goes to it.
    const opening = ++openingRef.current;
    dispatch({ type: 'RESET' });
    const modelId = `model-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const meta = createModelDoc(title, goal, userId);
    const structure = createStructureDoc();

    await storage.createModel(modelId, meta, structure);

    const collab = createCollaboratorDoc(userId, 'owner', true);
    await storage.addCollaborator(modelId, collab);

    const response = createResponseDoc(userId);
    await storage.createResponse(modelId, response);
    if (opening !== openingRef.current) return modelId;

    dispatch({
      type: 'SET_MODEL',
      payload: { modelId, meta, structure },
    });
    dispatch({ type: 'SET_COLLABORATORS', payload: [collab] });
    dispatch({
      type: 'SET_RESPONSE',
      payload: { userId, response },
    });

    return modelId;
  }, [userId, storage, dispatch]);

  const loadModel = useCallback(async (modelId: string, onlyIfOpen = false): Promise<void> => {
    // v0.23.3 (R3): a refresh is for the open decision. One that comes late (an invitation takes seconds to be answered)
    // neither closes the decision opened since nor shows anything in it.
    if (onlyIfOpen && latestRef.current.modelId !== modelId) return;
    const show = (action: AHPAction) => dispatch(onlyIfOpen ? inDecision(modelId, action) : action);
    leavingIdRef.current = null; // opening a decision (again) ends any earlier Leave's echo window
    if (!onlyIfOpen) openedGuardedLoad(modelId);
    // v0.23.3 (R3): another open decision closes first; the same one (a refresh) keeps everything.
    const opening = ++openingRef.current;
    dispatch({ type: 'OPENING', payload: modelId });

    const data = await readDecision(storage, modelId);
    if (opening !== openingRef.current) return;
    // It was open already, and a change to it is on its way: what was read may lack it. The listener brings both (v0.23.6).
    if (latestRef.current.modelId === modelId && hasEditOnItsWay(modelId)) return;
    if (!data) {
      show({ type: 'SET_ERROR', payload: `Model ${modelId} not found` });
      return;
    }
    const { collabs, responses, synthesis, leftResponses } = data;

    // Self-heal: if the current user is a collaborator without a response slot,
    // create one. Covers legacy shared models where addCollaborator did not
    // initialize the slot. Firestore rules permit editors to write
    // responses.{theirOwnUid}, so this works for both owners and editors.
    const mine = collabs.findIndex((c) => c.userId === userId);
    if (mine !== -1 && !responses[mine]) {
      const fresh = createResponseDoc(userId);
      responses[mine] = fresh;
      storage.createResponse(modelId, fresh).catch((err: unknown) => {
        console.error('Failed to self-heal response slot:', err);
      });
    }

    show({
      type: onlyIfOpen ? 'REREAD_MODEL' : 'SET_MODEL',
      payload: { modelId, meta: data.meta, structure: data.structure },
    });
    show({ type: 'SET_COLLABORATORS', payload: collabs });
    const found = [...collabs.map((c, i) => [c.userId, responses[i]] as const), ...leftResponses.map((r) => [r?.userId, r] as const)]
      .flatMap(([id, r]) => (id && r ? [[id, r] as const] : []));
    show({ type: 'SET_RESPONSES', payload: Object.fromEntries(found) });
    if (synthesis) show({ type: 'SET_SYNTHESIS', payload: synthesis });
    takeInNewest(modelId); // it was open already, and something arrived while its parts were read again (v0.23.6)
  }, [userId, storage, dispatch]);

  // v0.23.3 (R3): a file of several decisions can replace the open one without opening it. In an account the listener
  // brings what is stored now; the browser's storage has none, so it is read again. The event's other sender, a claimed
  // invitation, needs an account. What a person is in the middle of stays: a comparison in its pause is the matrix's own
  // until it is saved, and a focused field keeps its draft (useMatrix, useBufferedField).
  useEffect(() => {
    const modelId = state.modelId;
    if (mode !== 'local' || !modelId) return;
    const onChanged = () => void loadModel(modelId, true);
    window.addEventListener('spert:models-changed', onChanged);
    return () => window.removeEventListener('spert:models-changed', onChanged);
  }, [mode, state.modelId, loadModel]);

  // v0.23.3 (R2): a save the browser's storage refused (it is full, or the tier is locked by a pair set in another tab)
  // leaves the page showing what is stored. It is read back, not remembered: a save can fail after storing a part. In an
  // account the listener does this: the refusal brings it a snapshot of what the account holds.
  const putBackDecision = useCallback(
    async (modelId: string, before: { meta: ModelDoc; structure: StructureDoc }, people: string[] = []): Promise<void> => {
      if (mode !== 'local') return;
      const stored = (await storage.getModel(modelId)) ?? before;
      // A list with the orders it gave, or neither (v0.23.4).
      const answers = await Promise.all(people.map((id) => storage.getResponse(modelId, id)));
      dispatch(inDecision(modelId, { type: 'REREAD_MODEL', payload: { modelId, ...stored } }));
      for (const response of answers) {
        if (response) dispatch(inDecision(modelId, { type: 'SET_RESPONSE', payload: { userId: response.userId, response } }));
      }
    },
    [mode, storage, dispatch],
  );

  // After a change is saved, results that were current are marked out of date, in the decision that was changed.
  const markOutOfDate = useCallback(
    async (modelId: string): Promise<void> => {
      await storage.updateModel(modelId, { synthesisStatus: 'out_of_date' });
      dispatch(inDecision(modelId, { type: 'UPDATE_MODEL', payload: { synthesisStatus: 'out_of_date' } }));
    },
    [storage, dispatch],
  );

  // v0.23.3 (R2): the page's copy moves in the same step as the save, and before it, so the next change is built on this
  // one. Until then the copy waited for the save's answer, and a second quick change undid the first.
  const updateModel = useCallback(async (partialMeta: Partial<ModelDoc>): Promise<void> => {
    const { modelId, model, structure } = state;
    if (!modelId || !model || !structure) return;
    const failuresBefore = failuresRef.current;
    dispatch(inDecision(modelId, { type: 'UPDATE_MODEL', payload: partialMeta }));
    try {
      if (await refusedAsHeld(storage.updateModel(modelId, partialMeta))) return;
    } catch (err) {
      await putBackDecision(modelId, { meta: model, structure });
      throw err;
    }
    takeBackError(modelId, failuresBefore);
  }, [state, storage, putBackDecision, takeBackError, dispatch]);

  const updateStructure = useCallback(async (newStructure: StructureDoc): Promise<void> => {
    const { modelId, model, structure, responses, synthesis } = state;
    if (!modelId || !model || !structure) return;
    const failuresBefore = failuresRef.current;
    dispatch(inDecision(modelId, { type: 'SET_STRUCTURE', payload: newStructure }));
    try {
      if (await refusedAsHeld(storage.updateStructure(modelId, newStructure))) return;
    } catch (err) {
      await putBackDecision(modelId, { meta: model, structure }, Object.keys(responses));
      throw err;
    }
    takeBackError(modelId, failuresBefore);
    // v0.23.4 (R4): a new name leaves every score right. So does a new place, when the results name their items; when they
    // don't, it takes away what said that nothing had moved.
    const [before, after] = [orderOf(structure), orderOf(newStructure)];
    const stillRight = isOrder(synthesis?.summary.itemOrder) ? sameItems(before, after) : sameOrder(before, after);
    if (model.synthesisStatus === 'current' && !stillRight) await markOutOfDate(modelId);
  }, [state, storage, putBackDecision, takeBackError, markOutOfDate, dispatch]);

  const saveComparisons = useCallback(async (layer: string, comparisons: ComparisonMap, seen?: ItemOrder, answered?: string[]): Promise<void> => {
    const { modelId, structure } = state;
    if (!modelId || !structure) return;
    // v0.23.4: the order they were set in goes with them, whatever the list is when they arrive.
    const order = seen ?? orderOf(structure);
    const failuresBefore = failuresRef.current;

    // Optimistic local update, merged by the reducer into the page's copy as it is THEN (v0.23.3, R1): two matrices can
    // save in one step, and each used to build the whole response from the same render's copy, so the second dropped the
    // first. We don't read-after-write from storage because (a) in cloud mode that's a wasted Firestore read + race
    // condition, (b) we know exactly what we just wrote. onSnapshot will reconcile any concurrent edits by other users.
    dispatch(inDecision(modelId, { type: 'MERGE_COMPARISONS', payload: { userId, layer, comparisons, seen: order } }));

    try {
      await storage.saveComparisons(modelId, userId, layer, comparisons, order, answered);
    } catch (err) {
      // A3: a sign-out race or permission error surfaces here instead of becoming an unhandled rejection. The page's
      // copy goes back to what is stored (v0.23.3, R2): here in local storage, by the listener in an account.
      failuresRef.current++;
      console.error('saveComparisons failed:', err);
      const stored = mode === 'local' ? await storage.getResponse(modelId, userId) : null;
      if (stored) dispatch(inDecision(modelId, { type: 'SET_RESPONSE', payload: { userId, response: stored } }));
      dispatch(
        inDecision(modelId, {
          type: 'SET_ERROR',
          // W5, approved by William (D15): no reload (ACCOUNT-CONTRACT §6.2), and no guess at a sign-out, which the
          // account notices now report themselves (§8.3).
          payload: 'Save failed. Your last change may not have been saved.',
        }),
      );
      return;
    }

    takeBackError(modelId, failuresBefore);
    if (state.model?.synthesisStatus === 'current') await markOutOfDate(modelId);
  }, [state, userId, storage, mode, takeBackError, markOutOfDate, dispatch]);

  const runSynthesis = useCallback(async () => {
    const modelId = state.modelId;
    if (!modelId || !state.structure || !state.model) return;
    // v0.23.3 (R3): what a run shows belongs to the decision it was started in, whatever is open when it ends.
    const show = (action: AHPAction) => dispatch(inDecision(modelId, action));

    // G1: capture generation at dispatch. bumpSynthesisGeneration() in the
    // sign-out's shared steps (AuthContext) increments the counter — guards
    // below discard stale results from any sign-out that occurs mid-pipeline.
    const myGen = getSynthesisGeneration();

    const pressedOn = runInputs(latestRef.current);

    show({ type: 'SET_LOADING', payload: true });
    show({ type: 'UPDATE_MODEL', payload: { synthesisStatus: 'computing' } });
    await storage.updateModel(modelId, { synthesisStatus: 'computing' });
    // Note: initial updateModel (above) is intentionally not preceded by a gen-check.
    // If sign-out fires during this first await, the write may succeed with 'computing'
    // status but subsequent gen-checks will prevent further dispatches or writes.
    if (getSynthesisGeneration() !== myGen) return;

    // What the run uses (v0.23.6), so that a refusal is measured on that: the list and the tier it started with, and the
    // people and their answers as it reads them. The page can change meanwhile, by the very answer it lacked.
    const used = { ...latestRef.current, structure: state.structure, model: state.model };
    try {
      const { synthesisId, bundle } = await computeSynthesis({
        modelId,
        structure: state.structure,
        model: state.model,
        storage,
        used,
      });
      if (getSynthesisGeneration() !== myGen) return; // sign-out during computeSynthesis

      await storage.saveSynthesis(modelId, synthesisId, bundle);
      if (getSynthesisGeneration() !== myGen) return; // sign-out during saveSynthesis

      await storage.updateModel(modelId, {
        synthesisStatus: 'current',
        publishedSynthesisId: synthesisId,
      });
      if (getSynthesisGeneration() !== myGen) return; // sign-out during final updateModel

      show({ type: 'SET_SYNTHESIS', payload: bundle });
      show({
        type: 'UPDATE_MODEL',
        payload: { synthesisStatus: 'current', publishedSynthesisId: synthesisId },
      });
      show({ type: 'SET_LOADING', payload: false });
    } catch (err) {
      if (getSynthesisGeneration() !== myGen) return;
      await storage.updateModel(modelId, { synthesisStatus: 'out_of_date' });
      // The browser's storage tells no page what another tab stored, so a page that has not changed never equals that.
      const page = runInputs(latestRef.current);
      const refusedOn = mode === 'local' && page === pressedOn ? page : runInputs(used);
      show({ type: 'SET_ERROR', payload: (err as Error).message, refusedOn });
      show({ type: 'UPDATE_MODEL', payload: { synthesisStatus: 'out_of_date' } });
    }
  }, [state.modelId, state.structure, state.model, mode, storage, dispatch]);

  const closeModel = useCallback(() => {
    openingRef.current++;
    dispatch({ type: 'RESET' });
  }, [dispatch]);

  const deleteModel = useCallback(async (): Promise<void> => {
    const modelId = state.modelId;
    if (!modelId) return;
    await storage.deleteModel(modelId);
    dispatch(inDecision(modelId, { type: 'RESET' }));
  }, [state.modelId, storage, dispatch]);

  // Leave a decision (v0.21.7, A-01 C; Scheduler's handleLeave is the reference): the open one by default, or, since
  // v0.21.8, any decision by id, from its dashboard tile. Only the open decision has a subscription to mute and state
  // to RESET; a tile Leave of another decision writes and clears that id's caches, and leaves the open one alone.
  //
  // Leave and Delete wait for no save (v0.23.3, R1): offline, that wait would never end. A comparison still in its pause
  // was saved when Compare was left, and its save, or the status change that follows it, may still be on its way when the
  // decision goes and is then refused. So once a Leave or a Delete succeeds, here or from a tile, that decision's
  // registered edits are forgotten (account/pendingWrites.ts), and a later sign-out neither asks about them nor holds
  // them. Pinned by src/__tests__/leave-nothing-pending.test.tsx.
  //
  // After the write: the decision leaves this tab's caches WITHOUT the cloud delete (which the rules refuse a
  // non-owner), and RESET closes it, so App falls back to Decisions, whose mount reloads the list. On a refusal the
  // error propagates and nothing local changes.
  const leaveModel = useCallback(async (modelId?: string): Promise<void> => {
    const id = modelId ?? state.modelId;
    if (!id) return;
    const isOpen = id === state.modelId;
    if (isOpen) leavingIdRef.current = id;
    try {
      await storage.leaveModel(id);
    } catch (err) {
      if (isOpen) leavingIdRef.current = null;
      throw err;
    }
    dismissGuardedLoad(id);
    if (isOpen) dispatch(inDecision(id, { type: 'RESET' }));
  }, [state.modelId, storage, dispatch]);

  // Real-time subscription. In local mode this is a no-op. In cloud mode the
  // FirestoreAdapter delivers the monolithic document whenever any field
  // changes (with echo prevention for our own writes). We decode the doc and
  // dispatch the relevant state updates.
  useEffect(() => {
    const modelId = state.modelId;
    if (!modelId) return;
    const unsub = storage.subscribeModel(modelId, (raw) => {
      if (!raw || typeof raw !== 'object') return;
      const d = raw as Record<string, unknown>;

      const model: ModelDoc = {
        title: d['title'] as string,
        goal: d['goal'] as string,
        createdBy: d['createdBy'] as string,
        createdAt: d['createdAt'] as number,
        status: d['status'] as ModelDoc['status'],
        completionTier: d['completionTier'] as ModelDoc['completionTier'],
        synthesisStatus: d['synthesisStatus'] as ModelDoc['synthesisStatus'],
        disagreementConfig: d['disagreementConfig'] as ModelDoc['disagreementConfig'],
        publishedSynthesisId: (d['publishedSynthesisId'] as string | null) ?? null,
        _originRef: d['_originRef'] as string,
        _changeLog: (d['_changeLog'] as ModelDoc['_changeLog']) ?? [],
        resultsVisibility: (d['resultsVisibility'] as ModelDoc['resultsVisibility']) ?? {
          showAggregatedToVoters: false,
          showOwnRankingsToVoters: true,
        },
      };
      const structure: StructureDoc = {
        criteria: (d['criteria'] as StructureDoc['criteria']) ?? [],
        alternatives: (d['alternatives'] as StructureDoc['alternatives']) ?? [],
        structureVersion: (d['structureVersion'] as number) ?? 0,
      };
      const synthesis = d['synthesis'] as FirestoreSynthesis | null;
      // v0.23.3 (R3): a snapshot that arrives as its decision closes must not open it again, or reach the next one.
      dispatch(inDecision(modelId, {
        type: 'TAKE_IN',
        payload: {
          model,
          structure,
          membership: membershipOf(d),
          collaborators: (d['collaborators'] as CollaboratorDoc[]) ?? [],
          // As stored now: nobody's remains who is not in them (v0.23.3).
          responses: (d['responses'] as Record<string, ResponseDoc>) ?? {},
          synthesis: synthesis && synthesis.synthesisId === model.publishedSynthesisId ? tryDeserializeSynthesis(synthesis) : null,
        },
      }));
    });
    return unsub;
  }, [state.modelId, storage, dispatch]);

  // I2: listen for access-revoked events dispatched by FirestoreAdapter when a
  // permission-denied error fires on the snapshot subscription. Reset state so
  // the revoked model is removed from memory and the user returns to the dashboard.
  //
  // Known limitation: any Firestore write already in-flight when revocation fires
  // will fail with one permission-denied error. So will a comparison still in its
  // pause: RESET takes its matrix away, which saves it (v0.23.3). The decision is
  // closed by then, so nothing says so here; a later sign-out asks about them.
  // No infinite-loop risk (AHP has no diff-based save cache).
  useEffect(() => {
    const onRevoked = (e: Event) => {
      const { modelId: revokedId } = (e as CustomEvent<{ modelId: string }>).detail;
      if (revokedId !== state.modelId) return;
      // v0.21.7: a Leave of this id is in flight (or done). Its own write revokes access, and the server may report
      // that before or after the write's ack; the Leave settles the UI either way (success: RESET and the notice;
      // refusal: the error, nothing reset).
      if (revokedId === leavingIdRef.current) return;
      dispatch({ type: 'RESET' });
    };
    window.addEventListener('spert:access-revoked', onRevoked);
    return () => window.removeEventListener('spert:access-revoked', onRevoked);
  }, [state.modelId, dispatch]);

  // The page keeps the answers as stored, and shows them by the positions of the list it has (v0.23.4).
  const { structure, responses: storedResponses } = state;
  const responses = useMemo(
    () => (structure ? allInListOrder(storedResponses, structure) : storedResponses),
    [structure, storedResponses],
  );

  const shownResults = useShownResults(state);

  // v0.23.4 (R8): a present member's answers that name no item, said to that member and to the owner.
  const isOwner = state.collaborators.some((c) => c.userId === userId && c.role === 'owner');
  const affected = structure !== null && state.collaborators.some(({ userId: member }) => {
    const answers = isOwner || member === userId ? storedResponses[member] : undefined;
    return answers !== undefined && namesNoItem(answers, structure);
  });

  return {
    ...state,
    responses,
    storedResponses,
    ...shownResults,
    affected,
    createModel,
    loadModel,
    updateModel,
    updateStructure,
    saveComparisons,
    runSynthesis,
    closeModel,
    deleteModel,
    leaveModel,
    storage,
  };
}
