import { test, expect, usersOf, who, caseName, loginCases, rolesOf, eachCase, sel, submitCredentials, uiLoginOk, storedToken, uiLogin, landingOf, urlRe } from '../fixtures';
import { attempt, login, choiceFor, jwtClaims, firstError, type LoginResponse } from '../../src/iam';
import { verifyAttempt, verifyLogin } from '../../src/assertions';
import { verifyMenuMatchesModules } from '../../src/modules';

/**
 * LOGIN area. IDs are fixed: never renumber or reuse; a deleted test retires its ID.
 * Next free: LOGIN-EMP-009, LOGIN-PAR-004, LOGIN-STU-002
 */

/* ---------------- Employee ---------------- */

test('LOGIN-EMP-001 /auth/attempt returns exactly the employee\'s roles and branches', { tag: ['@employee', '@api', '@smoke'] }, async ({ tenant, request }) => {
  await eachCase(usersOf(tenant, 'employee'), who, async a => {
    verifyAttempt(tenant, a, await rolesOf(request, tenant, a));
  });
});

test('LOGIN-EMP-002 employee logs in with each assigned role and branch (API)', { tag: ['@employee', '@api', '@smoke'] }, async ({ tenant, request }) => {
  for (const a of usersOf(tenant, 'employee')) {
    const roles = await rolesOf(request, tenant, a);
    await eachCase(loginCases(roles), c => `${who(a)} ${caseName(c.role, c.scope)}`, async ({ role, scope }) => {
      const r = await login(request, tenant, a.identifier, a.password, choiceFor(role, scope));
      expect(r.status(), `/auth/login ${r.ok() ? '' : JSON.stringify(firstError(await r.json()))}`).toBe(200);
      verifyLogin(tenant, a, role, scope, (await r.json()) as LoginResponse);
    });
  }
});

test('LOGIN-EMP-003 employee logs in with each assigned role and branch in the UI and sees that role\'s modules', { tag: ['@employee', '@ui', '@smoke'] }, async ({ tenant, request, browser }) => {
  test.setTimeout(10 * 60_000);
  for (const a of usersOf(tenant, 'employee')) {
    const roles = await rolesOf(request, tenant, a);
    await eachCase(loginCases(roles), c => `${who(a)} ${caseName(c.role, c.scope)}`, async ({ role, scope }) => {
      const ctx = await browser.newContext({ locale: tenant.locale }); // fresh session per case
      try {
        const page = await ctx.newPage();
        const body = await uiLoginOk(page, tenant, a, role, scope);
        const { token, yearName, modules } = verifyLogin(tenant, a, role, scope, body);
        // Header shows the chosen role; branch-scoped roles also get branch + academic year dropdowns.
        // Roles without branches (e.g. school_general_manager) show the role only (observed 2026-12-04).
        await expect(page.getByText(role.attributes.display_name_ar).first()).toBeVisible();
        if (scope) {
          await expect(page.getByText(scope.branch_name_ar).first()).toBeVisible();
          if (yearName) await expect(page.getByText(yearName).first()).toBeVisible();
        }
        await verifyMenuMatchesModules(page, tenant.locale, modules, caseName(role, scope));
        expect(await storedToken(page), 'app stores the new token').toBe(token);
      } finally {
        await ctx.close();
      }
    });
  }
});

test('LOGIN-EMP-004 role/branch picker shows exactly the roles and branches from the API', { tag: ['@employee', '@ui'] }, async ({ tenant, request, browser }) => {
  await eachCase(usersOf(tenant, 'employee'), who, async a => {
    const roles = await rolesOf(request, tenant, a);
    const ctx = await browser.newContext({ locale: tenant.locale });
    try {
      const page = await ctx.newPage();
      expect((await submitCredentials(page, tenant, a.identifier, a.password, a.loginType)).status()).toBe(200);
      await expect(sel.roleCards(page)).toHaveCount(roles.length);
      for (const r of roles) {
        const card = sel.roleCards(page).filter({ hasText: r.attributes.display_name_ar });
        await expect(card, `role card ${r.attributes.role_name}`).toHaveCount(1);
        // "عدد الفروع : N" is shown only for roles that have branches (testing, 2026-12-04)
        if (r.attributes.scopes.length) await expect(card).toContainText(String(r.attributes.scopes.length));
      }
      if (roles.length === 1 && roles[0].attributes.scopes.length === 1) {
        await expect(sel.continueBtn(page), 'single option is pre-selected').toBeEnabled();
      } else {
        await expect(sel.continueBtn(page), 'continue is disabled until a branch is chosen').toBeDisabled();
      }
    } finally {
      await ctx.close();
    }
  });
});

test('LOGIN-EMP-005 server refuses a branch outside the role scope', { tag: ['@employee', '@api', '@security'] }, async ({ tenant, request }) => {
  // Known bug on production only (testing refuses with 422 branch_deleted, 2026-12-04).
  // If production shows "known bug looks FIXED", remove this block.
  if (tenant.env === 'production') {
    test.info().annotations.push({ type: 'known-bug', description: 'TICKET-TBD: out-of-scope branch — /auth/login issues a token for a branch the role is not scoped to (production)' });
    test.fail();
  }
  const foreign = ['00000000-0000-4000-8000-000000000000', ...(tenant.outOfScopeBranchUuid ? [tenant.outOfScopeBranchUuid] : [])];
  const cases: { a: (typeof tenant.accounts)[number]; branch: string; role: Awaited<ReturnType<typeof rolesOf>>[number] }[] = [];
  for (const a of usersOf(tenant, 'employee')) {
    const role = (await rolesOf(request, tenant, a)).find(r => r.attributes.scopes.length > 0);
    if (!role) continue;
    const own = new Set(role.attributes.scopes.map(s => s.branch_uuid));
    for (const branch of foreign.filter(b => !own.has(b))) cases.push({ a, branch, role });
  }
  test.skip(!cases.length, 'no employee with a branch-scoped role');
  await eachCase(cases, c => `${who(c.a)} ${c.role.attributes.role_name}@${c.branch}`, async ({ a, role, branch }) => {
    const r = await login(request, tenant, a.identifier, a.password, { ...choiceFor(role), branch, branch_name: 'x' },
      `${role.attributes.role_name}@out-of-scope ${branch}`);
    if (r.ok()) {
      const claims = jwtClaims(((await r.json()) as LoginResponse).data.attributes.token);
      expect(claims.branch, 'SECURITY: token issued for a branch the user is not scoped to').not.toBe(branch);
    } else {
      expect(r.status()).toBeGreaterThanOrEqual(400);
    }
  });
});

