/** Compare captured dispatch approval values and conservatively restore the seeded authority. */
import {CIVIC_CENTER_ID, DISPATCH_APPROVALS, makeDispatchApprovalBaseline, validDispatchApprovalState} from '../data/dispatchApprovals.js';
import {PERSON} from '../data/people.js';
import {BOARD_AT, MODEL} from '../data/register.js';
import {deriveReadiness, MANDATORY} from './readiness.js';

const EVIDENCE_ORDER = Object.freeze(['Permit', 'Power', 'Transmission', 'Material']);
const EVIDENCE_FIELDS = Object.freeze(['status', 'quality', 'source', 'sourceAt']);
const PLAN_FIELDS = Object.freeze(['siteId', 'plannedDay', 'supplierId', 'agreementId', 'crewLeadId', 'crewSize', 'depot', 'shiftAt', 'disposition']);

/** Find the assignment captured by an approval's frozen crew plan. */
function findCapturedAssignment(board, siteId, approval) {
  const assignmentId = approval.assignmentId ?? (siteId === CIVIC_CENTER_ID ? 'crew_1847' : null);
  return board.program.crew.find(item => item.siteId === siteId && item.id === assignmentId) ?? null;
}

/** Recognize a plain record before reading its fields. */
function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Represent an absent optional captured field explicitly. */
function normalized(value) {
  return value === undefined ? null : value;
}

/** Append one normalized difference to the deterministic comparison. */
function compareField(changes, path, approvedValue, currentValue) {
  const approved = normalized(approvedValue);
  const current = normalized(currentValue);
  if (!Object.is(approved, current)) changes.push({path, approved, current});
}

/** Compare captured mandatory evidence and crew-plan values in contract order.
 *
 * Args:
 *   approval: Approval record containing its immutable snapshot.
 *   current: Current site record with its persisted plan and evidence.
 *   assignment: Current crew assignment for that site.
 * Returns:
 *   A valid comparison with ordered field changes; malformed input fails closed.
 */
export function compareCapturedApproval(approval, current, assignment) {
  if (!isRecord(approval) || !isRecord(approval.snapshot) || !isRecord(approval.snapshot.plan)
    || !Array.isArray(approval.snapshot.evidence) || !isRecord(current) || !isRecord(current.plan)
    || !isRecord(current.rows) || !isRecord(assignment)) {
    return {valid: false, changedFields: [], changes: [], evidenceChanged: false, planChanged: false};
  }
  const changes = [];
  for (const rowName of EVIDENCE_ORDER) {
    const approved = approval.snapshot.evidence.find(row => row?.row === rowName);
    const row = current.rows[rowName];
    if (!isRecord(approved) || !isRecord(row)) {
      return {valid: false, changedFields: [], changes: [], evidenceChanged: false, planChanged: false};
    }
    for (const field of EVIDENCE_FIELDS) compareField(changes, `${rowName}.${field}`, approved[field], row[field]);
  }
  const currentValues = {
    siteId: current.id,
    plannedDay: current.plan.plannedDay,
    supplierId: current.plan.supplierId,
    agreementId: current.plan.agreementId,
    crewLeadId: assignment.leadId,
    crewSize: assignment.size,
    depot: assignment.depot,
    shiftAt: assignment.shiftAt,
    disposition: current.disposition,
  };
  for (const field of PLAN_FIELDS) compareField(changes, `plan.${field}`, approval.snapshot.plan[field], currentValues[field]);
  const changedFields = changes.map(change => change.path);
  return {valid: true, changedFields, changes,
    evidenceChanged: changedFields.some(field => !field.startsWith('plan.')),
    planChanged: changedFields.some(field => field.startsWith('plan.'))};
}

