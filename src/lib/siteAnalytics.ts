// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { createElement } from 'react';
import { Analytics, type BeforeSendEvent } from '@vercel/analytics/react';

/**
 * Vercel Web Analytics, as Privacy Policy 1.5 §2.8 describes it: page addresses reach Vercel "with any query string
 * or project identifier removed".
 *
 * SPERT AHP has no router. Every page is the one address `/` (vercel.json rewrites every path there), and pages change
 * in memory, not in the address bar. The only identifier that ever reaches the address bar is the invite token,
 * `/?invite=<token>`, from an invitation email; the only fragment is the skip link's `#main`.
 *
 * So the redaction is an allowlist of one route: `/` is kept, the query string and fragment are dropped, and any other
 * path, which the app never produces, is replaced whole by `/[id]` rather than guessed at. An unknown path fails safe.
 */
const KNOWN_PATHS: ReadonlySet<string> = new Set(['/']);
export const ID_PLACEHOLDER = '[id]';

export function redactUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return `/${ID_PLACEHOLDER}`;
  }
  url.search = '';
  url.hash = '';
  url.username = '';
  url.password = '';
  if (!KNOWN_PATHS.has(url.pathname)) url.pathname = `/${ID_PLACEHOLDER}`;
  return url.toString();
}

/** Applied to every event type, page views and custom events alike. Never returns null, so visits still count. */
export function beforeSend(event: BeforeSendEvent): BeforeSendEvent {
  return { ...event, url: redactUrl(event.url) };
}

/** Mounted once, in `main.tsx`. The only place in the app that imports `@vercel/analytics`. */
export function SiteAnalytics() {
  return createElement(Analytics, { beforeSend });
}
