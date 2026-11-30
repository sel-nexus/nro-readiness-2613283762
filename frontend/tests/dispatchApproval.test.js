/** Verify immutable dispatch snapshots, normalized comparison order, and conservative seed migration. */
import {describe, expect, it} from 'vitest';
import {DISPATCH_APPROVALS, makeDispatchApprovalBaseline, validDispatchApprovalState} from '../src/data/dispatchApprovals.js';
import {makeBaseline} from '../src/data/baseline.js';
import {compareCapturedApproval, createBaselineDispatchApprovalState, invalidateChangedApproval,
  migrateCivicCenterApproval, requestApprovalRenewal, rejectDispatchApproval, renewalEligibility,
  captureApprovalSnapshot, validateApprovalState} from '../src/utils/dispatchApproval.js';
import {continueAs} from '../src/utils/access.js';
import {createStore} from '../src/utils/storage.js';
import {PERSON} from '../src/data/people.js';

const CIVIC = 'NRO-W-1847';
const originalApproval = DISPATCH_APPROVALS[CIVIC].approvals[0];

/** Build the current exact Civic Center board and its crew assignment. */
function civicFixture() {
  const board = makeBaseline();
  return {board, site: board.sites[CIVIC], assignment: board.program.crew.find(item => item.siteId === CIVIC)};
}

/** Boot the real store with a selected workshop persona. */
function openStore(userId = PERSON.elena) {
  const data = new Map();
  const store = createStore({getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key)});
  expect(store.bootstrap().ok).toBe(true);
  expect(continueAs(store, userId).ok).toBe(true);
  return store;
}

/** Build a persisted-style old approval event for the Civic Center fixture. */
function legacyAudit(board) {
  const event = board.audit.events.find(item => item.siteId === CIVIC && item.verb === 'Approval');
  return {...board.audit, events: board.audit.events.map(item => item === event
    ? {...item, decisionId: 'approval_1847_0511'} : item)};
}

describe('Civic Center dispatch approval seed', () => {
  it('captures the exact baseline authority, mandatory evidence, plan and assessment', () => {
    const {board} = civicFixture();
    const state = board.sites[CIVIC].dispatchApprovalState;
    expect(state).toMatchObject({siteId: CIVIC, guardRevision: 0, assessedRevision: 0,
      evidenceGuardRevision: 0, planGuardRevision: 0, activeApprovalId: 'dap_1847_01', reviewStatus: 'Valid'});
    const approval = state.approvals[0];
    expect(approval).toMatchObject({id: 'dap_1847_01', predecessorId: null, state: 'Valid', scope: 'dispatch',
      approverId: 'NRO-E-10421', approvedAt: '2026-05-11T15:45:00',
      rationale: 'Evidence is current and no prerequisite is open.', assessmentSnapshotId: 'snap_1847_1540',
      assessmentCorrelationId: 'corr_1847_a', assessmentModel: 'nro-readiness-sim 1.4.2'});
    expect(approval.snapshot.plan).toEqual({siteId: CIVIC, plannedDay: '2026-05-16', supplierId: 'civic',
      agreementId: 'AGR-CC-1844', crewLeadId: 'NRO-E-22881', crewSize: 4, depot: 'West Metro Yard',
      shiftAt: '2026-05-16T07:00:00', disposition: 'Ready for dispatch'});
    expect(approval.snapshot.evidence).toEqual([
      {row: 'Permit', status: 'Ready', quality: 'Current', source: 'City portal', sourceAt: '2026-05-06T09:00:00'},
      {row: 'Power', status: 'Ready', quality: 'Current', source: 'Northwind Power feed', sourceAt: '2026-05-10T10:10:00'},
      {row: 'Transmission', status: 'Ready', quality: 'Current', source: 'DDL', sourceAt: '2026-05-09T11:00:00'},
      {row: 'Material', status: 'Ready', quality: 'Current', source: 'Brightline Materials', sourceAt: '2026-05-11T08:40:00'},
    ]);
    expect(approval.snapshot.assessment).toEqual({snapshotId: 'snap_1847_1540', probability: 92, confidence: 90,
      model: 'nro-readiness-sim 1.4.2', correlationId: 'corr_1847_a'});
    expect(board.program.notices).toHaveLength(12);
    expect(board.audit.events).toHaveLength(50);
  });

  it('returns independent copies and rejects malformed or duplicate approval state', () => {
    const first = makeDispatchApprovalBaseline();
    first[CIVIC].approvals[0].snapshot.plan.crewSize = 99;
    expect(makeDispatchApprovalBaseline()[CIVIC].approvals[0].snapshot.plan.crewSize).toBe(4);
    expect(validDispatchApprovalState(createBaselineDispatchApprovalState())).toBe(true);
    expect(validDispatchApprovalState(null)).toBe(false);
    const duplicate = structuredClone(DISPATCH_APPROVALS[CIVIC]);
    duplicate.approvals.push(structuredClone(duplicate.approvals[0]));
    expect(validDispatchApprovalState(duplicate)).toBe(false);
    expect(validateApprovalState({...createBaselineDispatchApprovalState(), activeApprovalId: 'missing'})).toBe(false);
  });
});

