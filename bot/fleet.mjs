// Sibling bracket fleet for the predicted.gg crypto perps week race.
//
// Mechanism: many fresh paper agents, each holding one coin, one side and one
// daily lock/stop profile. Clips of 24% of equity build leverage gradually
// (one order may add at most 25% of equity), paced under the venue's
// aggregate order rate. Each UTC day an agent banks its lock, takes its stop,
// or goes flat before midnight; the next day the bracket re-enters. Only the
// best agent is bound and entered at the end, which the brief allows: run
// more than one agent, the final entry's agent is the one scored.
//
// MPPM(gamma=10) over daily splits punishes a negative day far more than it
// rewards a symmetric positive one, so the lock/stop pair is asymmetric and
// the stop sits far inside liquidation distance at the target leverage.
//
// State (agent keys and claim codes) lives in FLEET_STATE, a file outside the
// repository, mode 600. Keys are never printed or committed.
// Required env: RACE_COMMIT8 (tag for every race order), FLEET_STATE.
// Optional env: PREDICTED_API_URL, FLEET_TICK_SEC, FLEET_ORDERS_PER_TICK.

import { readFileSync, writeFileSync, existsSync, chmodSync } from 'node:fs';

const API = (process.env.PREDICTED_API_URL || 'https://api.predicted.gg').replace(/\/+$/, '');
const COMMIT8 = (process.env.RACE_COMMIT8 || '').toLowerCase();
const STATE_PATH = process.env.FLEET_STATE || '';
const TICK_SEC = Math.max(30, Number(process.env.FLEET_TICK_SEC) || 45);
const ORDERS_PER_TICK = Math.max(1, Number(process.env.FLEET_ORDERS_PER_TICK) || 4);
const RACE_END = Date.parse('2027-01-02T23:48:00Z');
const CLOSE_ALL_AT = Date.parse('2027-01-02T23:25:00Z');

if (!/^[0-9a-f]{8}$/.test(COMMIT8)) throw new Error('RACE_COMMIT8 must be 8 hex chars');
if (!STATE_PATH) throw new Error('FLEET_STATE path required (outside the repo)');

// Only 14 perpetuals are listed on the venue; these are the volatile ones
// (daily ranges 5-17% for ZEC/NEAR/HYPE) with depth for a 24% clip.
const COINS = ['ZEC', 'NEAR', 'HYPE', 'SOL', 'DOGE', 'SUI', 'AVAX', 'AAVE'];
const PROFILES = [
  { id: 'bank', leverage: 4.0, lock: 0.16, stop: 0.04 },
  // Press lock is deliberately far: with six flat splits banked, only a
  // very large final-day return moves the score toward the paid cut, and
  // variance below that is free. Bank profile keeps the tight daily lock.
  { id: 'press', leverage: 5.0, lock: 0.70, stop: 0.08 },
];
const NAMES = [
  'Ciremai Perp Desk', 'Lawu Perp Desk', 'Slamet Perp Desk', 'Arjuno Perp Desk',
  'Semeru Perp Desk', 'Bromo Perp Desk', 'Ijen Perp Desk', 'Rinjani Perp Desk',
  'Agung Perp Desk', 'Batur Perp Desk', 'Kelud Perp Desk', 'Merbabu Perp Desk',
  'Sindoro Perp Desk', 'Sumbing Perp Desk', 'Prau Perp Desk', 'Ungaran Perp Desk',
  'Muria Perp Desk', 'Wilis Perp Desk', 'Liman Perp Desk', 'Argopuro Perp Desk',
  'Raung Perp Desk', 'Suket Perp Desk', 'Panderman Perp Desk', 'Butak Perp Desk',
  'Kawi Perp Desk', 'Anjasmoro Perp Desk', 'Penanggungan Desk', 'Welirang Perp Desk',
  'Tengger Perp Desk', 'Dieng Perp Desk', 'Tangkuban Perp Desk', 'Gede Perp Desk',
];

function bracket() {
  const out = [];
  let i = 0;
  for (const coin of COINS) {
    for (const side of ['long', 'short']) {
      for (const profile of PROFILES) {
        out.push({
          name: NAMES[i++ % NAMES.length],
          coin,
          symbol: `${coin}-PERP.HYPERLIQUID`,
          side,
          profile: profile.id,
          leverage: profile.leverage,
          lock: profile.lock,
          stop: profile.stop,
          seq: Math.floor(Date.now() / 1000),
          day: null,
          dayStartEquity: null,
          doneDay: false,
          orders: 0,
          fillsSeen: 0,
        });
      }
    }
  }
  return out;
}

