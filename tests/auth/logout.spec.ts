import { test, expect, usersOf, who, caseName, rolesOf, eachCase, sel, uiLoginOk, storedToken, landingOf, loginUrl } from '../fixtures';
import type { Account, Tenant } from '../../config/env';
import { tokenCheck } from '../../src/iam';
import type { Browser, APIRequestContext } from '@playwright/test';

/**
 * LOGOUT area. IDs are fixed: never renumber or reuse; a deleted test retires its ID.
 * Next free: LOGOUT-EMP-003, LOGOUT-PAR-003
 *
 * Observed 2026-12-03: logout is client-side only. The app clears localStorage['pinia-user'] and goes to
 * /<locale>/user/login; no logout request is sent, so the server never revokes the token.
 */

/** Log in (first role / first branch), log out from the user menu. Returns the token the session had. */
async function loginThenLogout(browser: Browser, request: APIRequestContext, t: Tenant, a: Account) {
  const role = (await rolesOf(request, t, a))[0];
  const scope = role.attributes.scopes[0];
  const ctx = await browser.newContext({ locale: t.locale });
  try {
    const page = await ctx.newPage();
    await test.step(`log in as ${caseName(role, scope)}`, () => uiLoginOk(page, t, a, role, scope));
    const token = await storedToken(page);
    expect(token, 'logged-in session has a token').toBeTruthy();

    await test.step('log out from the user menu', async () => {
      await sel.userMenu(page).first().click();
      await sel.logout(page).click();
      await expect(page, 'back on the login page').toHaveURL(/\/user\/login/, { timeout: 15_000 });
    });
    await test.step('session is cleared', async () => {
      expect(await storedToken(page), 'token removed from pinia-user').toBeNull();
    });
    await test.step('protected page sends the user back to login', async () => {
      await page.goto(`${t.baseUrl}${landingOf(t, a)}`);
      await expect(page).toHaveURL(new RegExp(loginUrl(t).replace(/[/.]/g, '\\$&')), { timeout: 15_000 });
    });
    return token as string;
  } finally {
    await ctx.close();
  }
}

for (const [type, code, tag] of [['employee', 'EMP', '@employee'], ['parent', 'PAR', '@parent']] as const) {
  test(`LOGOUT-${code}-001 ${type} logs out: back to the login page, session cleared, pages locked`, { tag: [tag, '@ui', '@smoke'] }, async ({ tenant, request, browser }) => {
    test.setTimeout(5 * 60_000);
    await eachCase(usersOf(tenant, type), who, async a => {
      await loginThenLogout(browser, request, tenant, a);
    });
  });

  test(`LOGOUT-${code}-002 ${type}'s token is rejected by the API after logout`, {
    tag: [tag, '@ui', '@security'],
    annotation: { type: 'known-bug', description: 'TICKET-TBD: logout is client-side only, the server keeps accepting the old token (found 2026-12-03)' },
  }, async ({ tenant, request, browser }) => {
    test.fail(); // Known bug. If this shows "unexpectedly passed", the bug is fixed: remove test.fail().
    test.setTimeout(5 * 60_000);
    await eachCase(usersOf(tenant, type), who, async a => {
      const token = await loginThenLogout(browser, request, tenant, a);
      const res = await tokenCheck(request, tenant, token, 'old token after logout');
      expect(res.status(), 'SECURITY: old token still accepted after logout').toBe(401);
    });
  });
}
