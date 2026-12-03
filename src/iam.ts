import { test, type APIRequestContext, type APIResponse } from '@playwright/test';
import type { Tenant } from '../config/env';

/** Shapes observed on 2026-12-03 from /iam/api/v1/auth/attempt and /auth/login (tenant 5). */
export type Scope = { branch_uuid: string; branch_name: string; branch_name_en: string; branch_name_ar: string };
export type AttemptRole = {
  type: 'role';
  id: string;
  attributes: {
    tenant_id: number;
    name: string;
    role_name: string;
    display_name_en: string;
    display_name_ar: string;
    entry_point: string;
    /** Returned by production; missing on the testing API (observed 2026-12-04). */
    user_uuid?: string;
    scopes: Scope[];
  };
};
export type AttemptResponse = { data: AttemptRole[]; meta?: unknown };

export type LoginResponse = {
  data: {
    type: 'auth';
    id: string;
    attributes: {
      is_active: boolean;
      entry_point: string;
      check_branch: boolean;
      role_id: string;
      role_name: string;
      display_name_ar: string;
      display_name_en: string;
      current_academic_year: string;
      token: string;
      modules: string[];
      timezone: string;
      [k: string]: unknown;
    };
    relationships: {
      branches: { data: { type: 'branch'; id: string }[] };
      academicYear: { data: { type: 'academic_year'; id: string } };
    };
  };
  included: { type: string; id: string; attributes: Record<string, any> }[];
};

export const headers = (t: Tenant, token?: string) => ({
  accept: 'application/vnd.api+json',
  'content-type': 'application/vnd.api+json',
  'accept-language': t.locale,
  'x-tenant-id': String(t.tenantId),
  origin: t.baseUrl,
  referer: t.baseUrl + '/',
  ...(token ? { authorization: `Bearer ${token}` } : {}),
});

const body = (attributes: Record<string, unknown>) => ({
  data: { type: 'user', id: 'null', attributes: { device_type: 'web', ...attributes } },
});

/**
 * Record an HTTP call on the current test so the summary report can show its status code.
 * Never put identifiers, passwords or tokens in `note`.
 */
export async function recordHttp(method: string, url: string, status: number, note = '', errorBody?: unknown) {
  let info;
  try { info = test.info(); } catch { return; } // outside a test (e.g. module load)
  const path = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
  const err = firstError(errorBody);
  const reason = err ? ` ${err.title ?? ''}${err.detail ? `: ${err.detail}` : ''}` : '';
  info.annotations.push({ type: 'http', description: `${method} ${path} -> ${status}${note ? ` [${note}]` : ''}${reason}` });
}

async function tracked(res: APIResponse, method: string, note: string) {
  const body = res.ok() ? undefined : await res.json().catch(() => undefined);
  await recordHttp(method, res.url(), res.status(), note, body);
  return res;
}

export async function attempt(api: APIRequestContext, t: Tenant, identifier: string, password: string, note = 'attempt'): Promise<APIResponse> {
  const res = await api.post(`${t.apiUrl}/iam/api/v1/auth/attempt`, { headers: headers(t), data: body({ identifier, password }) });
  return tracked(res, 'POST', note);
}

export type LoginChoice = {
  role: string; // role uuid
  role_name: string;
  entry_point: string;
  branch?: string; // branch uuid, or "*" for roles with no branch scopes (parent)
  branch_name?: string | null;
};

export async function login(api: APIRequestContext, t: Tenant, identifier: string, password: string, choice: LoginChoice, note?: string): Promise<APIResponse> {
  const res = await api.post(`${t.apiUrl}/iam/api/v1/auth/login`, {
    headers: headers(t),
    data: body({ identifier, password, ...choice }),
  });
  return tracked(res, 'POST', note ?? `${choice.role_name}@${choice.branch_name ?? choice.branch ?? '-'}`);
}

/**
 * GET /auth/switch-branch/web/{branch}: what the header branch dropdown calls (observed 2026-12-03).
 * Needs the bearer token; returns the same auth payload as /auth/login with a new token for that branch.
 * Also the cheapest authenticated call, so it is used to check whether a token is still accepted.
 */
export async function switchBranch(api: APIRequestContext, t: Tenant, token: string, branch: string, note = 'switch-branch'): Promise<APIResponse> {
  const res = await api.get(`${t.apiUrl}/iam/api/v1/auth/switch-branch/web/${branch}`, { headers: headers(t, token) });
  return tracked(res, 'GET', note);
}

/**
 * GET /notification/api/v1/{locale}/unread-notification-count: called by every logged-in page (employee and parent).
 * 200 = the token is accepted, 401 = rejected. Read-only.
 */
export async function tokenCheck(api: APIRequestContext, t: Tenant, token: string, note = 'token check'): Promise<APIResponse> {
  const res = await api.get(`${t.apiUrl}/notification/api/v1/${t.locale}/unread-notification-count`, { headers: headers(t, token) });
  return tracked(res, 'GET', note);
}

/** Decode a JWT payload WITHOUT verifying it (we only read the claims). */
export function jwtClaims(token: string): Record<string, any> {
  const part = token.split('.')[1];
  if (!part) throw new Error('Token is not a JWT');
  return JSON.parse(Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'));
}

export const choiceFor = (role: AttemptRole, scope?: Scope): LoginChoice => ({
  role: role.id,
  role_name: role.attributes.role_name,
  entry_point: role.attributes.entry_point,
  // Mirrors the web app (observed 2026-12-03): a role with no scopes logs in with branch "*".
  ...(scope ? { branch: scope.branch_uuid, branch_name: scope.branch_name } : { branch: '*', branch_name: null }),
});

/** First JSON:API error of a failed response, if any. */
export const firstError = (body: any): { title?: string; detail?: string } | undefined => body?.errors?.[0];
