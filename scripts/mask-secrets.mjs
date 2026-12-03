// GitHub Actions only masks a secret's WHOLE value. SECRETS_JSON is one JSON secret, so the URLs,
// hosts, identifiers and passwords inside it would print in clear. Register each one as a mask.
const raw = process.env.SECRETS_JSON;
if (!raw) process.exit(0);
const values = new Set();
const walk = v => {
  if (typeof v === 'string' && v.length >= 4) {
    values.add(v);
    try { values.add(new URL(v).host); } catch {}
  } else if (typeof v === 'number' && String(v).length >= 4) values.add(String(v));
  else if (v && typeof v === 'object') Object.values(v).forEach(walk);
};
walk(JSON.parse(raw));
for (const v of values) console.log(`::add-mask::${v}`);