/** Capture mandatory evidence and the explicitly approved crew plan by value. */
export function captureApprovalSnapshot(site, assignment, assessment = site?.assessment) {
  if (!isRecord(site) || !isRecord(site.plan) || !isRecord(site.rows) || !isRecord(assignment)) return null;
  const evidence = EVIDENCE_ORDER.map(rowName => {
    const row = site.rows[rowName];
    return isRecord(row) ? {row: rowName, ...Object.fromEntries(EVIDENCE_FIELDS.map(field => [field, normalized(row[field])]))} : null;
  });
  if (evidence.some(row => row === null)) return null;
  return {
    id: null,
    siteId: site.id,
    plan: {
      siteId: site.id,
      plannedDay: normalized(site.plan.plannedDay),
      supplierId: normalized(site.plan.supplierId),
      agreementId: normalized(site.plan.agreementId),
      crewLeadId: normalized(assignment.leadId),
      crewSize: normalized(assignment.size),
      depot: normalized(assignment.depot),
      shiftAt: normalized(assignment.shiftAt),
      disposition: normalized(site.disposition),
    },
    evidence,
    assignmentId: assignment.id ?? null,
    assessment: {snapshotId: normalized(assessment?.snapshotId), probability: normalized(assessment?.probability),
      confidence: normalized(assessment?.confidence), model: normalized(assessment?.model), correlationId: normalized(assessment?.correlationId)},
  };
}

/** Create an isolated copy of the canonical approval lifecycle seed. */
export function createBaselineDispatchApprovalState() {
  return makeDispatchApprovalBaseline()[CIVIC_CENTER_ID];
}

/** Validate optional lifecycle state and reject malformed or dangling authority. */
export function validateApprovalState(state) {
  return validDispatchApprovalState(state);
}

/** Retain the original approval only when its evidence, plan and history are verifiable. */
export function migrateCivicCenterApproval(site, assignment, audit) {
  if (!isRecord(site) || !isRecord(assignment) || !isRecord(audit) || site.id !== CIVIC_CENTER_ID || site.lifecycle !== 'open') return null;
  const legacyDecision = site.decisions?.find(decision => decision.id === 'approval_1847_0511' && decision.verb === 'approve');
  const approvalEvents = audit.events?.filter(event => event.siteId === CIVIC_CENTER_ID
    && event.verb === 'Approval' && event.decisionId === 'approval_1847_0511') ?? [];
  const decisionEvent = approvalEvents[0] ?? audit.events?.find(event => event.siteId === CIVIC_CENTER_ID
    && event.verb === 'Approval' && event.decisionId === 'approval_1847_0511');
  const legacySnapshot = audit.snapshots?.[legacyDecision?.assessmentRef];
  const conflictingHistory = approvalEvents.length > 1 || audit.events?.some(event => event.siteId === CIVIC_CENTER_ID
    && event.seq > (decisionEvent?.seq ?? -1) && ['Dispatched', 'On air', 'Disposition'].includes(event.verb));
  const verifiableLegacyEvent = decisionEvent?.verb === 'Approval';
  if (!legacyDecision || !verifiableLegacyEvent || conflictingHistory || !isRecord(legacySnapshot) || legacySnapshot.siteId !== CIVIC_CENTER_ID) return null;
  const approval = DISPATCH_APPROVALS[CIVIC_CENTER_ID].approvals[0];
  const current = {...site, plan: site.plan, rows: site.rows};
  const comparison = compareCapturedApproval(approval, current, assignment);
  if (!comparison.valid || comparison.changedFields.length > 0) return null;
  return createBaselineDispatchApprovalState();
}

/** Migrate only Civic Center's verifiable approval, without requiring approvals elsewhere. */
export function migrateDispatchApprovalStates(sites, program, audit) {
  if (!isRecord(sites) || !isRecord(program) || !isRecord(audit)) return {};
  const site = sites[CIVIC_CENTER_ID];
  const assignment = program.crew?.find(item => item.siteId === CIVIC_CENTER_ID);
  const state = migrateCivicCenterApproval(site, assignment, audit);
  return state ? {[CIVIC_CENTER_ID]: state} : {};
}

