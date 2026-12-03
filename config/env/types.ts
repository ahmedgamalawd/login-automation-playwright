export type UserType = 'employee' | 'parent' | 'student';

export type Account = {
  label: string;
  /** Employees are tested the same way whatever their role (leader, teacher, control...). */
  userType: UserType;
  identifier: string;
  password: string;
  /**
   * Label of the login-type option to click on the login page, when the site has one and the default is
   * not right for this account (e.g. a mobile option). Leave out to keep the page default.
   */
  loginType?: string;
  /** Reason this account is on hold (e.g. waiting on test data). Its cases are reported as BLOCKED. */
  blocked?: string;
  expected?: {
    /** role_name -> branch_name_en list the role must be scoped to (exact set). */
    roles?: Record<string, string[]>;
    /** role_name -> modules that must be present after login (subset). */
    mustHaveModules?: Record<string, string[]>;
    /** Page the account lands on after login, if not the tenant default. */
    landingPath?: string;
    /** JSON:API error title /auth/login must return when this account's login must be refused. */
    loginError?: string;
  };
};

/** Values that never go in the repo: they come from secrets/<env>.json locally or the SECRETS_JSON env var in CI. */
export type TenantSecrets = {
  baseUrl: string;
  apiUrl: string;
  tenantId: number;
  locale?: string;
  /** Landing page after an employee login. Default /<locale>/intro */
  landingPath?: string;
  /** A real branch uuid of this tenant that the test employees are NOT scoped to (optional). */
  outOfScopeBranchUuid?: string;
  accounts: Account[];
};

/** Public, committed description of one tenant. */
export type TenantInfo = { key: string; name: string };

export type EnvConfig = {
  name: 'testing' | 'production';
  /** true = only read-only flows run (tests tagged @write are excluded). */
  readOnly: boolean;
  tenants: TenantInfo[];
};

export type Tenant = TenantInfo & TenantSecrets & { env: EnvConfig['name']; readOnly: boolean; locale: string; landingPath: string };
