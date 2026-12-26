import { ACTIONS } from './api.js';

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(syncAll(env).then(r => console.log(JSON.stringify(r))));
  },
  async fetch(req, env) {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
    const reply = o => Response.json(o, { headers: cors });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method === 'GET') return reply({ ok: true, service: 'finance api' });
    try {
      const b = await req.json();
      if (!env.APP_KEY || b.key !== env.APP_KEY) throw new Error('bad key');
      if (b.action === 'plaidSync') return reply({ ok: true, ...(await syncAll(env)) });
      if (!Object.hasOwn(ACTIONS, b.action)) throw new Error('unknown action: ' + b.action);
      return reply({ ok: true, ...(await ACTIONS[b.action](env.DB, b)) });
    } catch (e) {
      return reply({ ok: false, error: e.message });
    }
  }
};

async function plaid(env, path, body) {
  const res = await fetch('https://production.plaid.com' + path, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ client_id: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, ...body })
  });
  const j = await res.json();
  if (!res.ok) throw Object.assign(new Error(`${j.error_code}: ${j.error_message}`), { code: j.error_code });
  return j;
}

async function pull(env, token, start) {
  for (let attempt = 1; ; attempt++) {
    const out = { changed: [], removed: [], accounts: [], cursor: start };
    try {
      let more = true;
      while (more) {
        const x = await plaid(env, '/transactions/sync',
          { access_token: token, count: 500, ...(out.cursor && { cursor: out.cursor }) });
        out.changed.push(...x.added, ...x.modified);
        out.removed.push(...x.removed.map(r => r.transaction_id));
        out.accounts = x.accounts ?? out.accounts;
        out.cursor = x.next_cursor; more = x.has_more;
      }
      return out;
    } catch (e) {
      if (attempt === 3 || e.code !== 'TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION') throw e;
    }
  }
}

const cents = n => (n == null ? null : Math.round(n * 100));
const chunks = (a, n = 200) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
// Upsert a whole array with one statement (keeps well under D1's query and parameter limits)
function upsert(db, table, key, rows, keep = []) {
  const cols = Object.keys(rows[0]);
  const set = cols.filter(c => c !== key && !keep.includes(c)).map(c => `${c}=excluded.${c}`);
  return db.prepare(`INSERT INTO ${table} (${cols}) SELECT ${cols.map(c => `value->>'${c}'`)} FROM json_each(?1)
    WHERE true ON CONFLICT(${key}) DO UPDATE SET ${set}`).bind(JSON.stringify(rows));
}

async function syncAll(env) {
  const { results: items } = await env.DB.prepare('SELECT * FROM plaid_items WHERE active=1').all();
  const summary = {};
  for (const item of items) {
    try {
      const token = env[item.token_secret];
      if (!token) throw new Error('missing secret ' + item.token_secret);
      const d = await pull(env, token, item.cursor);
      const now = new Date().toISOString();
      const trx = d.changed.map(t => ({
        plaid_txn_id: t.transaction_id, plaid_account_id: t.account_id, plaid_date: t.date,
        amount: cents(-t.amount), plaid_trx_type: t.amount > 0 ? 'DEBIT' : 'CREDIT',
        plaid_payment_channel: t.payment_channel, plaid_raw_name: t.name, plaid_merchant_name: t.merchant_name,
        plaid_bank_category: t.personal_finance_category?.primary,
        plaid_bank_category_detailed: t.personal_finance_category?.detailed,
        pending: t.pending ? 1 : 0, pending_txn_id: t.pending_transaction_id, removed: 0, imported_at: now
      }));
      const accts = d.accounts.map(a => ({
        plaid_account_id: a.account_id, item_id: item.item_id, name: a.official_name || a.name, mask: a.mask,
        type: a.type, subtype: a.subtype, current: cents(a.balances.current),
        available: cents(a.balances.available), credit_limit: cents(a.balances.limit), as_of: now
      }));
      const stmts = chunks(trx).map(c => upsert(env.DB, 'plaid_trx', 'plaid_txn_id', c, ['imported_at']));
      if (accts.length) stmts.push(upsert(env.DB, 'plaid_accounts', 'plaid_account_id', accts));
      if (d.removed.length) stmts.push(env.DB.prepare(
        'UPDATE plaid_trx SET removed=1 WHERE plaid_txn_id IN (SELECT value FROM json_each(?1))').bind(JSON.stringify(d.removed)));
      stmts.push(env.DB.prepare('UPDATE plaid_items SET cursor=?1, last_sync=?2 WHERE item_id=?3').bind(d.cursor, now, item.item_id));
      await env.DB.batch(stmts); // one transaction: cursor only moves if the rows save
      summary[item.institution] = { changed: trx.length, removed: d.removed.length };
    } catch (e) {
      summary[item.institution] = { error: e.message };
    }
  }
  return summary;
}
