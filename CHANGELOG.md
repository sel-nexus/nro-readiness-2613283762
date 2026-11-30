# Changelog

## Pre-Dispatch Approval Revalidation

This run adds the foundation for binding Civic Center's explicit dispatch approval to a frozen plan, mandatory-evidence, and assessment snapshot. The implemented first slice adds the stable baseline authorization fixture, canonical captured-value comparison and conservative lifecycle-state validation, while preserving the existing browser-local storage and journal boundary. Remaining approved slices cover lifecycle commands and assessment revision checks, approval review UI and portfolio projection, then final dispatch protection and restore behavior. No backend, database, live integration, universal approval gate, or elapsed-time expiry is introduced by this revision.

## Slice 1 — Approval snapshot foundation

- Added `frontend/src/data/dispatchApprovals.js` with Civic Center's stable `dap_1847_01` seed and captured evidence, plan, and score context.
- Added `frontend/src/utils/dispatchApproval.js` for ordered mandatory-evidence/plan capture and comparison, structural validation, and conservative legacy migration checks.
- Updated `frontend/src/data/baseline.js` to attach the optional approval lifecycle record to Civic Center only and validate its structure without changing storage keys or the journal protocol.
- Added `frontend/tests/dispatchApproval.test.js` covering baseline values, copy isolation, comparison order/negative cases, exclusions, malformed input, and migration.
- Verification: focused slice suite passed (8 tests); full regression passed (44 Node tests + 235 Vitest tests); production Vite build passed; `git diff --check` clean. Build emitted the existing >500 kB chunk-size warning.

Remaining behavior is planned for subsequent slices and is not claimed as implemented here.

## Verification so far

- Predecessor baseline: `cd frontend && npm test` passed with 44 Node tests and 227 Vitest tests after installing the existing lockfile dependencies.
- This run's feature implementation and regression results will be appended after its slice verification and final test phase.