/** Report the stable policy field order for external deterministic tests and views. */
export function approvalComparisonOrder() {
  return [...EVIDENCE_ORDER, ...PLAN_FIELDS.map(field => `plan.${field}`)];
}

/** Return one safe command error envelope without exposing persisted record data. */
function commandError(code, message) {
  return {ok: false, error: {code, message}};
}

/** Allocate an audit sequence and event id without mutating the input ledger. */
function makeLifecycleEvent(board, actorId, site, approval, verb, changedFields = [], rationale = null, predecessorId = null, successorId = null) {
  const seq = board.audit.nextSeq;
  const id = `ev_dispatch_approval_${seq}`;
  const event = {
    id, seq, siteId: site.id, at: BOARD_AT, actorKind: actorId === 'local-source' ? 'source' : 'person',
    actorId, verb, decisionId: null, uploadId: null, workflowId: null, row: null,
    approvalId: approval.id, predecessorId, successorId,
    guardRevision: site.dispatchApprovalState.guardRevision, changedFields,
    snapshotId: null, output: null, confidence: null,
    model: approval.assessmentModel ?? site.assessment?.model ?? MODEL,
    correlationId: approval.assessmentCorrelationId ?? site.assessment?.correlationId ?? null,
    rationale, detail: changedFields.length ? changedFields.join(', ') : approval.state,
    transition: null, holdId: null, disposition: null,
  };
  return {id, audit: {...board.audit, nextSeq: seq + 1, events: [...board.audit.events, event]}};
}

/** Compare an active authorization with committed evidence and plan, transitioning once on change.
 *
 * Args:
 *   board: Complete committed board value from the single-tab store.
 *   siteId: Site to inspect.
 *   actorId: Human or local source that triggered reconciliation.
 * Returns:
 *   A journal-ready write set and lifecycle result, or an unchanged result. Malformed state fails closed.
 */
export function invalidateChangedApproval(board, siteId, actorId = 'local-source', forcedFields = null) {
  if (!isRecord(board) || !isRecord(board.sites) || !isRecord(board.program) || !isRecord(board.audit)) {
    return commandError('RECOVERY_REQUIRED', 'Approval state could not be verified.');
  }
  const site = board.sites[siteId];
  const state = site?.dispatchApprovalState;
  if (!isRecord(site) || state === undefined) return {ok: true, data: {changed: false, siteId}};
  if (!validDispatchApprovalState(state)) return commandError('RECOVERY_REQUIRED', 'Approval state could not be verified.');
  const approval = state.approvals.find(item => item.id === state.activeApprovalId);
  if (!approval || ['Rejected', 'Consumed'].includes(approval.state)) return {ok: true, data: {changed: false, siteId}};
  const assignment = findCapturedAssignment(board, siteId, approval);
  if (!assignment) return commandError('RECOVERY_REQUIRED', 'The approved crew plan could not be verified.');
  const comparison = compareCapturedApproval(approval, site, assignment);
  if (!comparison.valid) return commandError('RECOVERY_REQUIRED', 'Approval state could not be verified.');
  const changedFields = [...new Set([...(comparison.changedFields ?? []), ...(Array.isArray(forcedFields) ? forcedFields : [])])];
  if (!changedFields.length) return {ok: true, data: {changed: false, siteId, guardRevision: state.guardRevision}};
  const alreadyNeedsReview = approval.state === 'Needs review';
  const nextGuard = state.guardRevision + (alreadyNeedsReview ? 0 : 1);
  const updatedApproval = {...approval, state: 'Needs review', guardRevision: nextGuard,
    invalidation: {changedFields, invalidatedAt: BOARD_AT, rule: 'BR-10'}};
  const approvals = state.approvals.map(item => item.id === approval.id ? updatedApproval : item);
  const nextState = {...state, guardRevision: nextGuard, evidenceGuardRevision: nextGuard,
    planGuardRevision: nextGuard, reviewStatus: 'Needs review', approvals};
  const nextSite = {...site, dispatchApprovalState: nextState};
  const priorEvents = board.audit.events.filter(item => item.verb === 'Dispatch approval invalidated' && item.approvalId === approval.id);
  const auditEvent = priorEvents.length || alreadyNeedsReview ? null : makeLifecycleEvent(board, actorId, nextSite, updatedApproval,
    'Dispatch approval invalidated', changedFields);
  const noticeId = `dispatch_review_${approval.id}`;
  const existingNotice = board.program.notices.find(item => item.id === noticeId);
  const notice = existingNotice
    ? {...existingNotice, detail: changedFields.join(', '), unread: existingNotice.unread}
    : {id: noticeId, siteId, approvalId: approval.id, text: `${site.name} dispatch approval needs review · Priya Raman`,
      detail: changedFields.join(', '), unread: true, seedSeq: board.program.notices.length + 1};
  const notices = existingNotice
    ? board.program.notices.map(item => item.id === noticeId ? notice : item)
    : [...board.program.notices, notice];
  const audit = auditEvent?.audit ?? board.audit;
  const writes = {sites: {...board.sites, [siteId]: nextSite}, program: {...board.program, notices}};
  if (auditEvent) writes.audit = audit;
  return {ok: true, data: {changed: true, siteId, approvalId: approval.id, guardRevision: nextGuard,
    changedFields, writes}};
}

