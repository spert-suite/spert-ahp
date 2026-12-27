// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import GlobalSettingsPanel from '../GlobalSettingsPanel';

// William's words (LEGAL26 decision 36, v0.23.7). The hint used to suggest a student ID or an email address, and what is
// typed here goes into every exported file.
describe('Export Attribution: the Identifier hint', () => {
  it('suggests a team name, and nothing personal', () => {
    render(<GlobalSettingsPanel />);
    expect(screen.getByLabelText('Identifier').getAttribute('placeholder')).toBe('e.g., team name');
  });
});