describe('captured-value comparison', () => {
  it('reports each material evidence and plan field in deterministic order', () => {
    const {site, assignment} = civicFixture();
    const changedSite = structuredClone(site);
    changedSite.rows.Permit.status = 'Unavailable';
    changedSite.rows.Permit.quality = 'Missing';
    changedSite.rows.Permit.source = 'Changed City Portal';
    changedSite.rows.Permit.sourceAt = null;
    changedSite.rows.Power.status = 'Not Ready';
    changedSite.plan.plannedDay = '2026-05-17';
    changedSite.plan.supplierId = 'northwind';
    changedSite.plan.agreementId = 'AGR-NW-2291';
    changedSite.disposition = 'Hold';
    const changedAssignment = {...assignment, leadId: 'NRO-E-22894', size: 5, depot: 'Oakland Yard', shiftAt: '2026-05-17T07:00:00'};
    const comparison = compareCapturedApproval(originalApproval, changedSite, changedAssignment);
    expect(comparison.valid).toBe(true);
    expect(comparison.changedFields).toEqual([
      'Permit.status', 'Permit.quality', 'Permit.source', 'Permit.sourceAt', 'Power.status',
      'plan.plannedDay', 'plan.supplierId', 'plan.agreementId', 'plan.crewLeadId', 'plan.crewSize',
      'plan.depot', 'plan.shiftAt', 'plan.disposition',
    ]);
    expect(comparison.evidenceChanged).toBe(true);
    expect(comparison.planChanged).toBe(true);
  });

  it('ignores note, upload, watch-row, score-only, and source-health changes', () => {
    const {site, assignment} = civicFixture();
    const viewOnlySite = structuredClone(site);
    viewOnlySite.notes.push({id: 'note-new', text: 'Operator note'});
    viewOnlySite.rows.Civil.status = 'In progress';
    viewOnlySite.assessment.probability = 80;
    const comparison = compareCapturedApproval(originalApproval, viewOnlySite, assignment);
    expect(comparison).toMatchObject({valid: true, changedFields: [], evidenceChanged: false, planChanged: false});
  });

  it('fails closed when required comparison data or a mandatory evidence row is absent', () => {
    const {site, assignment} = civicFixture();
    expect(compareCapturedApproval(originalApproval, site, null).valid).toBe(false);
    const missing = structuredClone(site);
    delete missing.rows.Power;
    expect(compareCapturedApproval(originalApproval, missing, assignment)).toMatchObject({valid: false, changedFields: []});
    expect(compareCapturedApproval(null, site, assignment).valid).toBe(false);
  });

  it('captures current evidence and crew assignment by value without retaining mutable references', () => {
    const {site, assignment} = civicFixture();
    const captured = captureApprovalSnapshot(site, assignment);
    expect(captured.evidence.map(row => row.row)).toEqual(['Permit', 'Power', 'Transmission', 'Material']);
    expect(captured.plan).toMatchObject({crewLeadId: 'NRO-E-22881', crewSize: 4, depot: 'West Metro Yard'});
    site.rows.Power.status = 'Not Ready';
    expect(captured.evidence[1].status).toBe('Ready');
    expect(captureApprovalSnapshot(site, null)).toBeNull();
  });
});