/** Apply a guard revision only after an assessment succeeds for the captured revision. */
export function stampAssessedRevision(state, capturedRevision, outcome) {
  if (!validDispatchApprovalState(state) || !Number.isSafeInteger(capturedRevision) || capturedRevision < 0
    || !outcome || outcome.state !== 'current' || state.guardRevision !== capturedRevision) return state;
  return {...state, assessedRevision: capturedRevision};
}

/** Return all renewal prerequisites, treating missing or unknown values as failures. */
export function renewalEligibility(board, siteId, actorId, rationale) {
  const failures = [];
  const site = board?.sites?.[siteId];
  const state = site?.dispatchApprovalState;
  const approval = state?.approvals?.find(item => item.id === state.activeApprovalId);
  const cleanRationale = typeof rationale === 'string' ? rationale.trim() : '';
  if (actorId !== PERSON.priya) failures.push('Only Priya Raman may renew a dispatch approval.');
  if (!site || !validDispatchApprovalState(state) || !approval || approval.state !== 'Needs review') failures.push('A current invalidated approval is required.');
  if ([...cleanRationale].length < 12) failures.push('Enter a rationale of at least 12 Unicode code points.');
  if (!site || !state || !approval) return failures;
  for (const rowName of MANDATORY) {
    const row = site.rows?.[rowName];
    if (row?.status !== 'Ready' || row?.quality !== 'Current') failures.push(`${rowName} must be Ready and Current.`);
  }
  if (state.assessedRevision !== state.guardRevision || site.assessment?.guardRevision !== state.guardRevision) failures.push('A successful assessment of the current approval revision is required.');
  if (!Number.isFinite(site.assessment?.confidence) || site.assessment.confidence < 60) failures.push('Confidence must be at least 60%.');
  if (board.faults?.assessmentDown || board.faults?.scenarioAssessmentDown) failures.push('Assessment service is unavailable.');
  if (site.proposal?.state === 'Pending approval') failures.push('Resolve the consequential plan proposal before renewing the dispatch approval.');
  if (site.holdActive) failures.push('An independent site hold remains active.');
  if (site.lifecycle !== 'open' || site.disposition === 'Dispatched' || site.disposition === 'On air') failures.push('The site is not eligible for renewal.');
  return failures;
}

