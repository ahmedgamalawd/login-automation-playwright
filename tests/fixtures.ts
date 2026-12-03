import { test as base, expect, type Page, type Response } from '@playwright/test';
import { mask, resolveTenant, type Account, type Tenant, type UserType } from '../config/env';
import { attempt, recordHttp, type AttemptResponse, type AttemptRole, type LoginResponse, type Scope } from '../src/iam';

/**
 * Shared fixtures and login steps for tests/auth/*.spec.ts.
 * Each Playwright project is one tenant (see playwright.config.ts); `tenant` resolves its secrets.
 */
export const test = base.extend<{ tenantKey: string; tenant: Tenant }>({
  tenantKey: ['', { option: true }],
  tenant: async ({ tenantKey }, use, testInfo) => {
    const t = resolveTenant(tenantKey);
    if ('blocked' in t) {
      testInfo.annotations.push({ type: 'blocked', description: t.blocked });
      testInfo.skip(true, t.blocked);
    }
    await use(t as Tenant);
  },
});
export { expect };

/** Accounts of one user type that can run. None -> the test is BLOCKED with the reason. */
export function usersOf(t: Tenant, type: UserType): Account[] {
  const all = t.accounts.filter(a => a.userType === type);
  const held = all.filter(a => a.blocked);
  const info = test.info();
  for (const a of held) info.annotations.push({ type: 'warning', description: `${a.label} on hold: ${a.blocked}` });
  const ready = all.filter(a => !a.blocked);
  if (!ready.length) {
    const reason = all.length
      ? `All ${type} accounts of ${t.env}/${t.key} are on hold: ${held.map(a => a.blocked).join('; ')}`
      : `No ${type} account configured for ${t.env}/${t.key}`;
    info.annotations.push({ type: 'blocked', description: reason });
    test.skip(true, reason);
  }
  return ready;
}

export const who = (a: Account) => `${a.label} (${mask(a.identifier)})`;
export const caseName = (role: AttemptRole, scope?: Scope) => `${role.attributes.role_name}@${scope?.branch_name_en ?? '-'}`;

/** Every role × branch of an account (a role without branches = one case with no branch). */
export const loginCases = (roles: AttemptRole[]) =>
  roles.flatMap(role => (role.attributes.scopes.length ? role.attributes.scopes : [undefined]).map(scope => ({ role, scope })));

/** /auth/attempt for an account; fails the step if it does not return 200. */
export async function rolesOf(request: Parameters<typeof attempt>[0], t: Tenant, a: Account): Promise<AttemptRole[]> {
  const res = await attempt(request, t, a.identifier, a.password, `attempt ${a.label}`);
  expect(res.status(), `/auth/attempt for ${a.label}`).toBe(200);
  return ((await res.json()) as AttemptResponse).data;
}

/**
 * Run one named step per case and keep going when a case fails, so the report shows every failing
 * role/branch, not just the first. The test fails at the end if any case failed.
 */
export async function eachCase<T>(items: T[], title: (item: T) => string, fn: (item: T) => Promise<void>) {
  const failed: string[] = [];
  for (const item of items) {
    const name = title(item);
    try {
      await test.step(name, () => fn(item));
    } catch (e) {
      failed.push(`${name}: ${String((e as Error)?.message ?? e).split('\n')[0]}`);
    }
  }
  expect(failed, `${failed.length} of ${items.length} case(s) failed`).toEqual([]);
}

/* ---------------- UI ---------------- */

/**
 * Selectors observed on 2026-12-03. The app has no data-testid attributes and uses auto-generated
 * ids, so these rely on placeholders and CSS classes. Ask the frontend team for data-testid.
 */
export const sel = {
  // Placeholder differs per site ("بيانات المستخدم" on production, "رقم الهوية" on testing), so take the first
  // visible text-like input of the login form.
  identifier: (p: Page) => p.locator('form input:is([type=text],[type=tel],[type=email],[type=number],:not([type])):visible').first(),
  /** Login-type radio label on sites that have one (testing: "رقم الهوية" / "رقم جواز السفر"). */
  loginType: (p: Page, label: string) => p.locator('form label').filter({ hasText: label }).first(),
  password: (p: Page) => p.getByPlaceholder('كلمة المرور'),
  submit: (p: Page) => p.locator('button[type=submit]'),
  roleCards: (p: Page) => p.locator('.role-card'),
  branchCards: (p: Page) => p.locator('.branch-card-horizontal'),
  // "الانتقال إلى لوحة التحكم". Some roles (e.g. account_manager_employee on testing) also get an HR-portal
  // button with the same class ("الانتقال إلى لوحة الموارد البشرية", .hr-portal-btn), so exclude it.
  continueBtn: (p: Page) => p.locator('.continue-btn:not(.hr-portal-btn)'),
  /** Header dropdowns: role, branch, academic year (vue-select). */
  headerSelects: (p: Page) => p.locator('nav.navbar .v-select'),
  headerSelected: (p: Page) => p.locator('nav.navbar .vs__selected'),
  dropdownOption: (p: Page) => p.locator('.vs__dropdown-option'),
  // employee header: .user-dropdown; parent header: a button with the "User" avatar image
  userMenu: (p: Page) =>
    p.locator("nav.navbar .user-dropdown .dropdown-trigger").or(p.getByRole("button").filter({ has: p.getByRole("img", { name: "User" }) })),
  logout: (p: Page) => p.getByText('تسجيل الخروج').first(),
};

