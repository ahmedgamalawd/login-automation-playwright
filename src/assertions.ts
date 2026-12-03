import { expect, test } from '@playwright/test';
import type { Account, Tenant } from '../config/env';
import { jwtClaims, type AttemptRole, type LoginResponse, type Scope } from './iam';

/** Checks on the /auth/attempt payload (role list + branch scopes). */
export function verifyAttempt(t: Tenant, account: Account, roles: AttemptRole[]) {
  expect(roles.length, 'attempt must return at least one role (else UI shows login_no_roles_assigned)').toBeGreaterThan(0);

  const userUuids = new Set(roles.map(r => r.attributes.user_uuid).filter(Boolean));
  expect(userUuids.size, 'all roles must belong to the same user').toBeLessThanOrEqual(1);

  for (const r of roles) {
    const a = r.attributes;
    expect.soft(a.tenant_id, `${a.role_name}: tenant_id`).toBe(t.tenantId);
    expect.soft(a.role_name, 'role_name').toBeTruthy();
    expect.soft(a.entry_point, `${a.role_name}: entry_point`).toBeTruthy();
    expect.soft(a.display_name_ar, `${a.role_name}: display_name_ar`).toBeTruthy();
    const branchIds = a.scopes.map(s => s.branch_uuid);
    expect.soft(new Set(branchIds).size, `${a.role_name}: duplicate branch in scopes`).toBe(branchIds.length);
  }

  const exp = account.expected?.roles;
  if (exp) {
    const actual = Object.fromEntries(
      roles.map(r => [r.attributes.role_name, r.attributes.scopes.map(s => s.branch_name_en).sort()]),
    );
    const wanted = Object.fromEntries(Object.entries(exp).map(([k, v]) => [k, [...v].sort()]));
    expect(actual, 'roles and branches returned by /auth/attempt').toEqual(wanted);
  }
}

/** Checks on the /auth/login payload for one role + branch choice. */
export function verifyLogin(t: Tenant, account: Account, role: AttemptRole, scope: Scope | undefined, res: LoginResponse) {
  const a = res.data.attributes;
  const tag = `${role.attributes.role_name}@${scope?.branch_name_en ?? 'no-branch'}`;

  // user_uuid comes from /auth/attempt on production only; otherwise the JWT sub is the reference.
  expect(res.data.id, `${tag}: user id`).toBe(role.attributes.user_uuid ?? jwtClaims(a.token).sub);
  expect(a.is_active, `${tag}: is_active`).toBe(true);
  expect(a.role_id, `${tag}: role_id`).toBe(role.id);
  expect(a.role_name, `${tag}: role_name`).toBe(role.attributes.role_name);
  expect(a.entry_point, `${tag}: entry_point`).toBe(role.attributes.entry_point);
  expect(a.token, `${tag}: token`).toBeTruthy();

  // Token claims must match what we chose, not just the response body.
  const c = jwtClaims(a.token);
  expect.soft(c.sub, `${tag}: jwt.sub = user id`).toBe(res.data.id);
  expect.soft(c.role_uuid, `${tag}: jwt.role_uuid`).toBe(role.id);
  expect.soft(c.tenant_id, `${tag}: jwt.tenant_id`).toBe(t.tenantId);
  expect.soft(c.academic_year, `${tag}: jwt.academic_year`).toBe(a.current_academic_year);
  if (scope) expect.soft(c.branch, `${tag}: jwt.branch`).toBe(scope.branch_uuid);
  else test.info().annotations.push({ type: 'jwt.branch (no-scope role)', description: String(c.branch) });
  expect.soft(c.exp, `${tag}: jwt.exp in the future`).toBeGreaterThan(Date.now() / 1000);

  // Branches returned after login must equal the role's scopes from /attempt.
  const loginBranches = (res.data.relationships?.branches?.data ?? []).map(b => b.id).sort();
  const scopeBranches = role.attributes.scopes.map(s => s.branch_uuid).sort();
  expect.soft(loginBranches, `${tag}: login branches == attempt scopes`).toEqual(scopeBranches);

  // Every branch should offer a switch_branch action pointing at itself.
  const actions = new Map((res.included ?? []).filter(i => i.type === 'action').map(i => [i.id, i.attributes]));
  for (const b of (res.included ?? []).filter(i => i.type === 'branch')) {
    const keys = ((b as any).relationships?.actions?.data ?? []).map((x: any) => actions.get(x.id));
    const sw = keys.find((k: any) => k?.key === 'switch_branch');
    expect.soft(sw?.endpoint_url ?? '', `${tag}: switch_branch action for ${b.id}`).toContain(b.id);
  }

  // Academic year must be included and named.
  const year = (res.included ?? []).find(i => i.type === 'academic_year' && i.id === a.current_academic_year);
  expect.soft(year?.attributes?.name, `${tag}: academic year included`).toBeTruthy();

  // Modules drive the sidebar. Empty = user lands on a blank dashboard.
  expect(Array.isArray(a.modules) && a.modules.length > 0, `${tag}: modules not empty`).toBe(true);
  const must = account.expected?.mustHaveModules?.[role.attributes.role_name];
  if (must) expect.soft(a.modules, `${tag}: required modules`).toEqual(expect.arrayContaining(must));

  return { token: a.token, yearName: year?.attributes?.name as string | undefined, modules: a.modules };
}