test('LOGIN-EMP-006 server ignores a tampered role_name', { tag: ['@employee', '@api', '@security'] }, async ({ tenant, request }) => {
  await eachCase(usersOf(tenant, 'employee'), who, async a => {
    const role = (await rolesOf(request, tenant, a))[0];
    const fake = role.attributes.role_name === 'super_admin' ? 'leader' : 'super_admin';
    const r = await login(request, tenant, a.identifier, a.password, { ...choiceFor(role, role.attributes.scopes[0]), role_name: fake });
    if (r.ok()) {
      expect(((await r.json()) as LoginResponse).data.attributes.role_name, 'SECURITY: server trusted client-sent role_name').toBe(role.attributes.role_name);
    } else {
      expect(r.status()).toBeGreaterThanOrEqual(400);
    }
  });
});

test('LOGIN-EMP-007 wrong password is rejected and returns no roles (API)', { tag: ['@employee', '@api'] }, async ({ tenant, request }) => {
  const a = usersOf(tenant, 'employee')[0];
  const res = await attempt(request, tenant, a.identifier, a.password + '_wrong', 'attempt wrong password');
  expect(res.status(), 'wrong password status').toBeGreaterThanOrEqual(400);
  expect(res.status()).toBeLessThan(500);
  const text = await res.text();
  expect(text, 'no role data leaked on failed login').not.toContain('"type":"role"');
  expect(text).not.toContain('token');
});

test('LOGIN-EMP-008 wrong password stays on the login page (UI)', { tag: ['@employee', '@ui'] }, async ({ tenant, page }) => {
  const a = usersOf(tenant, 'employee')[0];
  const res = await submitCredentials(page, tenant, a.identifier, a.password + '_wrong', a.loginType);
  expect(res.status()).toBeGreaterThanOrEqual(400);
  await expect(page).toHaveURL(/\/user\/login/);
  await expect(sel.roleCards(page)).toHaveCount(0);
});

/* ---------------- Parent ---------------- */

test('LOGIN-PAR-001 /auth/attempt returns the parent role', { tag: ['@parent', '@api', '@smoke'] }, async ({ tenant, request }) => {
  await eachCase(usersOf(tenant, 'parent'), who, async a => {
    verifyAttempt(tenant, a, await rolesOf(request, tenant, a));
  });
});

test('LOGIN-PAR-002 parent logs in (API)', { tag: ['@parent', '@api', '@smoke'] }, async ({ tenant, request }) => {
  for (const a of usersOf(tenant, 'parent')) {
    const roles = await rolesOf(request, tenant, a);
    await eachCase(loginCases(roles), c => `${who(a)} ${caseName(c.role, c.scope)}`, async ({ role, scope }) => {
      const r = await login(request, tenant, a.identifier, a.password, choiceFor(role, scope));
      expect(r.status(), `/auth/login ${r.ok() ? '' : JSON.stringify(firstError(await r.json()))}`).toBe(200);
      verifyLogin(tenant, a, role, scope, (await r.json()) as LoginResponse);
    });
  }
});

test('LOGIN-PAR-003 parent logs in in the UI and sees the service cards for their modules', { tag: ['@parent', '@ui', '@smoke'] }, async ({ tenant, request, browser }) => {
  test.setTimeout(5 * 60_000);
  for (const a of usersOf(tenant, 'parent')) {
    const roles = await rolesOf(request, tenant, a);
    await eachCase(loginCases(roles), c => `${who(a)} ${caseName(c.role, c.scope)}`, async ({ role, scope }) => {
      const ctx = await browser.newContext({ locale: tenant.locale });
      try {
        const page = await ctx.newPage();
        const body = await uiLoginOk(page, tenant, a, role, scope);
        const { token, modules } = verifyLogin(tenant, a, role, scope, body);
        await verifyMenuMatchesModules(page, tenant.locale, modules, caseName(role, scope));
        expect(await storedToken(page), 'app stores the new token').toBe(token);
      } finally {
        await ctx.close();
      }
    });
  }
});

/* ---------------- Student (on hold) ---------------- */

test('LOGIN-STU-001 student not enrolled in the current year is refused with a message', { tag: ['@student', '@ui'] }, async ({ tenant, request, page }) => {
  const a = usersOf(tenant, 'student')[0];
  const role = (await rolesOf(request, tenant, a))[0];
  const res = await uiLogin(page, tenant, a, role, role.attributes.scopes[0]);
  expect(res.status(), 'login refused').toBe(422);
  const err = firstError(await res.json());
  if (a.expected?.loginError) expect(err?.title).toBe(a.expected.loginError);
  await expect(page, 'user is not let in').not.toHaveURL(urlRe(landingOf(tenant, a)));
  await expect(page.getByText(err!.detail!).first(), 'UI shows the refusal').toBeVisible({ timeout: 5_000 });
});
