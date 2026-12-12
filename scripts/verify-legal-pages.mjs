/**
 * Checks for the three legal pages, which are plain HTML in public/ so they
 * read with JavaScript off (PENDING 27b–27d).
 *
 * Plain HTML means the company details are written out a second time, beside
 * lib/company.ts. This is what stops the two drifting: a GSTIN or address
 * changed in one place and not the other fails here.
 *
 * Static only, no network. After a deploy, also run:
 *   curl -s https://www.yieldd.co/privacy | grep "Privacy policy"
 *
 *   node scripts/verify-legal-pages.mjs
 */
import { existsSync, readFileSync } from 'node:fs';

let failures = 0;
function ok(label, cond, detail = '') {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? `\n        ${detail}` : ''}`);
  if (!cond) failures += 1;
}

const company = readFileSync('lib/company.ts', 'utf8');
const field = (name) => company.match(new RegExp(`${name}: '([^']+)'`))?.[1];
const gstin = field('gstin');
const phone = field('phone');
const addressBlock = company.match(/addressLines: \[([\s\S]*?)\]/)?.[1] ?? '';
const addressLines = [...addressBlock.matchAll(/'([^']+)'/g)].map((m) => m[1]);
ok('lib/company.ts still parses (gstin, phone, 3 address lines)',
  Boolean(gstin && phone && addressLines.length === 3));

const PAGES = ['privacy', 'terms', 'delete-account'];
const html = Object.fromEntries(PAGES.map((p) => [p, readFileSync(`public/${p}.html`, 'utf8')]));

for (const page of PAGES) {
  const h = html[page];
  ok(`${page}: no <script> — it must read with JavaScript off`, !/<script/i.test(h));
  ok(`${page}: links to the other legal pages are real anchors`,
    PAGES.filter((p) => p !== page).every((p) => h.includes(`href="/${p}"`)));
  ok(`${page}: care@yieldd.co is a mailto link`, h.includes('href="mailto:care@yieldd.co"'));
  ok(`${page}: footer carries the GSTIN`, h.includes(gstin));
  ok(`${page}: uses the shared stylesheet`, h.includes('href="/legal.css"'));
}

// The company block appears on privacy and terms only.
for (const page of ['privacy', 'terms']) {
  const h = html[page];
  for (const line of addressLines) ok(`${page}: address line "${line}"`, h.includes(line));
  ok(`${page}: phone matches lib/company.ts`, h.includes(phone));
  ok(`${page}: tel: link matches the phone`, h.includes(`href="tel:${phone.replace(/\s/g, '')}"`));
  ok(`${page}: never names the proprietor — trade name only`, h.includes('<dd>Growth Saga</dd>'));
}

// 27c: the deletion link inside the privacy policy is a real link.
ok('privacy: the deletion page is linked with an <a>', html.privacy.includes('<a href="/delete-account">'));
// 27h: the training sentence names both providers' actual position.
ok('privacy: says Deepgram recordings are excluded from training',
  html.privacy.includes('excluded from its model-improvement programme'));
// The plan terms the server enforces (org_entitlement) are stated.
for (const phrase of ['first 50 leads', '2,500 leads per user per year', '400 per user per month',
  'Payments &amp; subscriptions', 'renews automatically']) {
  ok(`terms: states "${phrase}"`, html.terms.includes(phrase));
}
ok('delete-account: warns a Play subscription is not cancelled by deleting',
  html['delete-account'].includes('does not cancel a subscription bought through Google Play'));

// vercel.json: each page rewritten to its file BEFORE the catch-all, or the
// catch-all sends it to the empty app shell. Vercel checks the filesystem
// first, so /privacy.html itself always serves; /privacy needs the rewrite.
const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
const catchAll = vercel.rewrites.findIndex((r) => r.destination === '/index.html');
ok('vercel.json: the app-shell catch-all is still there', catchAll !== -1);
for (const page of PAGES) {
  const i = vercel.rewrites.findIndex((r) => r.source === `/${page}` && r.destination === `/${page}.html`);
  ok(`vercel.json: /${page} → /${page}.html, before the catch-all`, i !== -1 && i < catchAll);
}

// If a web export has been run, the files must have reached dist/.
if (existsSync('dist')) {
  for (const file of [...PAGES.map((p) => `${p}.html`), 'legal.css']) {
    ok(`dist/${file} exists (public/ is copied by expo export)`, existsSync(`dist/${file}`));
  }
} else {
  console.log('SKIP  dist/ checks — run `npx expo export --platform web` first');
}

console.log(failures === 0 ? '\nall checks passed' : `\n${failures} failed`);
process.exitCode = failures === 0 ? 0 : 1;
