import fs from 'node:fs';
import path from 'node:path';
import type { FullResult, Reporter, TestCase, TestResult, TestStep } from '@playwright/test/reporter';
import { envConfig, loadSecrets } from '../../config/env';

/**
 * Writes reports/summary.{json,md,html}: one row per test case × tenant with its status, every HTTP call
 * and status code, the failing step and the error message. In GitHub Actions the markdown also goes to the
 * run page. Every text is scrubbed of URLs, identifiers, passwords and tokens (the repo is public).
 *
 * PASSED    test passed
 * FAILED    test failed, or a known bug unexpectedly passed (= fixed: remove test.fail())
 * KNOWN BUG test.fail() test that failed as expected (ticket in the known-bug annotation)
 * BLOCKED   could not run: missing tenant secrets, no account of that user type, or account on hold
 * SKIPPED   does not apply (e.g. no employee role with 2+ branches)
 */
type Status = 'PASSED' | 'FAILED' | 'KNOWN BUG' | 'BLOCKED' | 'SKIPPED';
export type Row = {
  id: string;
  env: string;
  tenant: string;
  userType: string;
  title: string;
  tags: string[];
  status: Status;
  durationMs: number;
  failingStep: string;
  http: string[];
  statusCodes: number[];
  message: string;
  knownBug?: string;
};

