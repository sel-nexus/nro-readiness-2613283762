/** Present approval-specific evidence and plan review separately from consequential plan decisions. */
import {useState} from 'react';
import PropTypes from 'prop-types';
import {PERSON} from '../data/people.js';
import {formatDate, personName} from '../utils/portfolio.js';
import {compareCapturedApproval, rejectDispatchApproval, requestApprovalRenewal, renewalEligibility} from '../utils/dispatchApproval.js';

/** Convert a captured field path into a reviewer-friendly label. */
function fieldLabel(path) {
  return path.replace('plan.', 'Plan · ').replace('.', ' · ');
}

/** Format a captured value without losing a visible difference. */
function valueLabel(value) {
  if (value == null || value === '') return 'Unavailable';
  if (value === true || value === false || typeof value === 'number') return String(value);
  return String(value);
}

/** Show the approval snapshot comparison and submit only explicit eligible decisions. */
export function DispatchApprovalCard({board, site, actor, store, notify}) {
  const lifecycle = site.dispatchApprovalState;
  const activeApproval = lifecycle?.approvals?.find(item => item.id === lifecycle.activeApprovalId);
  const assignment = board.program.crew.find(item => item.id === activeApproval?.assignmentId && item.siteId === site.id);
  const [rationale, setRationale] = useState('');
  const [error, setError] = useState(null);
  const [status, setStatus] = useState(null);
  if (!activeApproval) return null;
  const comparison = compareCapturedApproval(activeApproval, site, assignment);
  const changes = activeApproval.state === 'Valid' ? [] : comparison.changes ?? [];
  const eligibility = renewalEligibility(board, site.id, actor.id, rationale);
  const isApprover = actor.id === PERSON.priya;
  const canRenew = isApprover && activeApproval.state === 'Needs review' && eligibility.length === 0;
  const canReject = isApprover && activeApproval.state === 'Needs review' && [...rationale.trim()].length >= 12;

  /** Submit a guarded lifecycle decision and announce only committed outcomes. */
  function decide(action) {
    const request = {siteId: site.id, commandId: `dispatch-${action}-${Date.now()}-${Math.random().toString(16).slice(2)}`, rationale};
    const result = action === 'renew' ? requestApprovalRenewal(store, request) : rejectDispatchApproval(store, request);
    setError(result.ok ? null : result.error);
    if (result.ok) {
      const message = action === 'renew' ? 'Dispatch approval renewed' : 'Dispatch approval rejected';
      setStatus(message);
      notify('success', message);
    }
  }

  return (
    <section className="card space-y-4 p-4" role="region" aria-label="Dispatch approval">
      <div>
        <p className="meta font-semibold">Dispatch approval</p>
        <h2 id="dispatch-approval-title" className="mt-1 text-base font-semibold">{activeApproval.state}</h2>
      </div>
      <dl className="grid gap-2 sm:grid-cols-2">
        <div>
          <dt className="meta">Original approver</dt>
          <dd>{personName(board, activeApproval.approverId)} · {formatDate(activeApproval.approvedAt, true)}</dd>
        </div>
        <div>
          <dt className="meta">Review owner</dt>
          <dd>Priya Raman, Program Manager</dd>
        </div>
      </dl>
      <p>Approved plan: {formatDate(activeApproval.snapshot.plan.plannedDay)} · {board.program.suppliers[activeApproval.snapshot.plan.supplierId]?.name ?? 'Unavailable'} · {personName(board, activeApproval.snapshot.plan.crewLeadId)} · crew of {activeApproval.snapshot.plan.crewSize} · {formatDate(activeApproval.snapshot.plan.shiftAt, true)}</p>
      {activeApproval.state !== 'Valid' && (
        <div className="space-y-3" aria-label="Approved and current values">
          {activeApproval.invalidation?.changedFields?.length > 0 && comparison.valid && changes.length === 0 ? (
            <p role="status" className="border-l-2 border-amber pl-3 text-amber">Values restored. A new approval is still required.</p>
          ) : comparison.valid && changes.length > 0 ? (
            <div className="scroll-table overflow-x-auto">
              <table className="w-full text-left">
                <caption className="px-1 py-2 text-left font-semibold">Captured approval comparison</caption>
                <thead>
                  <tr><th scope="col" className="px-2 py-1">Field</th><th scope="col" className="px-2 py-1">Approved value</th><th scope="col" className="px-2 py-1">Current value</th></tr>
                </thead>
                <tbody>
                  {changes.map(change => (
                    <tr key={change.path} className="border-t border-line">
                      <th scope="row" className="px-2 py-1 font-medium">{fieldLabel(change.path)}</th>
                      <td className="px-2 py-1">{valueLabel(change.approved)}</td>
                      <td className="px-2 py-1">{valueLabel(change.current)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : comparison.valid ? (
            <p role="status" className="border-l-2 border-amber pl-3 text-amber">Values restored. A new approval is still required.</p>
          ) : (
            <p role="alert" className="border-l-2 border-red pl-3 text-red">Approval comparison is unavailable. Dispatch remains blocked.</p>
          )}
          <p className="meta">Previous decision remains in Audit. Readiness and dispatch authorization are separate.</p>
          <div className="grid max-w-xl gap-2">
            <label htmlFor={`dispatch-rationale-${site.id}`} className="font-medium">Decision rationale</label>
            <textarea id={`dispatch-rationale-${site.id}`} className="field" rows={3} value={rationale}
              aria-required="true" aria-invalid={error?.code === 'BAD_INPUT'}
              aria-describedby={error ? `dispatch-error-${site.id}` : `dispatch-rationale-hint-${site.id}`}
              onChange={event => setRationale(event.target.value)} />
            <p id={`dispatch-rationale-hint-${site.id}`} className="meta">At least 12 characters after trimming.</p>
          </div>
          {!isApprover && <p id={`dispatch-role-${site.id}`} className="meta">Only the program manager can renew or reject this dispatch approval. You are signed in as {actor.title}.</p>}
          {isApprover && eligibility.length > 0 && activeApproval.state === 'Needs review' && (
            <ul className="meta list-disc pl-5" aria-label="Renewal requirements">
              {eligibility.map(reason => <li key={reason}>{reason}</li>)}
            </ul>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn btn-primary disabled:opacity-50" disabled={!canRenew}
              aria-describedby={isApprover && eligibility.length === 0 ? undefined : `dispatch-role-${site.id}`}
              onClick={() => decide('renew')}>Approve dispatch again</button>
            <button type="button" className="btn disabled:opacity-50" disabled={!canReject}
              aria-describedby={isApprover ? undefined : `dispatch-role-${site.id}`}
              onClick={() => decide('reject')}>Reject dispatch approval</button>
          </div>
          {error && <p role="alert" id={`dispatch-error-${site.id}`} className="text-red">{error.message}</p>}
          {status && <p role="status" aria-live="polite">{status}</p>}
        </div>
      )}
    </section>
  );
}

DispatchApprovalCard.propTypes = {
  board: PropTypes.object.isRequired,
  site: PropTypes.object.isRequired,
  actor: PropTypes.object.isRequired,
  store: PropTypes.object.isRequired,
  notify: PropTypes.func.isRequired,
};
