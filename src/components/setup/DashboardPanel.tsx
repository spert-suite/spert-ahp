// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useCallback, useState, useEffect } from 'react';
import { exportAllModels } from '../../storage/exportAllModels';
import { getOrCreateWorkspaceId } from '../../hooks/useSession';
import { useAuth } from '../../contexts/AuthContext';
import { useStorage } from '../../contexts/StorageContext';
import { useDragReorder } from '../../hooks/useDragReorder';
import { useImportState } from '../../hooks/useImportState';
import ImportPreviewSection from './ImportPreviewSection';
import { useAccount } from '../../contexts/accountContextValue';
import { isKeptCopy } from '../../account/records';
import { sessionGeneration } from '../../account/sessionEnd';
import { WaitingBody } from '../account/AccountBody';
import { KEPT_COPY_MARKER } from '../../lib/spert-account';
import HeadingRow from '../shell/HeadingRow';
import { TrashIcon } from '../icons/TrashIcon';
import { LeaveIcon } from '../icons/LeaveIcon';
import TileLeaveDialog from './TileLeaveDialog';
import { useTileLeave } from './useTileLeave';
import { TILE_CORNER_COLOURS, TILE_CORNER_SLOT, tileCorner } from './tileCorner';
import { PANEL_RED } from '../settings/leaveDecisionClasses';
import { DragHandleIcon } from '../icons/DragHandleIcon';
import { ToolbarIcon } from '../icons/ToolbarIcon';
import { TOOLBAR_ICON_PATHS } from '../icons/toolbarIconPaths';
import type { UseAHPReturn, ModelIndexEntry, StorageAdapter } from '../../types/ahp';

interface DashboardPanelProps {
  ahpState: UseAHPReturn;
  userId: string;
  onDecisionOpened: () => void;
  /** v0.21.7: "You left “‹name›”." after a Leave, until the next navigation. */
  leftNotice?: string | null;
  /** v0.21.8: told the decision's name after a Leave from its tile, for that notice (App's, as ManagePanel's onLeft). */
  onLeft?: (name: string) => void;
}

function yyyymmdd(): string {
  return new Date().toISOString().slice(0, 10);
}

