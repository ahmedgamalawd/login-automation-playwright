import { test, expect, usersOf, who, rolesOf, eachCase, sel, uiLoginOk, storedToken, recordResponse } from '../fixtures';
import { choiceFor, jwtClaims, login, switchBranch, type AttemptRole, type LoginResponse, type Scope } from '../../src/iam';
import { verifyMenuMatchesModules } from '../../src/modules';
import type { Account } from '../../config/env';

/**
 * BRANCH area (switch branch after login). IDs are fixed: never renumber or reuse.
 * Next free: BRANCH-EMP-003
 *
 * Observed 2026-12-03: the header branch dropdown calls GET /iam/api/v1/auth/switch-branch/web/{branch}
 * with the bearer token and gets a new auth payload (new token, modules) for that branch.
 */

type SwitchCase = { a: Account; role: AttemptRole; from: Scope; to: Scope };

/** Every (role, from-branch -> to-branch) pair for roles with 2+ branches; from = the role's first branch. */
async function switchCases(request: Parameters<typeof rolesOf>[0], tenant: Parameters<typeof rolesOf>[1], accounts: Account[]) {
  const cases: SwitchCase[] = [];
  for (const a of accounts) {
    for (const role of await rolesOf(request, tenant, a)) {
      const [from, ...others] = role.attributes.scopes;
      for (const to of others) cases.push({ a, role, from, to });
    }
  }
  return cases;
}

test('BRANCH-EMP-001 employee switches branch from the header: new token, header and modules follow', { tag: ['@employee', '@ui', '@smoke'] }, async ({ tenant, request, browser }) => {
  test.setTimeout(10 * 60_000);
  const cases = await switchCases(request, tenant, usersOf(tenant, 'employee'));
  test.skip(!cases.length, 'no employee role with 2 or more branches');

  await eachCase(cases, c => `${who(c.a)} ${c.role.attributes.role_name}: ${c.from.branch_name_en} -> ${c.to.branch_name_en}`, async ({ a, role, from, to }) => {
    const ctx = await browser.newContext({ locale: tenant.locale });
    try {
      const page = await ctx.newPage();
      const first = await uiLoginOk(page, tenant, a, role, from);

      const branchSelect = sel.headerSelects(page).filter({ hasText: from.branch_name_ar });
      await branchSelect.locator('.vs__dropdown-toggle').click();
      const [res] = await Promise.all([
        page.waitForResponse(r => r.url().includes(`/auth/switch-branch/web/${to.branch_uuid}`)),
        sel.dropdownOption(page).filter({ hasText: to.branch_name_ar }).click(),
      ]);
      await recordResponse(res, `UI switch ${role.attributes.role_name} -> ${to.branch_name_en}`);
      expect(res.status(), 'switch-branch status').toBe(200);

      const body = (await res.json()) as LoginResponse;
      const attrs = body.data.attributes;
      const claims = jwtClaims(attrs.token);
      expect.soft(claims.branch, 'new token is for the new branch').toBe(to.branch_uuid);
      expect.soft(claims.role_uuid, 'role unchanged').toBe(role.id);
      expect.soft(claims.sub, 'same user').toBe(role.attributes.user_uuid);
      expect.soft(claims.tenant_id, 'same tenant').toBe(tenant.tenantId);
      expect.soft(attrs.token, 'a new token, not the old one').not.toBe(first.data.attributes.token);
      expect(Array.isArray(attrs.modules) && attrs.modules.length > 0, 'modules not empty').toBe(true);

      await expect(sel.headerSelected(page).filter({ hasText: to.branch_name_ar }), 'header shows the new branch').toHaveCount(1);
      await expect.poll(() => storedToken(page), { message: 'app stores the new token' }).toBe(attrs.token);
      await verifyMenuMatchesModules(page, tenant.locale, attrs.modules, `${role.attributes.role_name}@${to.branch_name_en}`);
    } finally {
      await ctx.close();
    }
  });
});

test('BRANCH-EMP-002 switch-branch to a branch outside the role scope is refused', { tag: ['@employee', '@api', '@security'] }, async ({ tenant, request }) => {
  const foreign = ['00000000-0000-4000-8000-000000000000', ...(tenant.outOfScopeBranchUuid ? [tenant.outOfScopeBranchUuid] : [])];
  const cases: { a: Account; role: AttemptRole; branch: string }[] = [];
  for (const a of usersOf(tenant, 'employee')) {
    const role = (await rolesOf(request, tenant, a)).find(r => r.attributes.scopes.length > 0);
    if (!role) continue;
    const own = new Set(role.attributes.scopes.map(s => s.branch_uuid));
    for (const branch of foreign.filter(b => !own.has(b))) cases.push({ a, role, branch });
  }
  test.skip(!cases.length, 'no employee with a branch-scoped role');

  await eachCase(cases, c => `${who(c.a)} ${c.role.attributes.role_name} -> ${c.branch}`, async ({ a, role, branch }) => {
    const r = await login(request, tenant, a.identifier, a.password, choiceFor(role, role.attributes.scopes[0]));
    expect(r.status(), 'login before switching').toBe(200);
    const token = ((await r.json()) as LoginResponse).data.attributes.token;
    const sw = await switchBranch(request, tenant, token, branch, `switch to out-of-scope ${branch}`);
    expect(sw.status(), 'SECURITY: switch to a branch outside the role scope must be refused (403)').toBe(403);
  });
});