/** Commit an eligible Priya renewal as an immutable linked successor approval. */
export function requestApprovalRenewal(store, input = {}) {
  const board = store?.getSnapshot?.();
  const actorId = board?.session?.userId;
  if (!isRecord(input) || typeof input.siteId !== 'string' || typeof input.commandId !== 'string') return commandError('BAD_INPUT', 'Invalid renewal request.');
  const failures = renewalEligibility(board, input.siteId, actorId, input.rationale);
  if (failures.length) {
    const code = actorId !== PERSON.priya ? 'FORBIDDEN'
      : typeof input.rationale !== 'string' || [...input.rationale.trim()].length < 12 ? 'BAD_INPUT' : 'BLOCKED';
    return commandError(code, failures.join(' '));
  }
  const site = board.sites[input.siteId];
  const state = site.dispatchApprovalState;
  const prior = state.approvals.find(item => item.id === state.activeApprovalId);
  const assignment = board.program.crew.find(item => item.siteId === site.id);
  const snapshot = captureApprovalSnapshot(site, assignment);
  if (!snapshot) return commandError('BLOCKED', 'The current plan could not be captured.');
  const successorId = `dap_${site.id.slice(-4)}_${String(state.approvals.length + 1).padStart(2, '0')}`;
  const successor = {id: successorId, assignmentId: assignment.id, predecessorId: prior.id, state: 'Valid', scope: 'dispatch',
    approverId: actorId, approvedAt: BOARD_AT, rationale: input.rationale.trim(), guardRevision: state.guardRevision,
    approvedSnapshotId: `${successorId}_snapshot`, assessmentSnapshotId: site.assessment.snapshotId,
    assessmentCorrelationId: site.assessment.correlationId, assessmentModel: site.assessment.model,
    invalidation: {changedFields: [], invalidatedAt: null, rule: null}, consumedAt: null,
    snapshot: {...snapshot, id: `${successorId}_snapshot`}};
  const lifecycleState = {...state, assessedRevision: state.guardRevision, activeApprovalId: successorId,
    reviewStatus: 'Valid', approvals: [...state.approvals.map(item => item.id === prior.id ? {...prior, state: 'Needs review'} : item), successor]};
  const event = makeLifecycleEvent(board, actorId, {...site, dispatchApprovalState: lifecycleState}, successor,
    'Dispatch approval renewed', [], input.rationale.trim(), prior.id, successorId);
  const noticeId = `dispatch_review_${prior.id}`;
  const notices = board.program.notices.map(item => item.id === noticeId ? {...item, unread: false} : item);
  return store.commit({commandId: input.commandId, siteId: site.id, expectedSiteRev: site.rev,
    expectedGeneration: board.audit.generation, expectedSessionEpoch: store.getSessionEpoch(),
    expectedSessionToken: board.session.token, authorize: (_live, actor) => actor?.id === PERSON.priya || commandError('FORBIDDEN', 'Only Priya Raman may renew a dispatch approval.')},
  () => ({writes: {sites: {...board.sites, [site.id]: {...site, dispatchApprovalState: lifecycleState}},
    audit: event.audit, program: {...board.program, notices}},
    result: {approvalId: successorId, predecessorId: prior.id, state: 'Valid', guardRevision: state.guardRevision}}));
}

