/**
 * Checks for lib/webRoutes.ts — which phone screens a browser gets moved off.
 *
 *   npm run verify:web-routes
 *
 * This is a redirect table guarding 50 routes, and the failure modes are quiet:
 * send the wrong one and a customer is stranded mid-onboarding, or a payment
 * gateway returns to a screen that immediately bounces them away from the
 * outcome. Cheaper to assert than to find out.
 *
 * Same compile-then-import harness as the other verify scripts.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';

const out = mkdtempSync(join(tmpdir(), 'yieldd-webroutes-'));
let webRedirectFor;
let SITE_PAGES;
try {
  execFileSync(
    process.execPath,
    [
      'node_modules/typescript/bin/tsc',
      // TypeScript 6 makes it an error to have a tsconfig.json present while
      // naming files on the command line. This compile is deliberately
      // standalone — the flag says so instead of letting tsc refuse.
      '--ignoreConfig',
      'lib/webRoutes.ts',
      '--outDir', out,
      '--module', 'commonjs',
      '--target', 'es2022',
      // No `--moduleResolution`: node10 is already the default for
      // `--module commonjs`, and naming it is a TypeScript 6 error.
      '--skipLibCheck',
      '--rootDir', '.',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const require_ = createRequire(import.meta.url);
  // react-native is not resolvable outside the bundler, and the module only
  // wants Platform.OS. Stubbing it to 'web' is the case under test.
  require_.cache[require_.resolve('react-native')] = undefined;
  const Module = require_('node:module');
  const originalResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    if (request === 'react-native') return 'react-native-stub';
    return originalResolve.call(this, request, ...rest);
  };
  require_.cache['react-native-stub'] = {
    id: 'react-native-stub',
    filename: 'react-native-stub',
    loaded: true,
    exports: { Platform: { OS: 'web' } },
  };
  ({ webRedirectFor, SITE_PAGES } = require_(join(out, "lib", "webRoutes.js")));
} catch (err) {
  console.error('could not compile lib/webRoutes.ts');
  console.error(err.stdout?.toString() || err.message);
  process.exit(1);
}

let failures = 0;
function eq(label, actual, expected) {
  const pass = actual === expected;
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}`);
  if (!pass) {
    console.log(`        expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    failures += 1;
  }
}

// --- the reported symptom -------------------------------------------------
eq('the ROI screen moves to the dashboard',
  webRedirectFor('/events/abc-123/roi'), '/(dash)/events/abc-123/roi');
eq('the event dashboard moves',
  webRedirectFor('/events/abc-123/dashboard'), '/(dash)/events/abc-123');
eq('edit event keeps its id',
  webRedirectFor('/events/abc-123/edit'), '/(dash)/events/abc-123/edit');
// The reports picker is not an event id. EXACT is checked first, so this can
// never be read as /events/:id and sent to a dashboard for an event called
// "reports".
eq('the reports list goes to the portfolio return page',
  webRedirectFor('/events/reports'), '/(dash)/roi');

// --- the six-step wizard collapses onto one page --------------------------
for (const step of ['', '/cost', '/fields', '/templates', '/invite', '/complete']) {
  eq(`events/new${step} collapses onto the single form`,
    webRedirectFor(`/events/new${step}`), '/(dash)/events/new');
}

// --- tabs and settings ----------------------------------------------------
eq('the home tab', webRedirectFor('/'), '/(dash)');
eq('the leads tab', webRedirectFor('/leads'), '/(dash)/leads');
eq('the events tab', webRedirectFor('/events'), '/(dash)/events');
eq('follow-ups', webRedirectFor('/follow-ups'), '/(dash)/follow-ups');
eq('team settings', webRedirectFor('/settings/team'), '/(dash)/team');
eq('both template screens land on one',
  webRedirectFor('/settings/whatsapp-template'), '/(dash)/templates');
eq('delete-account goes to the public page',
  webRedirectFor('/settings/delete-account'), '/delete-account');
eq('and that page is loaded, not routed (it is plain HTML in public/)',
  SITE_PAGES.has('/delete-account'), true);
eq('the QR tab now has a dashboard equivalent', webRedirectFor('/qr'), '/(dash)/card');

// --- what must NOT move. These are the dangerous ones. --------------------
eq('onboarding is never swallowed — it is the only way to finish a profile',
  webRedirectFor('/onboarding/complete-profile'), null);
eq('the team-or-solo fork stays', webRedirectFor('/onboarding/fork'), null);
eq('payment success stays — a gateway returns a browser here',
  webRedirectFor('/payment/success'), null);
eq('payment failure stays', webRedirectFor('/payment/failure'), null);
eq('the card builder stays — it was made web-friendly on purpose',
  webRedirectFor('/card/edit'), null);
eq('card share stays', webRedirectFor('/card/share'), null);
eq('the camera stays put; there is nowhere to send it',
  webRedirectFor('/capture/camera'), null);
eq('voice capture stays', webRedirectFor('/capture/voice'), null);

// --- routes with no dashboard equivalent stay -----------------------------
eq('a lead detail now has an equivalent', webRedirectFor('/leads/lead-1'), '/(dash)/leads/lead-1');
// These are sibling screens, not lead ids. A greedy /leads/:id would eat them.
eq('the evening review is not mistaken for a lead id', webRedirectFor('/leads/review'), null);
eq('drafts is not a lead id', webRedirectFor('/leads/drafts'), null);
eq('bulk-send is not a lead id', webRedirectFor('/leads/bulk-send'), null);
eq('send-queue is not a lead id', webRedirectFor('/leads/send-queue'), null);
eq('notifications stay', webRedirectFor('/notifications'), null);
eq('custom fields stay', webRedirectFor('/events/abc-123/fields'), null);
eq('an unknown path is left alone', webRedirectFor('/something/nobody/added'), null);

// --- shape ----------------------------------------------------------------
// Every redirect either names a group (so expo-router can resolve it) or is a
// plain-HTML site page (which the layout loads rather than routes). Anything
// else would land on Not Found. Checked across every path exercised above,
// not one sample.
const everyPath = [
  '/', '/leads', '/events', '/profile', '/qr', '/follow-ups', '/events/reports',
  '/settings/team', '/settings/export', '/settings/email-template',
  '/settings/whatsapp-template', '/settings/delete-account', '/events/new/cost',
  '/leads/lead-1', '/events/abc-123/roi', '/events/abc-123/edit',
  '/events/abc-123/dashboard', '/events/abc-123/export', '/events/abc-123/templates',
];
const unresolvable = everyPath.filter((p) => {
  const to = webRedirectFor(p);
  if (to === null) return false;
  return !(['/(dash)', '/(web)'].some((g) => to.startsWith(g)) || SITE_PAGES.has(to));
});
eq('every redirect names a group or is a site page', unresolvable.join(', '), '');

rmSync(out, { recursive: true, force: true });
console.log(failures === 0 ? '\nall checks passed' : `\n${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