const ICON: Record<Status, string> = { PASSED: '✅', FAILED: '❌', 'KNOWN BUG': '🐞', BLOCKED: '⛔', SKIPPED: '⏭️' };
const ANSI = /\x1b\[[0-9;]*m/g;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const md = (s: string) => s.replace(/\|/g, '\\|').replace(/\n+/g, '<br>');

/** Build a scrubber from every secret value of the current environment. */
function makeScrubber() {
  const pairs: [string, string][] = [];
  try {
    for (const s of Object.values(loadSecrets(envConfig()))) {
      for (const [v, label] of [[s.baseUrl, '<BASE_URL>'], [s.apiUrl, '<API_URL>']] as const) {
        if (!v) continue;
        pairs.push([v.replace(/\/$/, ''), label]);
        try { pairs.push([new URL(v).host, label.replace('URL', 'HOST')]); } catch {}
      }
      for (const a of s.accounts ?? []) {
        if (a.password) pairs.push([a.password, '<PASSWORD>']);
        if (a.identifier) pairs.push([a.identifier, `<ID:${a.label}>`]);
      }
    }
  } catch {}
  pairs.sort((x, y) => y[0].length - x[0].length); // longest first so URLs win over hosts
  return (text = '') => {
    let out = text.replace(ANSI, '').replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<JWT>');
    for (const [v, label] of pairs) if (v.length >= 4) out = out.split(v).join(label);
    return out.trim();
  };
}

function failedStepPath(steps: TestStep[], trail: string[] = []): string[] | undefined {
  for (const s of steps) {
    if (s.category !== 'test.step' || !s.error) continue;
    return failedStepPath(s.steps, [...trail, s.title]) ?? [...trail, s.title];
  }
  return undefined;
}

export default class SummaryReporter implements Reporter {
  private rows: Row[] = [];
  private started = new Date();
  private outDir: string;
  private scrub = makeScrubber();

  constructor(opts: { outputDir?: string } = {}) {
    this.outDir = path.resolve(opts.outputDir ?? 'reports');
  }

  printsToStdio() {
    return true;
  }

  onTestEnd(test: TestCase, result: TestResult) {
    if (result.retry < test.retries && test.outcome() === 'unexpected') return; // only the final attempt
    const project = test.parent.project()?.name ?? '';
    const [envName, tenant] = project.includes(':') ? project.split(':') : ['', project];
    const ann = [...test.annotations, ...result.annotations];
    const runtime = (type: string) =>
      (result.annotations.some(a => a.type === type) ? result.annotations : test.annotations)
        .filter(a => a.type === type).map(a => this.scrub(a.description ?? ''));

    const id = /^([A-Z]+-[A-Z]+-\d{3})\b/.exec(test.title)?.[1] ?? '-';
    const userType = test.tags.find(t => ['@employee', '@parent', '@student'].includes(t))?.slice(1) ?? '-';
    const knownBug = ann.find(a => a.type === 'known-bug')?.description;
    const blocked = ann.find(a => a.type === 'blocked')?.description;
    const http = runtime('http');
    const statusCodes = http.map(h => Number(/-> (\d{3})/.exec(h)?.[1])).filter(Boolean);
    const errors = (result.errors.length ? result.errors : result.error ? [result.error] : [])
      .map(e => this.scrub(e.message ?? e.value ?? '').split('\n').filter(Boolean).slice(0, 8).join('\n'));

    let status: Status;
    let message = '';
    const outcome = test.outcome();
    if (result.status === 'skipped') {
      status = blocked ? 'BLOCKED' : 'SKIPPED';
      message = this.scrub(blocked ?? ann.find(a => a.type === 'skip')?.description ?? '');
    } else if (test.expectedStatus === 'failed') {
      if (outcome === 'expected') {
        status = 'KNOWN BUG';
        message = errors.join('\n---\n');
      } else if (result.status === 'passed') {
        status = 'FAILED';
        message = `Known bug looks FIXED (test passed): remove test.fail() for ${knownBug ?? 'this test'}`;
      } else {
        // timed out / interrupted: the bug check never ran, report the real error
        status = 'FAILED';
        message = errors.join('\n---\n') || `Test ${result.status}`;
      }
    } else if (outcome === 'expected' || outcome === 'flaky') {
      status = 'PASSED';
    } else {
      status = 'FAILED';
      message = errors.join('\n---\n') || `Test ${result.status}`;
    }
    const warnings = runtime('warning').map(w => `⚠ ${w}`);
    if (warnings.length) message = [message, ...warnings].filter(Boolean).join('\n');

    this.rows.push({
      id,
      env: envName,
      tenant,
      userType,
      title: test.title.replace(/^[A-Z]+-[A-Z]+-\d{3}\s*/, ''),
      tags: test.tags,
      status,
      durationMs: result.duration,
      failingStep: status === 'FAILED' || status === 'KNOWN BUG' ? this.scrub((failedStepPath(result.steps) ?? []).join(' › ')) : '',
      http,
      statusCodes,
      message: message.slice(0, 3000),
      knownBug: knownBug && this.scrub(knownBug),
    });
  }

  async onEnd(result: FullResult) {
    const count = (s: Status) => this.rows.filter(r => r.status === s).length;
    const totals = {
      total: this.rows.length, passed: count('PASSED'), failed: count('FAILED'), knownBug: count('KNOWN BUG'),
      blocked: count('BLOCKED'), skipped: count('SKIPPED'),
    };
    const meta = {
      overall: result.status,
      env: process.env.ENV ?? 'testing',
      tenants: [...new Set(this.rows.map(r => r.tenant))],
      startedAt: this.started.toISOString(),
      durationSec: Math.round(result.duration / 1000),
      commit: process.env.GITHUB_SHA,
      runUrl: process.env.GITHUB_RUN_ID
        ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
        : undefined,
    };

    fs.mkdirSync(this.outDir, { recursive: true });
    fs.writeFileSync(path.join(this.outDir, 'summary.json'), JSON.stringify({ meta, totals, tests: this.rows }, null, 2));
    const markdown = this.markdown(meta, totals);
    fs.writeFileSync(path.join(this.outDir, 'summary.md'), markdown);
    fs.writeFileSync(path.join(this.outDir, 'summary.html'), this.html(meta, totals));
    if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown + '\n');

    // Console: one scrubbed line per test (in CI this is all the log shows).
    console.log('');
    for (const r of this.rows) {
      console.log(`${ICON[r.status]} ${r.status.padEnd(9)} ${r.id.padEnd(15)} ${r.env}:${r.tenant}  ${r.title}`);
      if (r.status === 'FAILED') console.log(`    step: ${r.failingStep || '-'}\n    ${r.message.split('\n').slice(0, 4).join('\n    ')}`);
    }
    console.log(
      `\nSummary: ${totals.passed} passed, ${totals.failed} failed, ${totals.knownBug} known bug, ${totals.blocked} blocked, ${totals.skipped} skipped` +
        ` -> ${path.relative(process.cwd(), this.outDir)}/summary.{md,html,json}`,
    );
  }

  private markdown(meta: any, t: any) {
    return [
      `# Login automation report`,
      ``,
      `**Env:** ${meta.env} · **Tenants:** ${meta.tenants.join(', ')} · ${meta.startedAt} · ${meta.durationSec}s${meta.runUrl ? ` · [CI run](${meta.runUrl})` : ''}`,
      ``,
      `| Total | ✅ Passed | ❌ Failed | 🐞 Known bug | ⛔ Blocked | ⏭️ Skipped |`,
      `|---|---|---|---|---|---|`,
      `| ${t.total} | ${t.passed} | ${t.failed} | ${t.knownBug} | ${t.blocked} | ${t.skipped} |`,
      ``,
      `| ID | Status | Tenant | User | Test case | Failing step | HTTP calls (status) | Error / reason |`,
      `|---|---|---|---|---|---|---|---|`,
      ...this.rows.map(r =>
        `| ${r.id} | ${ICON[r.status]} ${r.status} | ${r.tenant} | ${r.userType} | ${md(r.title)}${r.knownBug ? `<br>🐞 ${md(r.knownBug)}` : ''} | ${md(r.failingStep || '-')} | ${md(r.http.join('\n') || '-')} | ${md(r.message || '-')} |`),
    ].join('\n');
  }

  private html(meta: any, t: any) {
    const color: Record<Status, string> = { PASSED: '#1a7f37', FAILED: '#cf222e', 'KNOWN BUG': '#8250df', BLOCKED: '#9a6700', SKIPPED: '#57606a' };
    const rows = this.rows.map(r => `<tr>
  <td>${r.id}</td><td style="color:${color[r.status]};font-weight:600;white-space:nowrap">${r.status}</td><td>${esc(r.tenant)}</td><td>${r.userType}</td>
  <td>${esc(r.title)}${r.knownBug ? `<br><small>🐞 ${esc(r.knownBug)}</small>` : ''}</td><td>${esc(r.failingStep || '-')}</td>
  <td><code>${r.http.map(esc).join('<br>') || '-'}</code></td><td><pre>${esc(r.message || '-')}</pre></td></tr>`).join('\n');
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Login automation report</title>
<style>body{font:14px system-ui,sans-serif;margin:24px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #d0d7de;padding:6px;vertical-align:top;text-align:left}
th{background:#f6f8fa}pre{white-space:pre-wrap;margin:0;font-size:12px}code{font-size:12px}</style></head><body>
<h1>Login automation report</h1>
<p><b>Env:</b> ${esc(meta.env)} · <b>Tenants:</b> ${esc(meta.tenants.join(', '))} · ${meta.startedAt} · ${meta.durationSec}s${meta.runUrl ? ` · <a href="${meta.runUrl}">CI run</a>` : ''}</p>
<p><b>Total ${t.total}</b> · <span style="color:${color.PASSED}">Passed ${t.passed}</span> · <span style="color:${color.FAILED}">Failed ${t.failed}</span> · <span style="color:${color['KNOWN BUG']}">Known bug ${t.knownBug}</span> · <span style="color:${color.BLOCKED}">Blocked ${t.blocked}</span> · Skipped ${t.skipped}</p>
<table><tr><th>ID</th><th>Status</th><th>Tenant</th><th>User</th><th>Test case</th><th>Failing step</th><th>HTTP calls (status)</th><th>Error / reason</th></tr>
${rows}
</table></body></html>`;
  }
}
