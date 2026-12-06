// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { Fragment } from 'react';
import { LEGAL_URLS, type Segments as Segs } from '../../lib/spert-account';

/** The class of a mark in running text: the frame's `.sf-mark`, scaled to its line by `.ahp-mark-inline` (index.css). */
const INLINE_MARK_CLASS = 'sf-mark ahp-mark-inline';

/**
 * Renders the account module's segments (ACCOUNT-CONTRACT §13): text as text, every ® and ™ as the frame's `.sf-mark`,
 * and each legal link opening in a new tab.
 *
 * A mark in running text also takes `.ahp-mark-inline` (v0.23.1): the bare `.sf-mark` is sized for the 24 px brand
 * title and sits far above 14-16 px text. Inside `.sf-about` the frame already scales marks, and the About page's
 * tests hold its marks to the bare class, so the About page passes `inline={false}`.
 */
export default function Segments({ value, inline = true }: { value: Segs; inline?: boolean }) {
  return (
    <>
      {value.map((seg, i) => {
        if (typeof seg === 'string') return <Fragment key={i}>{seg}</Fragment>;
        if ('mark' in seg) {
          return (
            <span key={i} className={inline ? INLINE_MARK_CLASS : 'sf-mark'}>
              {seg.mark}
            </span>
          );
        }
        return (
          <a key={i} href={LEGAL_URLS[seg.link]} target="_blank" rel="noopener noreferrer" className="underline">
            {seg.text}
          </a>
        );
      })}
    </>
  );
}
