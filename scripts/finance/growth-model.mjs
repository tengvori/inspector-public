#!/usr/bin/env node
// Growth economics (run 4 P1/phase 10): every total is computed here, never typed by hand. Run 3 typed 6053 for
// 10025 − 551 − 301 − 16 − 120 − 3000, which is 6037 (independent audit). PROJECTIONS ONLY: there are no paying
// customers and no revenue; every input marked ASSUMPTION is untested.
//   node scripts/finance/growth-model.mjs            → CSV on stdout
//   node scripts/finance/growth-model.mjs --check    → exits 1 if a self-check fails
const PRICES = { delivery: 49, contract: 149, monitoring: 79 };   // catalog (proposed), USD
const SCENARIOS = {
  // fee: merchant-of-record share + per transaction (ASSUMPTION ~ Polar 4% + 40¢, plus card/FX); cpl: cost per qualified lead;
  // conv: lead → paying conversion; churn: monitoring per month; refund: share of gross; supportMin: per paying account;
  // supportRate: USD per hour if support is paid (0 = founder time, not priced); infra: USD / month; aiShare: share of
  // one-time inspections that use AI at aiCost USD each (AI is OFF today)
  conservative: { fee: 0.06, feeFixed: 0.40, cpl: 12, conv: 0.10, churn: 0.10, refund: 0.05, supportMin: 20, supportRate: 15, infra: 150, aiShare: 0.5, aiCost: 0.70 },
  base:         { fee: 0.05, feeFixed: 0.40, cpl: 6,  conv: 0.10, churn: 0.06, refund: 0.03, supportMin: 10, supportRate: 15, infra: 120, aiShare: 0.5, aiCost: 0.70 },
  optimistic:   { fee: 0.044, feeFixed: 0.40, cpl: 4, conv: 0.13, churn: 0.03, refund: 0.01, supportMin: 5, supportRate: 15, infra: 100, aiShare: 0.5, aiCost: 0.70 },
};
// income tax on founder income: UNKNOWN (entity and residence not decided, counsel gate G8) — shown at three rates
const TAX_RATES = [0, 0.10, 0.20];
// product mix per month from run 3 scenario A: 80 Monitoring subscribers, 15 Contract Acceptance, 30 Delivery Checks
const MIX = { monitoring: 80, contract: 15, delivery: 30 };

const r0 = (x) => Math.round(x);
/** One month at a volume (units scaled from MIX by k) under scenario s. */
function month(s, k, opts = {}) {
  const subs = MIX.monitoring * k, contract = MIX.contract * k, delivery = MIX.delivery * k;
  const recurring = subs * PRICES.monitoring, oneTime = contract * PRICES.contract + delivery * PRICES.delivery;
  const gross = recurring + oneTime, tx = subs + contract + delivery;
  const fees = gross * s.fee + tx * s.feeFixed, refunds = gross * s.refund;
  const ai = (contract + delivery) * s.aiShare * s.aiCost;
  const cac = opts.cac ?? s.cpl / s.conv;                               // acquisition cost per paying customer
  const newCustomers = subs * s.churn + contract + delivery;           // one-time buyers must be found again every month
  const acquisition = newCustomers * cac;
  const supportHours = (tx * s.supportMin) / 60, support = supportHours * s.supportRate;
  const contribution = gross - fees - refunds - ai - s.infra - acquisition - support;
  return { subs, contract, delivery, gross, recurring, oneTime, fees, refunds, ai, infra: s.infra, cac, newCustomers, acquisition, supportHours, support, contribution };
}
/** Smallest volume factor k (0.01 steps) at which metric(month) reaches the target; null if not reachable by k = 50. */
function solve(s, metric, target) { for (let k = 0.01; k <= 50; k = Math.round((k + 0.01) * 100) / 100) if (metric(month(s, k)) >= target) return k; return null; }

const rows = [['section', 'scenario', 'line', 'value', 'unit', 'formula or source']];
const add = (...x) => rows.push(x.map((v) => (typeof v === 'number' ? String(Math.round(v * 100) / 100) : String(v))));