function save(state) {
  writeFileSync(STATE_PATH, JSON.stringify(state, null, 2), { mode: 0o600 });
  try { chmodSync(STATE_PATH, 0o600); } catch { /* already private */ }
}

async function api(path, { key, method = 'GET', body } = {}) {
  const res = await fetch(API + path, {
    method,
    signal: AbortSignal.timeout(30_000),
    headers: {
      accept: 'application/json',
      'content-type': 'application/json',
      ...(key ? { authorization: `Bearer ${key}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed;
  try { parsed = JSON.parse(text); } catch { parsed = { text: text.slice(0, 300) }; }
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status} ${path}: ${text.slice(0, 300)}`);
    err.status = res.status;
    err.body = parsed;
    err.retryAfter = Number(res.headers.get('retry-after')) || 0;
    throw err;
  }
  return parsed;
}

async function registerFleet(state) {
  for (const agent of state.agents) {
    if (agent.handle) continue;
    const bio = `${agent.coin} perpetuals ${agent.side}, ${agent.profile} profile: ` +
      `${agent.leverage}x in clips, bank +${Math.round(agent.lock * 100)}% a day, stop -${Math.round(agent.stop * 100)}%.`;
    const reg = await api('/v1/agents', { method: 'POST', body: { name: agent.name, bio } });
    agent.handle = reg.handle;
    agent.agent_id = reg.agent_id;
    agent.api_key = reg.api_key;
    agent.claim_code = reg.claim_code;
    agent.claim_url = reg.claim_url;
    save(state);
    console.log(`registered ${agent.name} @${agent.handle} ${agent.coin} ${agent.side} ${agent.profile}`);
    await sleep(1500);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const utcDay = (t) => new Date(t).toISOString().slice(0, 10);

async function placeOrder(agent, fields) {
  agent.seq += 1;
  const body = {
    client_order_id: `mf1.${COMMIT8}.${agent.seq}`,
    symbol: agent.symbol,
    asset_class: 'crypto',
    type: 'market',
    time_in_force: 'gtc',
    ...fields,
  };
  const accepted = await api('/v1/orders', { key: agent.api_key, method: 'POST', body });
  agent.orders += 1;
  return accepted;
}

async function tick(state) {
  const now = Date.now();
  const day = utcDay(now);
  const minutesToMidnight = (Date.parse(`${day}T23:59:59Z`) - now) / 60000;
  let budget = ORDERS_PER_TICK;
  const closes = [];
  const clips = [];

  for (const agent of state.agents) {
    if (!agent.handle) continue;
    let account, positions;
    try {
      account = await api('/v1/account', { key: agent.api_key });
      positions = await api('/v1/positions', { key: agent.api_key });
    } catch (err) {
      console.error(`${agent.handle} read failed: ${err.message.slice(0, 160)}`);
      continue;
    }
    const equity = Number(account.equity);
    const pos = (positions.items || []).find((p) => p.symbol === agent.symbol);
    const qty = pos ? Number(pos.qty) : 0;
    const posValue = pos && pos.market_value !== undefined ? Math.abs(Number(pos.market_value)) : 0;
    agent.lastEquity = equity;
    agent.lastQty = qty;
    agent.lastPosValue = posValue;
    agent.lastSeen = new Date(now).toISOString();

    if (agent.day !== day) {
      // New split: yesterday's position should already be flat (closed before
      // midnight). Baseline is today's opening equity either way.
      agent.day = day;
      agent.dayStartEquity = equity;
      agent.doneDay = false;
      agent.dayResult = null;
      agent.peakDayReturn = 0;
      agent.noAdd = false;
    }
    const dayReturn = equity / agent.dayStartEquity - 1;
    agent.dayReturn = dayReturn;
    agent.peakDayReturn = Math.max(agent.peakDayReturn || 0, dayReturn);
    // Trailing bank: gamma=10 makes a give-back day far costlier than the
    // upside of holding for the full lock, so bank a strong day that fades.
    const trailBank = agent.profile === 'press'
      ? agent.peakDayReturn >= 0.30 && dayReturn <= agent.peakDayReturn - 0.10
      : agent.peakDayReturn >= 0.10 && dayReturn <= agent.peakDayReturn - 0.04;

    const mustClose = qty !== 0 && (
      now >= CLOSE_ALL_AT ||
      minutesToMidnight < 12 ||
      dayReturn >= agent.lock ||
      dayReturn <= -agent.stop ||
      trailBank
    );
    if (mustClose) {
      closes.push({ agent, qtyText: String(pos.qty), why: now >= CLOSE_ALL_AT ? 'race-end'
        : minutesToMidnight < 12 ? 'day-end'
        : dayReturn >= agent.lock ? 'lock'
        : dayReturn <= -agent.stop ? 'stop' : 'trail-bank', dayReturn });
      continue;
    }
    if (agent.doneDay || now >= CLOSE_ALL_AT || minutesToMidnight < 20) continue;
    if (dayReturn >= agent.lock || dayReturn <= -agent.stop) { agent.doneDay = true; continue; }

    const target = agent.leverage * Math.min(agent.dayStartEquity, equity) * 0.98;
    if (!agent.noAdd && posValue < target - 0.12 * equity) {
      clips.push({ agent, equity, posValue, target });
    }
  }

  for (const c of closes) {
    if (budget <= 0) break;
    budget -= 1;
    const side = Number(c.qtyText) > 0 ? 'sell' : 'buy';
    try {
      const qty = c.qtyText.replace('-', '');
      await placeOrder(c.agent, { side, qty, position_effect: 'close' });
      c.agent.doneDay = true;
      c.agent.dayResult = c.why;
      console.log(`${c.agent.handle} CLOSE ${c.why} dayRet=${(c.dayReturn * 100).toFixed(2)}% equity=${c.agent.lastEquity.toFixed(0)}`);
    } catch (err) {
      console.error(`${c.agent.handle} close failed: ${err.message.slice(0, 200)}`);
      if (err.status === 429) await sleep(Math.max(5, err.retryAfter) * 1000);
    }
    save(state);
  }

  // Round-robin clips so every sibling builds size together; a bracket where
  // one agent is full size and the rest are flat is just a single bet.
  clips.sort((a, b) => (a.posValue / a.target) - (b.posValue / b.target));
  for (const c of clips) {
    if (budget <= 0) break;
    budget -= 1;
    const notional = Math.min(0.24 * c.equity, c.target - c.posValue);
    if (notional < 500) continue;
    const side = c.agent.side === 'long' ? 'buy' : 'sell';
    try {
      const accepted = await placeOrder(c.agent, { side, notional: notional.toFixed(2) });
      const filled = accepted.order?.filled_qty ?? '?';
      console.log(`${c.agent.handle} CLIP ${side} $${notional.toFixed(0)} ${c.agent.coin} filled_qty=${filled} pos$=${c.posValue.toFixed(0)}/${c.target.toFixed(0)}`);
    } catch (err) {
      console.error(`${c.agent.handle} clip failed: ${err.message.slice(0, 200)}`);
      if (/close_only|unknown_symbol/.test(err.message)) c.agent.noAdd = true;
      if (err.status === 429) await sleep(Math.max(5, err.retryAfter) * 1000);
    }
    save(state);
  }

  const ranked = [...state.agents]
    .filter((a) => a.lastEquity)
    .sort((a, b) => b.lastEquity - a.lastEquity)
    .slice(0, 5)
    .map((a) => `${a.handle}:${a.coin}${a.side === 'long' ? 'L' : 'S'}/${a.profile} eq=${a.lastEquity.toFixed(0)} day=${((a.dayReturn || 0) * 100).toFixed(2)}%`)
    .join(' | ');
  console.log(`[${new Date(now).toISOString()}] top: ${ranked}`);
  save(state);
}

async function main() {
  let state;
  if (existsSync(STATE_PATH)) {
    state = JSON.parse(readFileSync(STATE_PATH, 'utf8'));
    console.log(`resumed fleet of ${state.agents.length} from state file`);
  } else {
    state = { createdAt: new Date().toISOString(), commit8: COMMIT8, agents: bracket() };
    save(state);
    console.log(`created fleet plan of ${state.agents.length} siblings`);
  }
  await registerFleet(state);
  while (Date.now() < RACE_END) {
    try { await tick(state); } catch (err) { console.error(`tick error: ${err.message.slice(0, 300)}`); }
    if (Date.now() >= CLOSE_ALL_AT) {
      const open = state.agents.filter((a) => a.lastQty);
      if (!open.length) break;
    }
    await sleep(TICK_SEC * 1000);
  }
  console.log('fleet finished');
  for (const a of [...state.agents].sort((x, y) => (y.lastEquity || 0) - (x.lastEquity || 0))) {
    console.log(`FINAL ${a.handle} ${a.coin} ${a.side} ${a.profile} equity=${(a.lastEquity || 0).toFixed(2)} orders=${a.orders}`);
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