export default function DashboardPanel({ ahpState, userId, onDecisionOpened, leftNotice, onLeft }: DashboardPanelProps) {
  const { user } = useAuth();
  const { mode, cloudDataLoaded, setCloudDataLoaded, markUnreachable } = useStorage();
  const { listVersion } = useAccount();
  // Signed in, no list until this page's own server read returns (v0.23.2, K7, design review -04): the frame's waiting
  // body shows meanwhile, so neither a stale list nor the Welcome panel is ever shown as the account's.
  const [savedModels, setSavedModels] = useState<ModelIndexEntry[] | null>(() => (mode === 'cloud' ? null : []));
  const models = savedModels ?? [];
  const [isExportingAll, setIsExportingAll] = useState(false);
  const [exportAllError, setExportAllError] = useState<string | null>(null);

  const importState = useImportState({
    storage: ahpState.storage,
    mode,
    userId,
    loadModel: ahpState.loadModel,
    onDecisionOpened,
    cloudDataLoaded,
  });

  /**
   * Every list load (K7, v0.23.2). Signed in it reads from the server; a failure shows §9.4 (never a stale or empty
   * list), unless the load belonged to an adapter or a session that has since ended (design review -07): a read ended
   * by a sign-out rejects `aborted`, and `markUnreachable` ignores it because its session is no longer current. True
   * when the list was read.
   */
  const listFailed = useCallback(
    (storage: StorageAdapter, gen: number, err: unknown) => {
      console.error('[DashboardPanel] listModels failed:', (err as { code?: string }).code ?? 'unknown');
      markUnreachable(storage, gen);
    },
    [markUnreachable],
  );

  const reload = useCallback(async (): Promise<void> => {
    const storage = ahpState.storage;
    const gen = sessionGeneration();
    try {
      setSavedModels(await storage.listModels());
    } catch (err) {
      listFailed(storage, gen, err);
    }
  }, [ahpState.storage, listFailed]);

  // Mount-time load: signals StorageContext that the active adapter's initial fetch has resolved. Cancellation guard
  // prevents a stale resolution from a prior adapter from setting the new adapter's gate.
  useEffect(() => {
    let cancelled = false;
    const storage = ahpState.storage;
    const gen = sessionGeneration();
    storage.listModels().then(
      (list) => {
        if (cancelled) return;
        setSavedModels(list);
        // No-op in local mode (state already true); React bails out of re-render.
        setCloudDataLoaded(true);
      },
      (err: unknown) => {
        if (!cancelled) listFailed(storage, gen, err);
      },
    );
    return () => {
      cancelled = true;
    };
    // listVersion: a move into the account (ACCT26) changed this list under the page.
  }, [ahpState.storage, setCloudDataLoaded, listVersion, listFailed]);

  // Re-fetch the model list when AuthContext claims pending invitations OR
  // when an import writes new/replaced models (useImportState dispatches the
  // same event). The listener is idempotent across both sources.
  useEffect(() => {
    const onChanged = () => {
      // cloudDataLoaded not updated here — by the time spert:models-changed
      // fires (post-import), cloudDataLoaded is already true from the
      // mount-time fetch above.
      void reload();
    };
    window.addEventListener('spert:models-changed', onChanged);
    return () => window.removeEventListener('spert:models-changed', onChanged);
  }, [reload]);

  const handleCreate = () => {
    // Create an untitled draft and let the user fill in title/goal on
    // the Decision tab. Navigation is fired immediately — DecisionPanel
    // is gated by ahpState.modelId in App.tsx, so it stays in the empty
    // state for the brief window before the create resolves.
    void ahpState.createModel('', '');
    onDecisionOpened();
  };

  const handleLoad = (modelId: string) => {
    // Navigate even if the clicked card is the currently-loaded model:
    // user intent is "open this decision," and the modelId may not
    // change, so we can't rely on a transition-based useEffect.
    void ahpState.loadModel(modelId);
    onDecisionOpened();
  };

  const handleDelete = async (modelId: string, modelTitle: string) => {
    const label = modelTitle.trim() || 'this untitled decision';
    if (!window.confirm(`Delete "${label}"? This cannot be undone.`)) return;
    // The open decision closes with it (v0.23.3): an account's listener did that, the browser's storage has none.
    if (modelId === ahpState.modelId) await ahpState.deleteModel();
    else await ahpState.storage.deleteModel(modelId);
    await reload();
  };

  const tileLeave = useTileLeave({
    leaveModel: (modelId) => ahpState.leaveModel(modelId),
    onLeft,
    reload: async () => {
      await reload();
    },
  });

  const handleExportAll = async () => {
    if (models.length === 0) return;
    setIsExportingAll(true);
    setExportAllError(null);
    try {
      const storageRef = mode === 'cloud' && user ? user.uid : getOrCreateWorkspaceId();
      const ids = models.map((m) => m.modelId);
      const bundle = await exportAllModels(ahpState.storage, ids, storageRef);
      const json = JSON.stringify(bundle, null, 2);
      const filename = `spert-ahp-export-${yyyymmdd()}.json`;
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      setExportAllError((err as Error).message);
    } finally {
      setIsExportingAll(false);
    }
  };

  const handleReorder = async (orderedIds: string[]) => {
    // Optimistic local reorder so the UI doesn't jump.
    const byId = new Map(models.map((m) => [m.modelId, m]));
    const next: ModelIndexEntry[] = [];
    orderedIds.forEach((id, idx) => {
      const entry = byId.get(id);
      if (entry) next.push({ ...entry, order: idx });
    });
    setSavedModels(next);
    try {
      await ahpState.storage.reorderModels(orderedIds);
    } catch {
      // On failure, refetch authoritative order
      await reload();
    }
  };

  const drag = useDragReorder<ModelIndexEntry>(models, 'modelId', (orderedIds) => {
    void handleReorder(orderedIds);
  });

  const importBusyLabel =
    importState.phase.tag === 'applying'
      ? 'Importing…'
      : importState.phase.tag === 'parsing'
        ? 'Reading…'
        : null;

  // The toolbar's buttons take the frame's size (`.sf-btn`: 36 px, 14 px / 500, 18 px icons); their borders, corners,
  // colours and hover stay AHP's own (contract §2). Toolbar order is suite-wide (GanttApp's ProjectsToolbar is the
  // reference): Export All · Import · New Decision. Every button is always rendered; gates disable, never hide. While
  // a progress label shows, the aria-label is dropped so the accessible name stays the visible text (WCAG 2.5.3, Label
  // in Name).
  const toolbar = (
    <>
      <button
        onClick={() => { void handleExportAll(); }}
        disabled={models.length === 0 || isExportingAll}
        aria-label={isExportingAll ? undefined : 'Export all decisions as JSON'}
        className="sf-btn px-3 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50"
      >
        <ToolbarIcon d={TOOLBAR_ICON_PATHS.export} size={18} />
        {isExportingAll ? 'Exporting…' : 'Export All'}
      </button>
      <button
        onClick={importState.handleImportClick}
        disabled={importState.isBusy || importState.isCloudNotReady}
        aria-busy={importBusyLabel !== null}
        aria-label={importBusyLabel === null ? 'Import decisions from JSON' : undefined}
        className="sf-btn px-3 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-200 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50"
      >
        <ToolbarIcon d={TOOLBAR_ICON_PATHS.import} size={18} />
        {importBusyLabel ?? 'Import'}
      </button>
      <button
        onClick={handleCreate}
        className="sf-btn px-4 bg-blue-600 text-white rounded-md hover:bg-blue-700"
      >
        <ToolbarIcon d={TOOLBAR_ICON_PATHS.plus} size={18} />
        New Decision
      </button>
      <input
        ref={importState.fileInputRef}
        type="file"
        name="importJsonFile"
        accept="application/json,.json"
        onChange={(e) => { void importState.handleFileChange(e); }}
        className="hidden"
      />
    </>
  );

  // A fragment, not a wrapper: the heading row and the tile grid are direct children of the frame's `main`
  // (HeadingRow's note). The dashboard's own notices sit 16 px under the heading row (`.sf-below`), and the tiles 16 px
  // under whatever is above them (`.sf-tiles`). The tiles themselves are unchanged (contract §10).
  return (
    <>
      <HeadingRow toolbar={toolbar}>Decisions</HeadingRow>

      {leftNotice && (
        <p role="status" aria-live="polite" className="sf-below text-sm text-gray-700 dark:text-gray-300">
          {leftNotice}
        </p>
      )}

      {tileLeave.error && (
        <div role="alert" className={`sf-below ${PANEL_RED}`}>
          {tileLeave.error}
        </div>
      )}

      {importState.importError && (
        <div
          role="alert"
          className="sf-below text-xs text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 rounded-md p-2"
        >
          {importState.importError}
        </div>
      )}
      {importState.phase.tag !== 'idle' && (
        <div className="sf-below">
          <ImportPreviewSection importState={importState} />
        </div>
      )}
      {exportAllError && (
        <div className="sf-below text-xs text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 rounded-md p-2">
          {exportAllError}
        </div>
      )}

      {savedModels === null ? (
        <WaitingBody />
      ) : models.length > 0 ? (
        <div className="sf-tiles" data-sf="tiles">
          {models.map((m) => {
            const handlers = drag.handlersFor(m.modelId);
            const isDragging = drag.isDragging(m.modelId);
            const isDragOver = drag.isDragOver(m.modelId);
            const displayTitle = m.title.trim() || 'Untitled decision';
            const titleIsPlaceholder = !m.title.trim();
            const corner = tileCorner(mode, user?.uid, m);
            return (
              <div
                key={m.modelId}
                {...handlers}
                onClick={() => handleLoad(m.modelId)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    handleLoad(m.modelId);
                  }
                }}
                role="button"
                tabIndex={0}
                aria-label={`Load decision: ${displayTitle}`}
                className={`relative border rounded-lg p-4 cursor-pointer transition-colors ${
                  isDragging ? 'opacity-50' : ''
                } ${
                  isDragOver
                    ? 'border-blue-400 bg-blue-50 dark:bg-blue-900/20'
                    : 'border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800'
                }`}
              >
                <div className="flex items-start gap-2 pr-6">
                  <div
                    className="flex items-start pt-0.5 cursor-grab text-gray-300 dark:text-gray-600 hover:text-gray-500 active:cursor-grabbing"
                    title="Drag to reorder"
                    onPointerDown={(e) => e.stopPropagation()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                    aria-hidden="true"
                  >
                    <DragHandleIcon />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className={`text-sm font-semibold truncate ${
                      titleIsPlaceholder
                        ? 'italic text-gray-400 dark:text-gray-500'
                        : 'text-gray-900 dark:text-gray-100'
                    }`}>
                      {displayTitle}
                    </div>
                    <div className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      Created {new Date(m.createdAt).toLocaleDateString()}
                    </div>
                    {/* ACCT26 §7.4: a copy this browser kept of a decision moved into an account (and v0.22.0's
                        uploads, recognised as such), shown signed out. */}
                    {mode === 'local' && isKeptCopy(m.modelId) && (
                      <div className="text-xs text-gray-600 dark:text-gray-400 mt-1" data-kept-copy="">
                        {KEPT_COPY_MARKER}
                      </div>
                    )}
                  </div>
                </div>
                {/* v0.21.8: ONE corner icon, decided by the owner FIELD (tileCorner.ts): Delete in local storage and for the
                    owner, Leave in Delete's slot for any other cloud member. */}
                {corner === 'delete' && (
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDelete(m.modelId, m.title);
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    title="Delete decision"
                    aria-label={`Delete decision: ${displayTitle}`}
                    className={`${TILE_CORNER_SLOT} ${TILE_CORNER_COLOURS}`}
                  >
                    <TrashIcon />
                  </button>
                )}
                {corner === 'leave' && (
                  <button
                    ref={tileLeave.buttonRef(m.modelId)}
                    onClick={(e) => {
                      e.stopPropagation();
                      tileLeave.begin(m.modelId, m.title);
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    // The tile's own Enter/Space handler would open the decision and cancel this button's activation.
                    onKeyDown={(e) => e.stopPropagation()}
                    title="Leave decision"
                    aria-label={`Leave decision: ${displayTitle}`}
                    className={`${TILE_CORNER_SLOT} ${TILE_CORNER_COLOURS}`}
                  >
                    <LeaveIcon />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        // The Welcome panel (v0.20.0, contract §3 and §7; stylesheet v3's `.sf-empty`, 16 px below the heading row and
        // the column's full width), in the tile grid's place when there is no saved decision. Its button is the
        // toolbar's New Decision, in the toolbar's own primary look. AHP has no sample (Nov 8), so no note.
        <div className="sf-empty" data-sf="empty">
          <h2 className="sf-empty-title">
            Welcome to SPERT<span className="sf-mark sf-mark--inline">®</span> AHP
          </h2>
          <p className="sf-empty-text">
            Weigh your alternatives against the criteria that matter to you, two at a time, and see which one ranks
            first and how consistent your judgments are.
          </p>
          <p className="sf-empty-text">Create a decision to name your goal, then add its criteria and alternatives.</p>
          <div className="sf-empty-actions">
            <button onClick={handleCreate} className="sf-btn px-4 bg-blue-600 text-white rounded-md hover:bg-blue-700">
              Create New Decision
            </button>
          </div>
        </div>
      )}

      {tileLeave.target && (
        <TileLeaveDialog
          name={tileLeave.target.name}
          busy={tileLeave.busy}
          onConfirm={() => { void tileLeave.confirm(); }}
          onCancel={tileLeave.cancel}
        />
      )}
    </>
  );
}
