import type { EnvConfig } from './types';

/** Production. Manual runs only, read-only flows only (login / logout / branch switch). */
export default {
  name: 'production',
  readOnly: true,
  tenants: [
    { key: 'khalifa', name: 'Khalifa School (tenant 5)' },
    { key: 'dar-el-ahfad', name: 'Dar El Ahfad' },
  ],
} satisfies EnvConfig;
