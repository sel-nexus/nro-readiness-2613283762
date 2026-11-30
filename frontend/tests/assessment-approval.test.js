/** Verify that assessment completion qualifies only the authorization revision captured at start. */
import {describe, expect, it, vi} from 'vitest';
import {makeBaseline} from '../src/data/baseline.js';
import {PERSON} from '../src/data/people.js';
import {runAssessment} from '../src/services/assessment.js';
import {continueAs} from '../src/utils/access.js';
import {createStore} from '../src/utils/storage.js';

const CIVIC = 'NRO-W-1847';

/** Start a real local store and sign in as the selected workshop user. */
function open(userId = PERSON.elena) {
  const data = new Map();
  const store = createStore({getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value), removeItem: key => data.delete(key)});
  expect(store.bootstrap().ok).toBe(true);
  expect(continueAs(store, userId).ok).toBe(true);
  return store;
}

/** Start one assessment and settle its deterministic delay. */
async function settleAssessment(store, commandId) {
  const request = runAssessment(store, {commandId, siteId: CIVIC, expectedSiteRev: store.getSnapshot().sites[CIVIC].rev});
  await vi.advanceTimersByTimeAsync(700);
  return request;
}

describe('approval assessment revision fence', () => {
  it('stamps only a successful assessment against the current guard revision', async () => {
    vi.useFakeTimers();
    try {
      const store = open();
      const result = await settleAssessment(store, 'approval-assessment-current');
      expect(result.ok).toBe(true);
      expect(store.getSnapshot().sites[CIVIC].dispatchApprovalState).toMatchObject({guardRevision: 0, assessedRevision: 0});
      expect(store.getSnapshot().sites[CIVIC].assessment.guardRevision).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not advance assessed revision on unsupported evidence', async () => {
    vi.useFakeTimers();
    try {
      const store = open();
      const board = store.getSnapshot();
      const site = board.sites[CIVIC];
      expect(store.commit({commandId: 'approval-unsupported-input'}, () => {
        const next = {...site, rev: site.rev + 1, rows: {...site.rows, Power: {...site.rows.Power, sourceAt: '2026-05-12T09:39:00'}}};
        return {writes: {sites: {...board.sites, [CIVIC]: next}}};
      }).ok).toBe(true);
      const result = await settleAssessment(store, 'approval-assessment-unsupported');
      expect(result).toMatchObject({ok: true, data: {state: 'unsupported'}});
      expect(store.getSnapshot().sites[CIVIC].dispatchApprovalState.assessedRevision).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves prior assessed revision and score when assessment service is unavailable', async () => {
    vi.useFakeTimers();
    try {
      const store = open();
      const board = store.getSnapshot();
      expect(store.commit({commandId: 'approval-service-down'}, () => ({writes: {faults: {...board.faults, assessmentDown: true}}})).ok).toBe(true);
      const previousAssessment = store.getSnapshot().sites[CIVIC].assessment;
      const result = await settleAssessment(store, 'approval-assessment-outage');
      expect(result).toMatchObject({ok: true, data: {state: 'retained_outage'}});
      expect(store.getSnapshot().sites[CIVIC].dispatchApprovalState.assessedRevision).toBe(0);
      expect(store.getSnapshot().sites[CIVIC].assessment).toEqual(previousAssessment);
    } finally {
      vi.useRealTimers();
    }
  });
});
