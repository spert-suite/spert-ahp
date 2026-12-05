// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useStorage } from '../../contexts/StorageContext';
import { useSession } from '../../hooks/useSession';
import { FirestoreAdapter } from '../../storage/FirestoreAdapter';
import { LocalStorageAdapter } from '../../storage/LocalStorageAdapter';
import { findLocalModelsNotInCloud } from '../../storage/localUploadCheck';
import { uploadOneModel, type UploadFailure } from '../../storage/migration';
import { dismissUploadOffers, getDismissedUploadOffers } from '../../storage/uploadOfferDismissals';
import { UploadFailureList } from '../settings/UploadNotices';
import { OFFER_BODY, OFFER_HEADING, OFFER_KEEP, OFFER_UPLOAD, untitled } from '../settings/uploadWording';
import type { ModelIndexEntry } from '../../types/ahp';

interface LocalUploadOfferProps {
  /** Called after a decision reaches the cloud, so the Decisions list can reload. */
  onUploaded: () => void;
}

/**
 * The upload offer (v0.21.6, A-01 E part 4). In cloud mode, once per load, every decision saved in this browser whose id
 * is not in the person's cloud is offered again, WHATEVER the "already uploaded" flag says. That catches a failure from
 * an old tab or from before v0.21.6, and decisions made while signed out with cloud storage selected (after an invite
 * landing or a lapsed session), which land straight in cloud mode at sign-in with no upload prompt.
 *
 * Each decision is a separate, explicit choice, and nothing uploads by default: on a shared browser the decisions may
 * be a previous person's. The cloud's ids are read from the server only; if that read fails, nothing is offered, so a
 * decision the cloud already holds is never offered.
 */
export default function LocalUploadOffer({ onUploaded }: LocalUploadOfferProps) {
  const { user } = useAuth();
  const { adapter, mode, cloudDataLoaded } = useStorage();
  const { userId: localUserId } = useSession();
  const [offered, setOffered] = useState<ModelIndexEntry[]>([]);
  const [failures, setFailures] = useState<UploadFailure[]>([]);
  const [busyId, setBusyId] = useState<string | null>(null);

  const uid = user?.uid ?? null;
  const cloud = mode === 'cloud' && adapter instanceof FirestoreAdapter ? adapter : null;

  useEffect(() => {
    if (!uid || !cloud || !cloudDataLoaded) return;
    let cancelled = false;
    void findLocalModelsNotInCloud(cloud).then(({ models, checked }) => {
      if (cancelled || !checked) return;
      const dismissed = getDismissedUploadOffers(uid);
      setOffered(models.filter((m) => !dismissed.has(m.modelId)));
    });
    return () => {
      cancelled = true;
    };
  }, [uid, cloud, cloudDataLoaded]);

  if (!uid || !cloud || offered.length === 0) {
    return failures.length > 0 ? (
      <div className="sf-below">
        <UploadFailureList failures={failures} />
      </div>
    ) : null;
  }

  const remove = (modelId: string) => setOffered((prev) => prev.filter((m) => m.modelId !== modelId));

  const handleKeep = (modelId: string) => {
    dismissUploadOffers(uid, [modelId]);
    remove(modelId);
  };

  const handleUpload = async (m: ModelIndexEntry) => {
    setBusyId(m.modelId);
    const outcome = await uploadOneModel(new LocalStorageAdapter(), cloud, localUserId, uid, m.modelId, m.title);
    setBusyId(null);
    if (outcome.status === 'failed') {
      setFailures((prev) => [...prev.filter((f) => f.modelId !== m.modelId), outcome]);
      // A decision another account holds can never be uploaded: not offered again in this tab (ruling P2-MIN).
      if (outcome.reason === 'other-account') handleKeep(m.modelId);
      return;
    }
    setFailures((prev) => prev.filter((f) => f.modelId !== m.modelId));
    remove(m.modelId);
    onUploaded();
  };

  return (
    <section
      aria-label={OFFER_HEADING}
      className="sf-below p-3 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-md text-xs text-blue-900 dark:text-blue-200 space-y-2"
    >
      <p className="font-medium">{OFFER_HEADING}</p>
      <p>{OFFER_BODY}</p>
      <ul className="space-y-1">
        {offered.map((m) => (
          <li key={m.modelId} className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{untitled(m.title)}</span>
            <button
              type="button"
              onClick={() => { void handleUpload(m); }}
              disabled={busyId !== null}
              aria-label={`${OFFER_UPLOAD}: ${untitled(m.title)}`}
              className="px-2 py-1 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50"
            >
              {OFFER_UPLOAD}
            </button>
            <button
              type="button"
              onClick={() => handleKeep(m.modelId)}
              disabled={busyId !== null}
              aria-label={`${OFFER_KEEP}: ${untitled(m.title)}`}
              className="px-2 py-1 bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-gray-100 rounded-md hover:bg-gray-50 dark:hover:bg-gray-700 disabled:opacity-50"
            >
              {OFFER_KEEP}
            </button>
          </li>
        ))}
      </ul>
      <UploadFailureList failures={failures} />
    </section>
  );
}
