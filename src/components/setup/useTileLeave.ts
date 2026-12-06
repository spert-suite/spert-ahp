// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useCallback, useRef, useState } from 'react';
import { leaveName, leaveRefusalText } from '../../lib/leaveDecision';

interface UseTileLeaveArgs {
  /** useAHP's leaveModel, given the tile's id: the v0.21.7 write and its cleanups. Rejects, changing nothing, on a refusal. */
  leaveModel: (modelId: string) => Promise<void>;
  /** Told the decision's name after a successful Leave: App's "You left “‹name›”." notice. */
  onLeft?: (name: string) => void;
  /** Reloads the dashboard's list, as a tile Delete does. */
  reload: () => Promise<void>;
}

/**
 * The dashboard tile's Leave (v0.21.8, A-01 tile Leave): the existing Leave flow, reached from a tile.
 *  - Confirm: TileLeaveDialog, with LeaveDecision's wording.
 *  - Success: the notice (onLeft), then the list reloads. Focus is left as after a tile Delete: the button that had it
 *    is gone, so it falls to the page (a known follow-up for both icons, not changed here).
 *  - Refusal: leaveRefusalText, shown under the heading row (role="alert") until the next Leave is begun; never
 *    swallowed. Focus returns to the tile's Leave, as it does after Cancel and Escape.
 */
export function useTileLeave({ leaveModel, onLeft, reload }: UseTileLeaveArgs) {
  const [target, setTarget] = useState<{ modelId: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const buttons = useRef(new Map<string, HTMLButtonElement>());

  const refocus = (modelId: string) => buttons.current.get(modelId)?.focus();

  const buttonRef = (modelId: string) => (el: HTMLButtonElement | null) => {
    if (el) buttons.current.set(modelId, el);
    else buttons.current.delete(modelId);
  };

  const begin = (modelId: string, title: string) => {
    setError(null);
    setTarget({ modelId, name: leaveName(title) });
  };

  const cancel = useCallback(() => {
    if (!target) return;
    const { modelId } = target;
    setTarget(null);
    buttons.current.get(modelId)?.focus();
  }, [target]);

  const confirm = async () => {
    if (!target) return;
    const { modelId, name } = target;
    setBusy(true);
    try {
      await leaveModel(modelId);
    } catch (err) {
      console.error('[TileLeave] leave refused:', err);
      setError(leaveRefusalText(name, err));
      setTarget(null);
      setBusy(false);
      refocus(modelId);
      return;
    }
    setTarget(null);
    setBusy(false);
    onLeft?.(name);
    await reload();
  };

  return { target, busy, error, buttonRef, begin, cancel, confirm };
}