const isAttempt = (u: string) => u.includes('/iam/api/v1/auth/attempt');
const isLogin = (u: string) => u.includes('/iam/api/v1/auth/login');
export const loginUrl = (t: Tenant) => `${t.baseUrl}/${t.locale}/user/login`;
export const landingOf = (t: Tenant, a: Account) => a.expected?.landingPath ?? t.landingPath;
export const urlRe = (path: string) => new RegExp(path.replace(/[/.]/g, '\\$&') + '/?$');

export async function recordResponse(res: Response, note: string) {
  await recordHttp(res.request().method(), res.url(), res.status(), note, res.ok() ? undefined : await res.json().catch(() => undefined));
}

/** Fill the login form and submit; returns the /auth/attempt response. */
export async function submitCredentials(page: Page, t: Tenant, identifier: string, password: string, loginType?: string) {
  await page.goto(loginUrl(t));
  if (loginType) await sel.loginType(page, loginType).click();
  await sel.identifier(page).fill(identifier);
  await sel.password(page).fill(password);
  const [res] = await Promise.all([page.waitForResponse(r => isAttempt(r.url())), sel.submit(page).click()]);
  await recordResponse(res, 'UI attempt');
  return res;
}

/**
 * Log in through the UI choosing `role` / `scope` on the picker. Roles without branches log in on their
 * own (no picker). Checks the UI sent exactly the chosen role/branch; returns the final /auth/login response.
 */
export async function uiLogin(page: Page, t: Tenant, a: Account, role: AttemptRole, scope?: Scope) {
  const logins: Response[] = [];
  page.on('response', r => { if (isLogin(r.url())) logins.push(r); });

  await submitCredentials(page, t, a.identifier, a.password, a.loginType);
  const picker = sel.roleCards(page).first();
  await Promise.race([
    picker.waitFor({ state: 'visible', timeout: 30_000 }),
    page.waitForURL(u => !u.pathname.includes('/user/login') && u.pathname.replace(/\/$/, '') !== `/${t.locale}`, { timeout: 30_000 }),
  ]);
  await page.waitForLoadState('networkidle').catch(() => {}); // let any automatic /auth/login settle

  if (await picker.isVisible()) {
    const card = sel.roleCards(page).filter({ hasText: role.attributes.display_name_ar });
    await card.click();
    await expect(card).toHaveClass(/selected-role-card/);
    if (scope) {
      await expect(sel.branchCards(page), 'branch cards == role scopes').toHaveCount(role.attributes.scopes.length);
      const branch = sel.branchCards(page).filter({ hasText: scope.branch_name_ar });
      await branch.click();
      await expect(branch).toHaveClass(/selected-branch-card/);
    }
    await expect(sel.continueBtn(page)).toBeEnabled();
    const before = logins.length;
    await sel.continueBtn(page).click();
    await expect.poll(() => logins.length, { message: 'continue fires /auth/login' }).toBeGreaterThan(before);
  } else {
    await expect.poll(() => logins.length, { message: 'app logged in automatically' }).toBeGreaterThan(0);
  }

  const res = logins[logins.length - 1];
  await res.finished();
  await recordResponse(res, `UI login ${caseName(role, scope)}`);

  const sent = res.request().postDataJSON()?.data?.attributes ?? {};
  expect(sent.role, 'UI sent role uuid').toBe(role.id);
  expect(sent.role_name, 'UI sent role_name').toBe(role.attributes.role_name);
  expect(sent.branch, 'UI sent branch').toBe(scope ? scope.branch_uuid : '*');
  return res;
}

/** uiLogin + must succeed and land on the account's landing page. Returns the parsed body. */
export async function uiLoginOk(page: Page, t: Tenant, a: Account, role: AttemptRole, scope?: Scope) {
  const res = await uiLogin(page, t, a, role, scope);
  expect(res.status(), '/auth/login status').toBe(200);
  const body = (await res.json()) as LoginResponse;
  await expect(page).toHaveURL(urlRe(landingOf(t, a)), { timeout: 30_000 });
  return body;
}

/** Token currently stored by the app (pinia-user), or null. */
export const storedToken = (page: Page) =>
  page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('pinia-user') ?? '{}').token ?? null; } catch { return null; }
  });
