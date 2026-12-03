import fs from 'node:fs';
import path from 'node:path';
import 'dotenv/config';
import production from './production';
import testing from './testing';
import type { Account, EnvConfig, Tenant, TenantSecrets, UserType } from './types';

export type { Account, EnvConfig, Tenant, UserType };

const ENVS: Record<string, EnvConfig> = { testing, production };

/** ENV=testing|production (default testing). */
export function envConfig(): EnvConfig {
  const name = process.env.ENV ?? 'testing';
  const cfg = ENVS[name];
  if (!cfg) throw new Error(`Unknown ENV "${name}". Use one of: ${Object.keys(ENVS).join(', ')}`);
  return cfg;
}

/** TENANT=key[,key] limits the run; unset = every tenant of the environment. */
export function selectedTenants(cfg = envConfig()) {
  const wanted = (process.env.TENANT ?? '').split(',').map(s => s.trim()).filter(Boolean);
  for (const w of wanted) {
    if (!cfg.tenants.some(t => t.key === w)) {
      throw new Error(`Unknown TENANT "${w}" for ENV ${cfg.name}. Known: ${cfg.tenants.map(t => t.key).join(', ')}`);
    }
  }
  return wanted.length ? cfg.tenants.filter(t => wanted.includes(t.key)) : cfg.tenants;
}

/** secrets/<env>.json locally, or the SECRETS_JSON env var (GitHub Actions secret). Keyed by tenant key. */
export function loadSecrets(cfg = envConfig()): Record<string, TenantSecrets> {
  const file = path.resolve(process.env.SECRETS_FILE ?? `secrets/${cfg.name}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  if (process.env.SECRETS_JSON) return JSON.parse(process.env.SECRETS_JSON);
  return {};
}

/** The tenant with its secrets, or the reason it cannot run (reported as BLOCKED). */
export function resolveTenant(key: string): Tenant | { blocked: string } {
  const cfg = envConfig();
  const info = cfg.tenants.find(t => t.key === key);
  if (!info) return { blocked: `Tenant "${key}" is not listed in config/env/${cfg.name}.ts` };
  const s = loadSecrets(cfg)[key];
  if (!s) return { blocked: `No secrets for ${cfg.name}/${key}: add it to secrets/${cfg.name}.json (local) or the SECRETS_${cfg.name.toUpperCase()} secret (CI)` };
  const missing = (['baseUrl', 'apiUrl', 'tenantId'] as const).filter(k => !s[k]);
  if (missing.length) return { blocked: `${cfg.name}/${key}: missing ${missing.join(', ')} in secrets` };
  const locale = s.locale ?? 'ar';
  return {
    ...info,
    ...s,
    accounts: s.accounts ?? [],
    env: cfg.name,
    readOnly: cfg.readOnly,
    locale,
    landingPath: s.landingPath ?? `/${locale}/intro`,
  };
}

/** Hide everything but the last 3 chars, for step titles and logs. */
export const mask = (s: string) => (s.length <= 3 ? '***' : '*'.repeat(s.length - 3) + s.slice(-3));
