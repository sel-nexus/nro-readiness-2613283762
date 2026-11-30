# Changelog

## Pre-Dispatch Approval Revalidation — implementation and verification

This brownfield revision ties Civic Center's explicit dispatch authority to immutable approved mandatory-evidence and crew-plan snapshots. A material captured-value change permanently moves the approval to Needs review; restoring values does not revive the original authority. Priya can renew only after the current evidence and assessment gates pass, or reject with a rationale. Andre's dispatch confirmation performs a final recheck and atomically consumes the current approval. The scope remains Civic Center's explicit approval only: no universal approval gate, expiry, backend, database, or live adapter was added.

### Changed behavior and files

- `frontend/src/data/dispatchApprovals.js`, `frontend/src/data/baseline.js`, `frontend/src/utils/dispatchApproval.js`: seeded immutable approval/snapshot, captured-field comparator, lifecycle validation and transitions, conservative legacy handling, role/rationale and renewal prerequisites (including Unicode code-point length and unresolved consequential proposals), notice/audit linkage, and final dispatch authorization consumption.
- `frontend/src/services/assessment.js`, `frontend/src/services/evidence.js`, `frontend/src/utils/storage.js`: assessment guard revision handling, evidence-triggered invalidation, journaled lifecycle writes and safe baseline restoration.
- `frontend/src/components/DispatchApprovalCard.jsx`, `frontend/src/components/AuditPanel.jsx`, `frontend/src/components/FieldStrip.jsx`, `frontend/src/pages/SiteWorkspace.jsx`, `frontend/src/pages/Portfolio.jsx`, `frontend/src/components/ReadinessTable.jsx`: approval review comparison and actions, conditional portfolio projections, consumption and audit details, accessible blocked/consumed status.
- `frontend/tests/dispatchApproval.test.js`, `frontend/tests/assessment-approval.test.js`, `frontend/tests/dispatch-approval-ui.test.jsx`, `frontend/tests/decisions.test.js`, `frontend/tests/decisions-ui.test.jsx`, `frontend/e2e/decisions.spec.js`, `frontend/visual-preflight.js`: lifecycle and guard tests, approval/rejection/dispatch journeys, and visual capture support.

### Verification

- Baseline: `cd frontend && npm test` passed 44 Node storage tests and 227 Vitest tests.
- Final `cd frontend && npm test`: 44 Node storage tests and 296 Vitest tests passed (12 test files).
- Final Playwright: `TMPDIR=/tmp PLAYWRIGHT_BROWSERS_PATH="$NEXUS_PLAYWRIGHT_BROWSERS_PATH" node node_modules/@playwright/test/cli.js test` passed 36 tests across 5 E2E files, including Civic Center invalidation/restoration/renewal/dispatch and terminal rejection.
- Production build: `cd frontend && node node_modules/vite/bin/vite.js build` succeeded. Vite reports a 680.09 kB main JS chunk, above its 500 kB advisory threshold.
- Visual preflight: desktop/mobile login, portfolio, prediction, and Civic Center approval-review states captured; accessibility trees, HTML, computed styles and screenshots reviewed. All four captures report actual width matching viewport width (1366 desktop; 390 mobile). Existing design language was preserved.
- Test critic: round 5 PASS, score 1.00, zero high-severity failures.

No database/API/integration tests apply: this remains a browser-local static React app. No migration or runtime database changes were introduced.