describe('dispatch approval invalidation', () => {
  it('invalidates Civic Center once, appends one lifecycle event, and creates one stable unread notice', () => {
    const {board} = civicFixture();
    const civic = structuredClone(board.sites[CIVIC]);
    civic.rows.Power.status = 'Not Ready';
    const candidate = {...board, sites: {...board.sites, [CIVIC]: civic}};
    const first = invalidateChangedApproval(candidate, CIVIC, PERSON.elena);
    expect(first.ok).toBe(true);
    expect(first.data).toMatchObject({changed: true, approvalId: 'dap_1847_01', guardRevision: 1,
      changedFields: ['Power.status']});
    const writes = first.data.writes;
    expect(writes.sites[CIVIC].dispatchApprovalState).toMatchObject({guardRevision: 1, reviewStatus: 'Needs review'});
    expect(writes.sites[CIVIC].dispatchApprovalState.approvals[0]).toMatchObject({state: 'Needs review', guardRevision: 1});
    expect(writes.program.notices.filter(notice => notice.id === 'dispatch_review_dap_1847_01'))
      .toHaveLength(1);
    expect(writes.program.notices.find(notice => notice.id === 'dispatch_review_dap_1847_01').unread).toBe(true);
    expect(writes.audit.events.filter(event => event.verb === 'Dispatch approval invalidated')).toHaveLength(1);
    const repeat = invalidateChangedApproval({...candidate, ...writes}, CIVIC, PERSON.elena);
    expect(repeat.ok).toBe(true);
    expect(repeat.data.writes.sites[CIVIC].dispatchApprovalState.guardRevision).toBe(1);
    expect(repeat.data.writes.audit).toBeUndefined();
    expect(repeat.data.writes.program.notices.filter(notice => notice.id === 'dispatch_review_dap_1847_01')).toHaveLength(1);
  });

  it('does not invalidate when evidence is restored; the old approval remains Needs review', () => {
    const {board} = civicFixture();
    const changed = structuredClone(board.sites[CIVIC]);
    changed.rows.Power.status = 'Not Ready';
    const first = invalidateChangedApproval({...board, sites: {...board.sites, [CIVIC]: changed}}, CIVIC);
    const needsReview = first.data.writes.sites[CIVIC];
    const restored = {...needsReview, rows: {...needsReview.rows, Power: board.sites[CIVIC].rows.Power}};
    const recheck = invalidateChangedApproval({...board, sites: {...board.sites, [CIVIC]: restored}}, CIVIC);
    expect(recheck.data.changed).toBe(false);
    expect(needsReview.dispatchApprovalState.approvals[0].state).toBe('Needs review');
  });

  it('leaves other sites without explicit approval under their existing rules', () => {
    const {board} = civicFixture();
    const result = invalidateChangedApproval(board, 'NRO-W-1842');
    expect(result).toEqual({ok: true, data: {changed: false, siteId: 'NRO-W-1842'}});
  });
});

