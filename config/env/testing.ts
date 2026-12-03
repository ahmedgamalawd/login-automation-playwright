import type { EnvConfig } from './types';

/** Testing environment. Scheduled CI runs target this. URLs and accounts live in the SECRETS_JSON secret. */
export default {
  name: 'testing',
  readOnly: false,
  tenants: [
    { key: 'gamal-new-saas', name: 'Gamal New SaaS (tenant 27, login by mobile)' },
    { key: 'khalifa-new-saas', name: 'Khalifa New SaaS (tenant 33)' },
    { key: 'toqa-new-saas', name: 'Toqa New SaaS (tenant 36, domain tokaa)' },
    { key: 'new-saas', name: 'New SaaS' },
  ],
} satisfies EnvConfig;
