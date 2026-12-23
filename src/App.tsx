// Copyright (C) 2026 William W. Davis, MSPM, PMP. All rights reserved.
// Licensed under the GNU General Public License v3.0.
// See LICENSE file in the project root for full license text.

import { useEffect, useRef, useState } from 'react';
import AppHeader from './components/shell/AppHeader';
import AppFooter from './components/shell/AppFooter';
import AboutPage from './components/shell/AboutPage';
import ChangelogPage from './components/shell/ChangelogPage';
import DashboardPanel from './components/setup/DashboardPanel';
import DecisionPanel from './components/setup/DecisionPanel';
import ComparisonPanel from './components/comparison/ComparisonPanel';
import ResultsPanel from './components/results/ResultsPanel';
import ManagePanel from './components/settings/ManagePanel';
import GlobalSettingsPanel from './components/settings/GlobalSettingsPanel';
import InvitationBanner from './components/shell/InvitationBanner';
import AffectedDecisionNotice from './components/shell/AffectedDecisionNotice';
import CloudLoadNotice from './components/shell/CloudLoadNotice';
import FirstRunBanner from './components/shell/FirstRunBanner';
import LocalStorageCaution from './components/shell/LocalStorageCaution';
import ContentErrorBoundary from './components/shell/ContentErrorBoundary';
import AppTabBar from './components/shell/AppTabBar';
import HeadingRow from './components/shell/HeadingRow';
import { type TabName } from './components/shell/appTabs';
import { useUserId } from './hooks/useUserId';
import { useAHP } from './hooks/useAHP';
import { useTheme } from './hooks/useTheme';
import { useStorage } from './contexts/StorageContext';
import { useAuth } from './contexts/AuthContext';
import { registerGoToCollection } from './account/pendingWrites';
import AccountDialog from './components/account/AccountDialog';
import UploadDialog from './components/account/UploadDialog';
import { CandidatesLine, MovedLineNotice, SignOutNotice } from './components/account/AccountNotices';
import { UnreachableBody, WaitingBody } from './components/account/AccountBody';
import { leftNotice as leftNoticeText } from './lib/leaveDecision';

type Page = TabName | 'Changelog';

/** The pages that show the open decision. Their heading row is App's: the decision's name (contract §7). */
const DECISION_PAGES: readonly Page[] = ['Decision', 'Compare', 'Results', 'Manage'];

/** The `h1` on a decision page: the decision's title, else "Untitled decision" (the tiles' wording), else none open. */
function decisionHeading(modelId: string | null | undefined, title: string | undefined): string {
  if (!modelId) return 'No decision open';
  return title?.trim() || 'Untitled decision';
}

