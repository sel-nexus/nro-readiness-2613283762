// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {webcrypto} from 'node:crypto';
import {cleanup, render, screen, waitFor, within} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {useSyncExternalStore} from 'react';
import {MemoryRouter, Route, Routes} from 'react-router-dom';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {DispatchApprovalCard} from '../src/components/DispatchApprovalCard.jsx';
import {ReadinessTable} from '../src/components/ReadinessTable.jsx';
import Portfolio from '../src/pages/Portfolio.jsx';
import SiteWorkspace from '../src/pages/SiteWorkspace.jsx';
import {PERSON} from '../src/data/people.js';
import {siteFence, saveEvidence} from '../src/services/evidence.js';
import {runAssessment} from '../src/services/assessment.js';
import {fieldConfirmation, previewField, executeField} from '../src/services/decisions.js';
import {continueAs, readAccess, switchUser} from '../src/utils/access.js';
import {invalidateChangedApproval} from '../src/utils/dispatchApproval.js';
import {deriveReadiness} from '../src/utils/readiness.js';
import {createStore} from '../src/utils/storage.js';

const CIVIC = 'NRO-W-1847';
const PORTSIDE = 'NRO-W-1866';
const NOOP = () => {};

beforeEach(() => vi.stubGlobal('crypto', webcrypto));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); localStorage.clear(); });

/** Mount a real committed board with the specified persona and current route. */
function mountApp(userId, path = `/sites/${CIVIC}?tab=approval`) {
  const store = createStore(localStorage);
  expect(store.bootstrap().ok).toBe(true);
  expect(continueAs(store, userId).ok).toBe(true);
  const notify = vi.fn();
  function View() {
    const board = useSyncExternalStore(store.subscribe, store.getSnapshot);
    const siteId = path.includes(PORTSIDE) ? PORTSIDE : CIVIC;
    const site = board.sites[siteId];
    return path === '/' ? <Portfolio board={board} actor={readAccess(board)} query="" /> :
      <SiteWorkspace board={board} site={site} actor={readAccess(board)} store={store} notify={notify} />;
  }
  window.history.replaceState(null, '', path);
  render(<MemoryRouter initialEntries={[path]} future={{v7_startTransition: true, v7_relativeSplatPath: true}}>
    <Routes><Route path="*" element={<View />} /></Routes>
  </MemoryRouter>);
  return {store, notify, user: userEvent.setup()};
}

/** Save a real mandatory Power edit through the guarded evidence service. */
function changePower(store, status = 'Not Ready') {
  const board = store.getSnapshot();
  const site = board.sites[CIVIC];
  const fence = siteFence(store, board, site);
  return saveEvidence(store, {...fence, row: 'Power', status, source: 'Northwind Power feed',
    sourceAt: status === 'Ready' ? '2026-05-10T10:10:00' : '2026-05-12T09:40:00',
    commandId: `evidence-${site.rev}-${status}-${fence.expectedGeneration}`});
}