// 1. the run 3 table, recomputed exactly as written there (its own rounded lines), to show the corrected total
const a = { gross: 80 * 79 + 15 * 149 + 30 * 49, fees: 551, refunds: 301, ai: 16, infra: 120, acquisition: 3000 };
const aNet = a.gross - a.fees - a.refunds - a.ai - a.infra - a.acquisition;
add('run 3 correction', 'scenario A', 'gross', a.gross, 'USD / month', '80×79 + 15×149 + 30×49');
add('run 3 correction', 'scenario A', 'net before founder time (run 3 typed 6053)', aNet, 'USD / month', '10025 − 551 − 301 − 16 − 120 − 3000');
add('actual', 'all', 'paying customers', 0, 'customers', 'production database; live billing OFF');
add('actual', 'all', 'revenue to date', 0, 'USD', 'no live checkout');

// 2. inputs per scenario
for (const [name, s] of Object.entries(SCENARIOS)) for (const [k, v] of Object.entries(s)) add('input (ASSUMPTION)', name, k, v, '', 'untested; see header of scripts/finance/growth-model.mjs');

// 3. scenario A volume under each scenario
for (const [name, s] of Object.entries(SCENARIOS)) {
  const m = month(s, 1);
  for (const k of ['gross', 'recurring', 'oneTime', 'fees', 'refunds', 'ai', 'infra', 'cac', 'newCustomers', 'acquisition', 'supportHours', 'support', 'contribution'])
    add('at scenario A volume', name, k, m[k], k === 'newCustomers' ? 'customers / month' : k === 'supportHours' ? 'hours / month' : k === 'cac' ? 'USD / customer' : 'USD / month', k === 'contribution' ? 'gross − fees − refunds − AI − infra − acquisition − paid support' : 'computed');
}

// 4. the four different $10,000 targets
const TARGET = 10_000;
for (const [name, s] of Object.entries(SCENARIOS)) {
  const goals = [
    ['$10k gross revenue', (m) => m.gross],
    ['$10k recurring revenue (MRR)', (m) => m.recurring],
    ['$10k contribution after operating costs', (m) => m.contribution],
    ...TAX_RATES.map((t) => [`$10k founder income after costs and ${t * 100}% income tax (tax UNKNOWN)`, (m) => m.contribution * (1 - t)]),
  ];
  for (const [label, metric] of goals) {
    const k = solve(s, metric, TARGET);
    if (k === null) { add('target', name, label, 'not reachable', '', 'contribution does not grow with volume under these inputs'); continue; }
    const m = month(s, k);
    add('target', name, label, r0(m.gross), 'USD gross / month needed', `volume ×${k} of scenario A: ${r0(m.subs)} subscribers, ${r0(m.contract + m.delivery)} one-time buyers, ${r0(m.newCustomers)} new customers and ${r0(m.supportHours)} support hours a month`);
  }
}

// 5. sensitivity of base contribution at scenario A volume (one input at a time)
const b = SCENARIOS.base;
const sens = [
  ['acquisition cost per customer (USD)', [30, 45, 60, 90, 120], (v) => month(b, 1, { cac: v })],
  ['lead → paying conversion', [0.05, 0.075, 0.10, 0.15, 0.20], (v) => month({ ...b, conv: v }, 1)],
  ['monitoring churn per month', [0.03, 0.06, 0.10, 0.15], (v) => month({ ...b, churn: v }, 1)],
  ['refunds (share of gross)', [0.01, 0.03, 0.05, 0.10], (v) => month({ ...b, refund: v }, 1)],
  ['support minutes per paying account', [5, 10, 20, 30], (v) => month({ ...b, supportMin: v }, 1)],
];
for (const [label, values, f] of sens) for (const v of values) add('sensitivity (base, scenario A volume)', 'base', `${label} = ${v}`, f(v).contribution, 'USD contribution / month', 'other inputs at base');

// self-checks: the corrected arithmetic and the identities the report quotes
const problems = [];
if (aNet !== 6037) problems.push(`scenario A net is ${aNet}, expected 6037`);
if (a.gross !== 10025) problems.push('scenario A gross is not 10025');
const m1 = month(b, 1); const sum = m1.fees + m1.refunds + m1.ai + m1.infra + m1.acquisition + m1.support;
if (Math.abs(m1.gross - sum - m1.contribution) > 1e-6) problems.push('contribution identity broken');
if (process.argv.includes('--check')) { if (problems.length) { console.error(problems.join('\n')); process.exit(1); } console.log('growth model self-checks: ok'); }
else { if (problems.length) console.error('SELF-CHECK FAILED: ' + problems.join('; ')); process.stdout.write(rows.map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(',')).join('\n') + '\n'); }