/** Reject an invalidated approval without requiring evidence eligibility or clearing holds. */
export function rejectDispatchApproval(store, input = {}) {
  const board = store?.getSnapshot?.();
  const actorId = board?.session?.userId;
  const site = board?.sites?.[input.siteId];
  const state = site?.dispatchApprovalState;
  const prior = state?.approvals?.find(item => item.id === state.activeApprovalId);
  const rationale = typeof input.rationale === 'string' ? input.rationale.trim() : '';
  if (actorId !== PERSON.priya) return commandError('FORBIDDEN', 'Only Priya Raman may reject a dispatch approval.');
  if (!site || !validDispatchApprovalState(state) || !prior || prior.state !== 'Needs review') return commandError('BLOCKED', 'A current invalidated approval is required.');
  if ([...rationale].length < 12) return commandError('BAD_INPUT', 'Enter a rationale of at least 12 characters.');
  const rejected = {...prior, state: 'Rejected', rationale, approvedAt: prior.approvedAt};
  const lifecycleState = {...state, reviewStatus: 'Rejected', approvals: state.approvals.map(item => item.id === prior.id ? rejected : item)};
  const event = makeLifecycleEvent(board, actorId, {...site, dispatchApprovalState: lifecycleState}, rejected,
    'Dispatch approval rejected', state.approvals.find(item => item.id === prior.id)?.invalidation?.changedFields ?? [], rationale);
  const noticeId = `dispatch_review_${prior.id}`;
  const notices = board.program.notices.map(item => item.id === noticeId ? {...item, unread: false} : item);
  return store.commit({commandId: input.commandId, siteId: site.id, expectedSiteRev: site.rev,
    expectedGeneration: board.audit.generation, expectedSessionEpoch: store.getSessionEpoch(),
    expectedSessionToken: board.session.token, authorize: (_live, actor) => actor?.id === PERSON.priya || commandError('FORBIDDEN', 'Only Priya Raman may reject a dispatch approval.')},
  () => ({writes: {sites: {...board.sites, [site.id]: {...site, dispatchApprovalState: lifecycleState}},
    audit: event.audit, program: {...board.program, notices}},
    result: {approvalId: prior.id, state: 'Rejected'}}));
}

/** Mark an assessment as authorizing one guard revision only when it remained current. */
export function withAssessedRevision(site, capturedRevision, outcome) {
  const state = site?.dispatchApprovalState;
  if (!validDispatchApprovalState(state) || !outcome || !['current', 'unavailable'].includes(outcome.state)
    || state.guardRevision !== capturedRevision) return site;
  return {...site, dispatchApprovalState: {...state, assessedRevision: capturedRevision}};
}

/** Reconcile invalidated-approval links without duplicating lifecycle events or review notices. */
export function reconcileApprovalNotice(board, siteId) {
  return invalidateChangedApproval(board, siteId, 'local-source');
}

export const dispatchApprovalEvidenceOrder = EVIDENCE_ORDER;

/** Project an approval-specific current/approved comparison for a single site. */
export function selectApprovalReview(board, siteId) {
  const site = board?.sites?.[siteId];
  const state = site?.dispatchApprovalState;
  const approval = state?.approvals?.find(item => item.id === state.activeApprovalId);
  if (!site || !validDispatchApprovalState(state) || !approval) return null;
  const assignment = findCapturedAssignment(board, siteId, approval);
  const comparison = compareCapturedApproval(approval, site, assignment);
  return {siteId, approvalId: approval.id, status: approval.state, consumedAt: approval.consumedAt ?? null,
    predecessorId: approval.predecessorId ?? null, approverId: approval.approverId,
    approvedAt: approval.approvedAt, reviewOwnerId: PERSON.priya, approvedPlan: approval.snapshot.plan,
    changedFields: approval.invalidation?.changedFields ?? comparison.changedFields,
    comparison, restored: approval.state === 'Needs review' && comparison.valid && comparison.changedFields.length === 0};
}

/** Project all committed approvals awaiting review without mutating their sites. */
export function selectReviewSummary(board) {
  if (!isRecord(board?.sites)) return null;
  const siteIds = Object.values(board.sites).filter(site => site.lifecycle === 'open'
    && site.dispatchApprovalState?.reviewStatus === 'Needs review').map(site => site.id).sort();
  return siteIds.length ? {count: siteIds.length, summary: `${siteIds.length} dispatch approvals need review`, siteIds} : null;
}

/** Filter the released site register to approvals needing review only. */
export function filterReviewSites(board) {
  const summary = selectReviewSummary(board);
  return summary ? summary.siteIds.map(id => board.sites[id]) : [];
}