describe('approval renewal and rejection', () => {
  it('requires all current eligibility gates and prevents non-Priya approval decisions', () => {
    const {board} = civicFixture();
    const site = board.sites[CIVIC];
    const needsReview = {...site, dispatchApprovalState: {...site.dispatchApprovalState, guardRevision: 1,
      reviewStatus: 'Needs review', approvals: site.dispatchApprovalState.approvals.map(item => ({...item, state: 'Needs review'}))}};
    const changedBoard = {...board, sites: {...board.sites, [CIVIC]: needsReview}};
    const failures = renewalEligibility(changedBoard, CIVIC, PERSON.priya, '       ');
    expect(failures).toContain('Enter a rationale of at least 12 characters.');
    expect(failures).toContain('A successful assessment of the current approval revision is required.');
    expect(renewalEligibility(changedBoard, CIVIC, PERSON.elena, 'Valid evidence restored today.'))
      .toContain('Only Priya Raman may renew a dispatch approval.');
    const operatorStore = openStore(PERSON.elena);
    expect(requestApprovalRenewal(operatorStore, {siteId: CIVIC, commandId: 'renew-denied', rationale: 'Valid evidence restored today.'}).error.code)
      .toBe('FORBIDDEN');
  });

  it('allows Priya to reject an invalidated approval with rationale while evidence is still invalid', () => {
    const store = openStore(PERSON.priya);
    const original = store.getSnapshot();
    const changed = structuredClone(original.sites[CIVIC]);
    changed.rows.Power.status = 'Not Ready';
    const invalidation = invalidateChangedApproval({...original, sites: {...original.sites, [CIVIC]: changed}}, CIVIC, PERSON.elena);
    const currentBoard = store.getSnapshot();
    const currentSite = currentBoard.sites[CIVIC];
    expect(store.commit({commandId: 'prepare-evidence-change', siteId: CIVIC, expectedSiteRev: currentSite.rev}, () => ({writes: {
      sites: {...currentBoard.sites, [CIVIC]: {...currentSite, rows: {...currentSite.rows, Power: {...currentSite.rows.Power, status: 'Not Ready'}}, rev: currentSite.rev + 1}},
    }})).ok).toBe(true);
    const changedBoard = store.getSnapshot();
    const changedSite = changedBoard.sites[CIVIC];
    const actualInvalidation = invalidateChangedApproval(changedBoard, CIVIC, PERSON.elena);
    const persisted = store.commit({commandId: 'prepare-invalidated', siteId: CIVIC, expectedSiteRev: changedSite.rev,
      expectedGeneration: changedBoard.audit.generation, expectedSessionToken: changedBoard.session.token,
      expectedSessionEpoch: store.getSessionEpoch()}, () => ({writes: actualInvalidation.data.writes}));
    expect(persisted.ok).toBe(true);
    const result = rejectDispatchApproval(store, {siteId: CIVIC, commandId: 'reject-civic', rationale: 'Do not release this crew yet.'});
    expect(result.ok).toBe(true);
    expect(store.getSnapshot().sites[CIVIC].dispatchApprovalState).toMatchObject({reviewStatus: 'Rejected'});
    expect(store.getSnapshot().sites[CIVIC].dispatchApprovalState.approvals[0].state).toBe('Rejected');
    expect(store.getSnapshot().program.notices.find(notice => notice.id === 'dispatch_review_dap_1847_01').unread).toBe(false);
  });
});

describe('conservative approval migration', () => {
  it('retains the valid seeded approval only when plan, evidence and historical proof match', () => {
    const {site, assignment, board} = civicFixture();
    const migrated = migrateCivicCenterApproval(site, assignment, legacyAudit(board));
    expect(migrated).toEqual(createBaselineDispatchApprovalState());
    expect(migrated.reviewStatus).toBe('Valid');
  });

  it('does not infer valid authority from changed or ambiguous evidence', () => {
    const {site, assignment, board} = civicFixture();
    site.rows.Power.sourceAt = '2026-05-12T09:40:00';
    expect(migrateCivicCenterApproval(site, assignment, legacyAudit(board))).toBeNull();
    const clean = civicFixture();
    expect(migrateCivicCenterApproval(clean.site, clean.assignment, {...clean.board.audit, snapshots: {}})).toBeNull();
    clean.site.lifecycle = 'dispatched';
    expect(migrateCivicCenterApproval(clean.site, clean.assignment, legacyAudit(clean.board))).toBeNull();
  });
});
