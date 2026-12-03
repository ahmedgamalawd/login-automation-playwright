# Login automation (Playwright)

Login, logout and branch switching for employees and parents, across environments and tenants.
Every run writes a report with each test case's status, HTTP status codes and error message.

## Setup
```bash
npm ci && npx playwright install chromium
cp .env.example .env                        # ENV / TENANT
cp secrets/example.json secrets/testing.json   # URLs + accounts per tenant (git-ignored)
```
Never commit `.env` or `secrets/*.json` (except `example.json`). This repo is public.

## Run
```bash
npx playwright test                              # ENV / TENANT from .env
ENV=testing npx playwright test                  # every testing tenant
ENV=production TENANT=khalifa npx playwright test
npx playwright test --grep @smoke                # or @employee, @parent, @api, @ui, @security
npx playwright test --grep LOGIN-EMP-003         # one test case
```

## Layout
```
config/env/testing.ts, production.ts   tenants of each environment (public: keys + names only)
config/env/index.ts                    ENV / TENANT selection, loads secrets
secrets/<env>.json                     URLs + accounts per tenant (local, git-ignored; CI: SECRETS_<ENV> secret)
tests/fixtures.ts                      tenant fixture, accounts per user type, shared UI login steps
tests/auth/login.spec.ts               LOGIN-*
tests/auth/logout.spec.ts              LOGOUT-*
tests/auth/branch-switch.spec.ts       BRANCH-*
src/iam.ts                             IAM API calls (attempt, login, switch-branch, token check)
src/assertions.ts                      checks on /auth/attempt and /auth/login payloads
src/modules.ts                         modules -> side menu (employee) / service cards (parent) map
src/reporting/summary-reporter.ts      reports/summary.{md,html,json}
scripts/notify-slack.mjs               Slack alert on failure
```
Each tenant is one Playwright project, named `<env>:<tenant>`.

## Test case IDs
`<AREA>-<USERTYPE>-<NNN>`, e.g. `LOGIN-EMP-001`, `LOGOUT-PAR-001`, `BRANCH-EMP-001`. The ID starts the test title.
IDs are fixed: never renumber, never reuse. A deleted test retires its ID. Each spec file lists its next free ID.

| ID | Test case |
|---|---|
| LOGIN-EMP-001 | /auth/attempt returns exactly the employee's roles and branches |
| LOGIN-EMP-002 | employee logs in with each assigned role and branch (API) |
| LOGIN-EMP-003 | same in the UI: lands on the dashboard, header shows role/branch/year, side menu = modules |
| LOGIN-EMP-004 | role/branch picker shows exactly the roles and branches from the API |
| LOGIN-EMP-005 | server refuses a branch outside the role scope (🐞 known bug) |
| LOGIN-EMP-006 | server ignores a tampered role_name |
| LOGIN-EMP-007 | wrong password rejected, no roles returned (API) |
| LOGIN-EMP-008 | wrong password stays on the login page (UI) |
| LOGIN-PAR-001 | /auth/attempt returns the parent role |
| LOGIN-PAR-002 | parent logs in (API) |
| LOGIN-PAR-003 | parent logs in in the UI, service cards = modules |
| LOGIN-STU-001 | student not enrolled in the current year is refused (on hold) |
| LOGOUT-EMP-001 / PAR-001 | logout: back to login page, session cleared, protected pages locked |
| LOGOUT-EMP-002 / PAR-002 | old token rejected by the API after logout (🐞 known bug) |
| BRANCH-EMP-001 | switch branch from the header: new token, header and modules follow |
| BRANCH-EMP-002 | switch-branch to a branch outside the role scope is refused |

Tags: user type (`@employee`, `@parent`, `@student`), layer (`@api`, `@ui`), `@smoke`, `@security`.
Tests that change data must be tagged `@write`. Production runs exclude them.

## Accounts
In `secrets/<env>.json`, under the tenant key: `userType` is `employee`, `parent` or `student`. Employees are tested the
same way whatever their role. An employee with several roles must log in with every role: each role × branch is one step.
- `expected.roles`: `role_name -> [branch_name_en]` (exact set)
- `expected.mustHaveModules`: `role_name -> [module]` (subset)
- `expected.landingPath`: landing page if not the tenant default (parents: `/ar/registration`)
- `blocked: "<reason>"`: account on hold. Its test cases are reported as BLOCKED. Remove the field to run it again.

## Report statuses
`reports/summary.md`, `summary.html`, `summary.json`, one row per test case × tenant: status, failing step, every HTTP call with
its status code (plus the server error on 4xx/5xx), error message. URLs, identifiers, passwords and tokens are scrubbed.

| Status | Meaning |
|---|---|
| ✅ PASSED | passed |
| ❌ FAILED | failed, or a known bug that now passes (bug fixed: remove `test.fail()`) |
| 🐞 KNOWN BUG | `test.fail()` test that failed as expected. The run stays green. Ticket in the `known-bug` annotation |
| ⛔ BLOCKED | could not run: tenant has no secrets, no account of that user type, or the account is on hold |
| ⏭️ SKIPPED | does not apply (e.g. no employee role with 2+ branches) |

## Known bugs
- **LOGIN-EMP-005** (production only): `/auth/login` issues a token for a branch outside the role scope (even a non-existent
  branch uuid). Testing refuses it with 422 `branch_deleted` (2026-12-04), so the test is a normal pass there.
- **LOGOUT-EMP-002 / PAR-002** (production + testing): logout is client-side only (no request is sent). The server still
  accepts the old token.

## Differences between sites (handled by the suite)
- Login form: production has one "بيانات المستخدم" field; testing has a login-type choice (رقم الهوية / رقم جواز السفر).
  Use `loginType` on an account to click another option (e.g. mobile).
- `/auth/attempt` on testing does not return `user_uuid`; the JWT `sub` is used instead.
- Roles without branches show no branch count on the picker and no branch/year dropdowns in the header.
- Some roles get a second, HR-portal continue button on the picker; the suite uses the dashboard one.

## Modules check
After the role/branch choice, `/auth/login` returns `modules[]` (`switch-branch` returns them too after a branch switch).
The landing page must show exactly those: employee side-menu links (`MODULE_ROUTES`), parent service cards (`PARENT_MODULE_CARDS`)
in `src/modules.ts`. A missing module or an extra item fails. Items not in the maps are ⚠ warnings until confirmed.

## CI (GitHub Actions)
`.github/workflows/playwright.yml`
- Scheduled: 09:00 Cairo, Sunday–Thursday, **testing** env, all tenants. The cron is `0 7 * * 0-4` (UTC+2).
  Change it to `0 6 * * 0-4` during Egypt summer time (UTC+3).
- Manual: Actions → Login automation → Run workflow (env, tenant, grep). Production runs only this way.
- Repository secrets:
  - `SECRETS_TESTING`, `SECRETS_PRODUCTION`: the whole `secrets/<env>.json` content
  - `SLACK_WEBHOOK_URL`: incoming webhook of the alert channel
- On failure (a FAILED test, or any HTTP 5xx) a short Slack message is sent: env, tenant, test ID, user type, failing step,
  HTTP status, link to the run.
- Artifact: `reports/` (scrubbed summary). Playwright's own HTML report is local only because it can contain typed passwords.
