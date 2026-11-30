/** Seed immutable approval history and revision state for Civic Center's dispatch authorization. */
import {freezeTree, PERSON} from './people.js';

export const CIVIC_CENTER_ID = 'NRO-W-1847';
export const BASELINE_APPROVAL_ID = 'dap_1847_01';
export const BASELINE_SNAPSHOT_ID = 'dap_snapshot_1847_01';

const evidence = [
  {row: 'Permit', status: 'Ready', quality: 'Current', source: 'City portal', sourceAt: '2026-05-06T09:00:00'},
  {row: 'Power', status: 'Ready', quality: 'Current', source: 'Northwind Power feed', sourceAt: '2026-05-10T10:10:00'},
  {row: 'Transmission', status: 'Ready', quality: 'Current', source: 'DDL', sourceAt: '2026-05-09T11:00:00'},
  {row: 'Material', status: 'Ready', quality: 'Current', source: 'Brightline Materials', sourceAt: '2026-05-11T08:40:00'},
];

const approvedSnapshot = {
  id: BASELINE_SNAPSHOT_ID,
  siteId: CIVIC_CENTER_ID,
  plan: {
    siteId: CIVIC_CENTER_ID,
    plannedDay: '2026-05-16',
    supplierId: 'civic',
    agreementId: 'AGR-CC-1844',
    crewLeadId: PERSON.luis,
    crewSize: 4,
    depot: 'West Metro Yard',
    shiftAt: '2026-05-16T07:00:00',
    disposition: 'Ready for dispatch',
  },
  evidence,
  assessment: {snapshotId: 'snap_1847_1540', probability: 92, confidence: 90,
    model: 'nro-readiness-sim 1.4.2', correlationId: 'corr_1847_a'},
};

const baselineApproval = {
  id: BASELINE_APPROVAL_ID,
  assignmentId: 'crew_1847',
  predecessorId: null,
  state: 'Valid',
  scope: 'dispatch',
  approverId: PERSON.priya,
  approvedAt: '2026-05-11T15:45:00',
  rationale: 'Evidence is current and no prerequisite is open.',
  guardRevision: 0,
  approvedSnapshotId: BASELINE_SNAPSHOT_ID,
  assessmentSnapshotId: 'snap_1847_1540',
  assessmentCorrelationId: 'corr_1847_a',
  assessmentModel: 'nro-readiness-sim 1.4.2',
  invalidation: {changedFields: [], invalidatedAt: null, rule: null},
  consumedAt: null,
  snapshot: approvedSnapshot,
};

export const DISPATCH_APPROVALS = freezeTree({
  [CIVIC_CENTER_ID]: {
    siteId: CIVIC_CENTER_ID,
    guardRevision: 0,
    assessedRevision: 0,
    evidenceGuardRevision: 0,
    planGuardRevision: 0,
    lastComparedSnapshotId: BASELINE_SNAPSHOT_ID,
    activeApprovalId: BASELINE_APPROVAL_ID,
    reviewStatus: 'Valid',
    approvals: [baselineApproval],
  },
});

/** Return a fresh copy so callers cannot mutate the fixture. */
export function makeDispatchApprovalBaseline() {
  return structuredClone(DISPATCH_APPROVALS);
}

/** Recognize an optional approval state with unique IDs and valid active lineage. */
export function validDispatchApprovalState(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)
    || !['guardRevision', 'assessedRevision', 'evidenceGuardRevision', 'planGuardRevision'].every(key => Number.isSafeInteger(state[key]) && state[key] >= 0)
    || !Array.isArray(state.approvals)
    || !['Valid', 'Needs review', 'Rejected', 'Consumed', null].includes(state.reviewStatus)
    || (state.activeApprovalId !== null && typeof state.activeApprovalId !== 'string')) return false;
  const ids = new Set();
  for (const approval of state.approvals) {
    if (!approval || typeof approval !== 'object' || Array.isArray(approval) || typeof approval.id !== 'string'
      || ids.has(approval.id) || !['Valid', 'Needs review', 'Rejected', 'Consumed'].includes(approval.state)
      || approval.scope !== 'dispatch' || !approval.snapshot || !Array.isArray(approval.snapshot.evidence)) return false;
    ids.add(approval.id);
  }
  return state.activeApprovalId === null || ids.has(state.activeApprovalId);
}