export default function App() {
  const [activePage, setActivePageState] = useState<Page>('Decisions');
  // v0.21.7: "You left “‹name›”." on the Decisions page after a Leave. It goes at the next navigation the person makes;
  // App's own fall-back to Decisions (below) uses setActivePageState, so the Leave's return keeps it.
  const [leftNotice, setLeftNotice] = useState<string | null>(null);
  const setActivePage = (page: Page) => {
    setLeftNotice(null);
    setActivePageState(page);
  };
  const userId = useUserId();
  const ahpState = useAHP(userId);
  const { mode, accountLoad } = useStorage();
  const { status, announcement } = useAuth();
  useTheme(); // Initialize theme on mount

  // ACCT26 (§6.2 step 3, §8 step 6): signing in, signing out and a change of person close the open decision and go to
  // the collection screen. The ref indirection keeps the registered callback stable while dispatching through the
  // latest closeModel identity.
  const closeModelRef = useRef(ahpState.closeModel);
  useEffect(() => {
    closeModelRef.current = ahpState.closeModel;
  }, [ahpState.closeModel]);
  useEffect(() => {
    return registerGoToCollection(() => {
      closeModelRef.current();
      setLeftNotice(null);
      setActivePageState('Decisions');
    });
  }, []);

  // C4: on cloud→local mode transition, close any open cloud model so the
  // UI doesn't dead-end with a stale modelId that the LocalStorageAdapter
  // can't serve. Depends on `mode` (the transition trigger) and
  // `ahpState.closeModel` (memoized with empty deps in useAHP, so stable).
  useEffect(() => {
    if (mode === 'local' && ahpState.modelId) {
      ahpState.closeModel();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, ahpState.closeModel]);

  // Fall back to Decisions when an open decision closes from under the
  // user (delete, sign-out, cloud→local mode flip) while they're on a
  // model-scoped tab. Forward navigation to Decision after open/load is
  // driven explicitly by DashboardPanel via onDecisionOpened so that
  // re-clicking the already-loaded card still navigates — relying on a
  // null→truthy transition would silently no-op in that case.
  // Opening or creating another decision also closes the open one (v0.23.3, R3), but in the same step as the page
  // changes to Decision; a close from under the user leaves the page as it was.
  const prevRef = useRef({ modelId: ahpState.modelId, page: activePage });
  useEffect(() => {
    const prev = prevRef.current;
    const closedUnder = prev.modelId && !ahpState.modelId && prev.page === activePage;
    if (closedUnder && (activePage === 'Manage' || activePage === 'Decision')) {
      setActivePageState('Decisions');
    }
    prevRef.current = { modelId: ahpState.modelId, page: activePage };
  }, [ahpState.modelId, activePage]);

  const handleNavigateHome = () => {
    ahpState.closeModel();
    setActivePage('Decisions');
  };

  const renderContent = () => {
    switch (activePage) {
      case 'Decisions':
        // ACCT26 (§9.1, I10; §9.4, I11): while restoring or loading the account the body waits, and an account that
        // cannot be reached is said so, never shown as an empty list.
        if (status === 'restoring' || accountLoad === 'loading') {
          return (
            <>
              <HeadingRow>Decisions</HeadingRow>
              <WaitingBody />
            </>
          );
        }
        if (accountLoad === 'unreachable') {
          return (
            <>
              <HeadingRow>Decisions</HeadingRow>
              <UnreachableBody />
            </>
          );
        }
        return (
          <DashboardPanel
            // A new list for each place (v0.23.2): signed in, the page starts from its own server read (K7, -04).
            key={mode}
            ahpState={ahpState}
            userId={userId}
            onDecisionOpened={() => setActivePage('Decision')}
            leftNotice={leftNotice}
            onLeft={(name) => setLeftNotice(leftNoticeText(name))}
          />
        );
      case 'Decision':
        return ahpState.modelId
          ? <DecisionPanel ahpState={ahpState} />
          : (
            <div className="space-y-4 max-w-md">
              {/* "No decision open" is this page's h1, in App's heading row above. */}
              <p className="text-sm text-gray-500 dark:text-gray-400">
                Create a new decision or load an existing one from Decisions.
              </p>
              <button
                onClick={() => setActivePage('Decisions')}
                className="px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-md hover:bg-blue-700"
              >
                Go to Decisions
              </button>
            </div>
          );
      case 'Compare':
        return <ComparisonPanel ahpState={ahpState} userId={userId} />;
      case 'Results':
        return <ResultsPanel ahpState={ahpState} userId={userId} />;
      case 'Manage':
        return <ManagePanel ahpState={ahpState} onLeft={(name) => setLeftNotice(leftNoticeText(name))} />;
      case 'Settings':
        return <GlobalSettingsPanel />;
      case 'About':
        return <AboutPage onNavigate={(p) => setActivePage(p as Page)} />;
      case 'Changelog':
        return <ChangelogPage />;
      default:
        return null;
    }
  };

  // The frame (FRAME26, contract §3): skip link, brand row, navigation row, notices slot, then `main` and the footer,
  // all in the one 1600 px column. Every screen but the Decisions collection is capped at 896 px (exception X4: forms,
  // ratings and prose), with its heading row kept full width.
  const heading = DECISION_PAGES.includes(activePage) ? decisionHeading(ahpState.modelId, ahpState.model?.title) : null;
  const content = (
    <ContentErrorBoundary resetKey={`${activePage}:${ahpState.modelId ?? ''}`} onBackToDashboard={handleNavigateHome}>
      {renderContent()}
    </ContentErrorBoundary>
  );

  return (
    <div className="sf-app" data-sf="app">
      <a href="#main" className="sf-skip" data-sf="skip">Skip to main content</a>

      <AppHeader onNavigateHome={handleNavigateHome} />

      <AppTabBar
        activePage={activePage}
        modelOpen={!!ahpState.modelId}
        onSelect={setActivePage}
      />

      {/* App-wide notices, in the account contract's order (§11.1): invitation, first run, Terms sign-out or signed
          out elsewhere, the local-storage caution, the moved line, and on the Decisions page the candidates line.
          Other app-wide banners (the two about the open decision) follow the group. An empty slot takes no space. */}
      <div className="sf-col sf-notices" data-sf="notices">
        <InvitationBanner />
        <FirstRunBanner />
        <SignOutNotice />
        <LocalStorageCaution />
        <MovedLineNotice />
        {activePage === 'Decisions' && <CandidatesLine />}
        {ahpState.modelId && <CloudLoadNotice modelId={ahpState.modelId} title={ahpState.model?.title ?? ''} />}
        {ahpState.affected && <AffectedDecisionNotice />}
      </div>

      <main id="main" className={activePage === 'Decisions' ? 'sf-col sf-main' : 'sf-col sf-main sf-main--capped'} data-sf="main">
        {heading === null ? content : (
          // A decision page's heading row is App's, and sits outside the error boundary, so a view that fails keeps
          // its h1. Its body starts 16 px under the row, as on every other screen.
          <>
            <HeadingRow title={heading}>{heading}</HeadingRow>
            <div className="sf-below">{content}</div>
          </>
        )}
      </main>

      <AppFooter onNavigate={(p) => setActivePage(p as Page)} />

      {/* §8.1: "Signed out. Showing the decisions saved in this browser." */}
      <div className="sf-sr" aria-live="polite" data-account-announcement="">
        {announcement}
      </div>
      <AccountDialog />
      <UploadDialog />
    </div>
  );
}
