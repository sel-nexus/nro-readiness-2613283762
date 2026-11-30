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
  /** Build Civic Center review state with a successful assessment at the current revision. */
  function eligibleRenewalBoard() {
    const {board} = civicFixture();
    const site = structuredClone(board.sites[CIVIC]);
    const state = {...site.dispatchApprovalState, guardRevision: 1, assessedRevision: 1, reviewStatus: 'Needs review',
      approvals: site.dispatchApprovalState.approvals.map(item => ({...item, state: 'Needs review', guardRevision: 1}))};
    site.dispatchApprovalState = state;
    site.assessment = {...site.assessment, guardRevision: 1, confidence: 60};
    return {...board, sites: {...board.sites, [CIVIC]: site}};
  }

  it('counts trimmed rationale in Unicode code points, including astral symbols at the 11/12 boundary', () => {
    const board = eligibleRenewalBoard();
    expect(renewalEligibility(board, CIVIC, PERSON.priya, ` ${'😀'.repeat(11)} `))
      .toContain('Enter a rationale of at least 12 Unicode code points.');
    expect(renewalEligibility(board, CIVIC, PERSON.priya, ` ${'😀'.repeat(12)} `)).toEqual([]);
  });

  it.each([undefined, null, 42, '     ', 'short'])('rejects missing or invalid rationale %s', rationale => {
    const board = eligibleRenewalBoard();
    expect(renewalEligibility(board, CIVIC, PERSON.priya, rationale))
      .toContain('Enter a rationale of at least 12 Unicode code points.');
  });

  const evidenceGateCases = ['Permit', 'Power', 'Transmission', 'Material'].flatMap(rowName => [
    [`missing ${rowName} row`, board => { delete board.sites[CIVIC].rows[rowName]; }, `${rowName} must be Ready and Current.`],
    [`${rowName} not ready`, board => { board.sites[CIVIC].rows[rowName].status = 'Not Ready'; }, `${rowName} must be Ready and Current.`],
    [`${rowName} not current`, board => { board.sites[CIVIC].rows[rowName].quality = 'Stale'; }, `${rowName} must be Ready and Current.`],
  ]);

  it.each([
    ...evidenceGateCases,
    ['confidence below threshold', board => { board.sites[CIVIC].assessment.confidence = 59; }, 'Confidence must be at least 60%.'],
    ['assessment outage', board => { board.faults.assessmentDown = true; }, 'Assessment service is unavailable.'],
    ['scenario assessment outage', board => { board.faults.scenarioAssessmentDown = true; }, 'Assessment service is unavailable.'],
    ['independent hold', board => { board.sites[CIVIC].holdActive = true; }, 'An independent site hold remains active.'],
    ['unresolved consequential proposal', board => {
      board.sites[CIVIC].proposal = {...board.sites[CIVIC].proposal, state: 'Pending approval'};
    }, 'Resolve the consequential plan proposal before renewing the dispatch approval.'],
    ['closed lifecycle', board => { board.sites[CIVIC].lifecycle = 'dispatched'; }, 'The site is not eligible for renewal.'],
    ['dispatched disposition', board => { board.sites[CIVIC].disposition = 'Dispatched'; }, 'The site is not eligible for renewal.'],
    ['on-air disposition', board => { board.sites[CIVIC].disposition = 'On air'; }, 'The site is not eligible for renewal.'],
    ['approval no longer under review', board => {
      board.sites[CIVIC].dispatchApprovalState.approvals[0].state = 'Valid';
    }, 'A current invalidated approval is required.'],
    ['consumed approval state', board => {
      board.sites[CIVIC].dispatchApprovalState.approvals[0].state = 'Consumed';
    }, 'A current invalidated approval is required.'],
    ['stale assessment revision', board => { board.sites[CIVIC].assessment.guardRevision = 0; },
      'A successful assessment of the current approval revision is required.'],
  ])('blocks renewal for %s without changing board state', (_case, change, reason) => {
    const board = eligibleRenewalBoard();
    change(board);
    const before = structuredClone(board);
    expect(renewalEligibility(board, CIVIC, PERSON.priya, 'Current evidence verified.')).toContain(reason);
    expect(board).toEqual(before);
  });

  it('rejects malformed, missing, or invalid lifecycle state without mutation', () => {
    const board = eligibleRenewalBoard();
    const malformed = structuredClone(board);
    malformed.sites[CIVIC].dispatchApprovalState.activeApprovalId = 'missing-approval';
    const before = structuredClone(malformed);
    expect(renewalEligibility(malformed, CIVIC, PERSON.priya, 'Current evidence verified.'))
      .toContain('A current invalidated approval is required.');
    expect(malformed).toEqual(before);
    expect(renewalEligibility({...board, sites: {...board.sites, [CIVIC]: {...board.sites[CIVIC], dispatchApprovalState: undefined}}},
      CIVIC, PERSON.priya, 'Current evidence verified.')).toContain('A current invalidated approval is required.');
  });

  it('accepts confidence exactly at 60 percent with current evidence and revision', () => {
    expect(renewalEligibility(eligibleRenewalBoard(), CIVIC, PERSON.priya, 'Current evidence verified.')).toEqual([]);
  });

  it.each([
    ['bad rationale', site => site, faults => faults, '😀'.repeat(11), 'BAD_INPUT'],
    ['unresolved consequential proposal', site => ({...site,
      proposal: {...site.proposal, state: 'Pending approval'}}), faults => faults, 'Current evidence verified.', 'BLOCKED'],
    ['not-ready evidence', site => ({...site, rows: {...site.rows, Permit: {...site.rows.Permit, status: 'Not Ready'}}}),
      faults => faults, 'Current evidence verified.', 'BLOCKED'],
    ['stale evidence', site => ({...site, rows: {...site.rows, Permit: {...site.rows.Permit, quality: 'Stale'}}}),
      faults => faults, 'Current evidence verified.', 'BLOCKED'],
    ['low confidence', site => ({...site, assessment: {...site.assessment, confidence: 59}}),
      faults => faults, 'Current evidence verified.', 'BLOCKED'],
    ['assessment outage', site => site, faults => ({...faults, assessmentDown: true}), 'Current evidence verified.', 'BLOCKED'],
    ['independent hold', site => ({...site, holdActive: true}), faults => faults, 'Current evidence verified.', 'BLOCKED'],
    ['closed lifecycle', site => ({...site, lifecycle: 'dispatched'}), faults => faults, 'Current evidence verified.', 'BLOCKED'],
    ['stale assessment revision', site => ({...site, assessment: {...site.assessment, guardRevision: 0}}),
      faults => faults, 'Current evidence verified.', 'BLOCKED'],
  ])('rejects %s at the command boundary without modifying persisted state', (_case, updateSite, updateFaults, rationale, code) => {
    const store = openStore(PERSON.priya);
    const board = store.getSnapshot();
    const site = board.sites[CIVIC];
    const needsReview = {...site, dispatchApprovalState: {...site.dispatchApprovalState, guardRevision: 1,
      assessedRevision: 1, reviewStatus: 'Needs review',
      approvals: site.dispatchApprovalState.approvals.map(item => ({...item, state: 'Needs review', guardRevision: 1}))},
      assessment: {...site.assessment, guardRevision: 1, confidence: 60}, rev: site.rev + 1};
    expect(store.commit({commandId: `prepare-${code}`, siteId: CIVIC, expectedSiteRev: site.rev},
      () => ({writes: {sites: {...board.sites, [CIVIC]: needsReview}}})).ok).toBe(true);
    const prepared = store.getSnapshot();
    const preparedSite = prepared.sites[CIVIC];
    expect(store.commit({commandId: `prepare-gate-${code}`, siteId: CIVIC, expectedSiteRev: preparedSite.rev},
      () => ({writes: {sites: {...prepared.sites, [CIVIC]: {...updateSite(preparedSite), rev: preparedSite.rev + 1}},
        faults: updateFaults(prepared.faults)}})).ok).toBe(true);
    const before = structuredClone(store.getSnapshot());
    const result = requestApprovalRenewal(store, {siteId: CIVIC, commandId: `renew-denied-${code}`, rationale});
    expect(result).toMatchObject({ok: false, error: {code}});
    expect(store.getSnapshot()).toEqual(before);
  });

  it('rejects a non-Priya renewal without modifying persisted state', () => {
    const store = openStore(PERSON.elena);
    const before = structuredClone(store.getSnapshot());
    const result = requestApprovalRenewal(store, {siteId: CIVIC, commandId: 'renew-role-denied', rationale: 'Current evidence verified.'});
    expect(result).toMatchObject({ok: false, error: {code: 'FORBIDDEN'}});
    expect(store.getSnapshot()).toEqual(before);
  });

  it('requires all current eligibility gates and prevents non-Priya approval decisions', () => {
    const {board} = civicFixture();
    const site = board.sites[CIVIC];
    const needsReview = {...site, dispatchApprovalState: {...site.dispatchApprovalState, guardRevision: 1,
      reviewStatus: 'Needs review', approvals: site.dispatchApprovalState.approvals.map(item => ({...item, state: 'Needs review'}))}};
    const changedBoard = {...board, sites: {...board.sites, [CIVIC]: needsReview}};
    const failures = renewalEligibility(changedBoard, CIVIC, PERSON.priya, '       ');
    expect(failures).toContain('Enter a rationale of at least 12 Unicode code points.');
    expect(failures).toContain('A successful assessment of the current approval revision is required.');
    expect(renewalEligibility(changedBoard, CIVIC, PERSON.elena, 'Valid evidence restored today.'))
      .toContain('Only Priya Raman may renew a dispatch approval.');
    const operatorStore = openStore(PERSON.elena);
    expect(requestApprovalRenewal(operatorStore, {siteId: CIVIC, commandId: 'renew-denied', rationale: 'Valid evidence restored today.'}).error.code)
      .toBe('FORBIDDEN');
  });

  /** Prepare a real persisted invalidation before exercising the rejection command. */
  function invalidatedApprovalStore(userId = PERSON.priya) {
    const store = openStore(userId);
    const board = store.getSnapshot();
    const site = board.sites[CIVIC];
    const changedSite = {...site, rows: {...site.rows, Power: {...site.rows.Power, status: 'Not Ready'}}, rev: site.rev + 1};
    expect(store.commit({commandId: 'prepare-rejection-evidence', siteId: CIVIC, expectedSiteRev: site.rev},
      () => ({writes: {sites: {...board.sites, [CIVIC]: changedSite}}})).ok).toBe(true);

    const changedBoard = store.getSnapshot();
    const changed = invalidateChangedApproval(changedBoard, CIVIC, PERSON.elena);
    expect(changed.ok).toBe(true);
    const changedCurrentSite = changedBoard.sites[CIVIC];
    expect(store.commit({commandId: 'prepare-rejection-invalidated', siteId: CIVIC,
      expectedSiteRev: changedCurrentSite.rev, expectedGeneration: changedBoard.audit.generation,
      expectedSessionToken: changedBoard.session.token, expectedSessionEpoch: store.getSessionEpoch()},
    () => ({writes: changed.data.writes})).ok).toBe(true);
    return store;
  }

  it('denies a non-Priya rejection without changing persisted state, audit, or notices', () => {
    const store = invalidatedApprovalStore(PERSON.elena);
    const before = structuredClone(store.getSnapshot());
    const result = rejectDispatchApproval(store, {siteId: CIVIC, commandId: 'reject-role-denied',
      rationale: 'Do not release this crew yet.'});
    expect(result).toMatchObject({ok: false, error: {code: 'FORBIDDEN'}});
    const after = store.getSnapshot();
    expect(after).toEqual(before);
    expect(after.sites[CIVIC]).toEqual(before.sites[CIVIC]);
    expect(after.audit).toEqual(before.audit);
    expect(after.program.notices).toEqual(before.program.notices);
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['non-string', 42],
    ['blank', '     '],
    ['11 Unicode code points', '😀'.repeat(11)],
  ])('denies rejection with a %s rationale without changing persisted state, audit, or notices', (_case, rationale) => {
    const store = invalidatedApprovalStore();
    const before = structuredClone(store.getSnapshot());
    const result = rejectDispatchApproval(store, {siteId: CIVIC, commandId: `reject-rationale-denied-${_case}`, rationale});
    expect(result).toMatchObject({ok: false, error: {code: 'BAD_INPUT'}});
    const after = store.getSnapshot();
    expect(after).toEqual(before);
    expect(after.sites[CIVIC]).toEqual(before.sites[CIVIC]);
    expect(after.audit).toEqual(before.audit);
    expect(after.program.notices).toEqual(before.program.notices);
  });

  it('blocks rejection for a current valid approval without changing persisted state, audit, or notices', () => {
    const store = openStore(PERSON.priya);
    const before = structuredClone(store.getSnapshot());
    const result = rejectDispatchApproval(store, {siteId: CIVIC, commandId: 'reject-not-invalidated',
      rationale: 'Do not release this crew yet.'});
    expect(result).toMatchObject({ok: false, error: {code: 'BLOCKED'}});
    const after = store.getSnapshot();
    expect(after).toEqual(before);
    expect(after.audit).toEqual(before.audit);
    expect(after.program.notices).toEqual(before.program.notices);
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
