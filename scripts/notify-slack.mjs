// Sends a short Slack message ONLY when the run has a failure: a FAILED test (incl. a known bug that now
// passes) or any HTTP 5xx seen by any test. Reads reports/summary.json (already scrubbed of secrets).
// Env: SLACK_WEBHOOK_URL (GitHub secret). Missing webhook = print the message and exit 0.
import fs from 'node:fs';

const file = process.argv[2] ?? 'reports/summary.json';
if (!fs.existsSync(file)) {
  console.log(`notify-slack: ${file} not found (tests did not run?)`);
  process.exit(0);
}
const { meta, totals, tests } = JSON.parse(fs.readFileSync(file, 'utf8'));
const has5xx = t => t.statusCodes.some(s => s >= 500);
const bad = tests.filter(t => t.status === 'FAILED' || has5xx(t));
if (!bad.length) {
  console.log('notify-slack: no failures, nothing sent');
  process.exit(0);
}

const firstLine = s => (s || '').split('\n').find(l => l && !l.startsWith('⚠')) ?? '';
const lines = bad.slice(0, 15).map(t => {
  const codes = [...new Set(t.statusCodes)].join(', ') || '-';
  const why = t.status === 'FAILED' ? firstLine(t.message).slice(0, 200) : 'HTTP 5xx during the test';
  return `• *${t.id}* · ${t.tenant} · ${t.userType}\n   step: ${t.failingStep || '-'}\n   HTTP: ${codes} · ${why}`;
});
if (bad.length > 15) lines.push(`…and ${bad.length - 15} more`);

const text = [
  `:rotating_light: *Login automation failed* · env *${meta.env}* · tenants ${meta.tenants.join(', ')}`,
  `${totals.failed} failed · ${totals.passed} passed · ${totals.knownBug} known bug · ${totals.blocked} blocked`,
  ...lines,
  meta.runUrl ? `<${meta.runUrl}|Open the run>` : '',
].filter(Boolean).join('\n');

const url = process.env.SLACK_WEBHOOK_URL;
if (!url) {
  console.log('notify-slack: SLACK_WEBHOOK_URL not set, message would be:\n' + text);
  process.exit(0);
}
const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
console.log(`notify-slack: Slack answered ${res.status}`);
if (!res.ok) process.exit(1);