describe('dispatch approval review card', () => {
  it('shows the changed captured fields and locks both review decisions for an Operator', async () => {
    const {store} = mountApp(PERSON.elena);
    expect(changePower(store).ok).toBe(true);
    const card = await screen.findByRole('region', {name: 'Dispatch approval'});
    expect(within(card).getByRole('heading', {name: 'Needs review'})).toBeVisible();
    const table = within(card).getByRole('table', {name: 'Captured approval comparison'});
    expect(within(table).getByText('Power · status')).toBeVisible();
    expect(within(table).getByText('Ready')).toBeVisible();
    expect(within(table).getByText('Not Ready')).toBeVisible();
    expect(within(card).getByRole('button', {name: 'Approve dispatch again'})).toBeDisabled();
    expect(within(card).getByRole('button', {name: 'Reject dispatch approval'})).toBeDisabled();
    expect(within(card).getByText(/Only the program manager can renew or reject/)).toBeVisible();
  });

  it('renews only after evidence is restored and a successful assessment covers the current guard', async () => {
    const {store, user, notify} = mountApp(PERSON.elena);
    expect(changePower(store).ok).toBe(true);
    expect(changePower(store, 'Ready').ok).toBe(true);
    expect(switchUser(store, PERSON.priya).ok).toBe(true);
    const card = await screen.findByRole('region', {name: 'Dispatch approval'});
    expect(within(card).getByText('Values restored. A new approval is still required.')).toBeVisible();
    const renew = within(card).getByRole('button', {name: 'Approve dispatch again'});
    expect(renew).toBeDisabled();
    const board = store.getSnapshot();
    const assessment = await runAssessment(store, {siteId: CIVIC, commandId: 'assessment-cover-test',
      expectedSiteRev: board.sites[CIVIC].rev});
    expect(assessment.ok).toBe(true);
    expect(assessment.data.state).toBe('current');
    await user.clear(within(card).getByRole('textbox', {name: 'Decision rationale'}));
    await user.type(within(card).getByRole('textbox', {name: 'Decision rationale'}), 'Power confirmation restored and current evidence checked.');
    expect(await screen.findByRole('button', {name: 'Approve dispatch again'})).toBeEnabled();
    await user.click(screen.getByRole('button', {name: 'Approve dispatch again'}));
    await waitFor(() => expect(store.getSnapshot().sites[CIVIC].dispatchApprovalState.reviewStatus).toBe('Valid'));
    expect(store.getSnapshot().sites[CIVIC].dispatchApprovalState.approvals.at(-1).predecessorId).toBe('dap_1847_01');
    expect(notify).toHaveBeenCalledWith('success', 'Dispatch approval renewed');
  });

  it('allows Priya to reject with rationale while mandatory evidence remains invalid', async () => {
    const {store, user} = mountApp(PERSON.elena);
    expect(changePower(store).ok).toBe(true);
    expect(switchUser(store, PERSON.priya).ok).toBe(true);
    const card = await screen.findByRole('region', {name: 'Dispatch approval'});
    const reject = within(card).getByRole('button', {name: 'Reject dispatch approval'});
    expect(reject).toBeDisabled();
    await user.type(within(card).getByRole('textbox', {name: 'Decision rationale'}), 'Keep the crew blocked until power is confirmed.');
    expect(reject).toBeEnabled();
    await user.click(reject);
    await waitFor(() => expect(store.getSnapshot().sites[CIVIC].dispatchApprovalState.reviewStatus).toBe('Rejected'));
  });
});

describe('portfolio approval-review projection', () => {
  it('omits the summary at zero and adds one conditional review link/filter without changing KPIs', async () => {
    const {store} = mountApp(PERSON.marcus, '/');
    expect(screen.queryByRole('region', {name: 'Dispatch approvals needing review'})).not.toBeInTheDocument();
    const before = store.getSnapshot();
    expect(changePower(store).ok).toBe(true);
    const summary = await screen.findByRole('region', {name: 'Dispatch approvals needing review'});
    expect(within(summary).getByRole('status')).toHaveTextContent('1 dispatch approvals need review');
    expect(within(summary).getByRole('link', {name: 'Civic Center'})).toHaveAttribute('href', `/sites/${CIVIC}?tab=approval`);
    const after = store.getSnapshot();
    expect(Object.values(after.sites).map(site => site.id)).toEqual(Object.values(before.sites).map(site => site.id));
    expect(after.sites[CIVIC].dispatchApprovalState.reviewStatus).toBe('Needs review');
    expect(after.sites[CIVIC].risk).toBe('Red');
    const atRiskCount = within(screen.getByRole('region', {name: 'Portfolio totals'})).getByRole('heading', {name: 'Sites at risk'}).parentElement.querySelector('p').textContent;
    await userEvent.setup().click(within(summary).getByRole('button', {name: 'Review affected sites'}));
    expect(within(screen.getByRole('region', {name: 'Portfolio totals'})).getByRole('heading', {name: 'Sites at risk'}).parentElement.querySelector('p')).toHaveTextContent(atRiskCount);
    expect(within(screen.getByRole('table', {name: 'Site readiness register'})).getByText('Approval needs review')).toBeVisible();
  });

  it('preserves an independent Hold label ahead of a review marker', () => {
    const board = storeBoardWithReview();
    const sites = Object.values(board.sites).filter(site => site.id === CIVIC);
    render(<MemoryRouter><ReadinessTable board={board} sites={sites} sort={null} onSort={NOOP} /></MemoryRouter>);
    const row = screen.getByRole('row', {name: /Civic Center/});
    expect(within(row).getByText('Hold')).toBeVisible();
    expect(within(row).getByText('Approval needs review')).toBeVisible();
  });
});

/** Return a board projection with a review marker and independent Hold for the precedence case. */
function storeBoardWithReview() {
  const store = createStore(localStorage);
  store.bootstrap();
  const board = store.getSnapshot();
  const site = board.sites[CIVIC];
  return {...board, sites: {...board.sites, [CIVIC]: {...site, holdActive: true,
    dispatchApprovalState: {...site.dispatchApprovalState, reviewStatus: 'Needs review'}}}};
}
