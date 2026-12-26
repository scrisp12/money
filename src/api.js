const all = async (db, sql) => (await db.prepare(sql).all()).results;
const glob = p => p ? new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$', 'i') : null;
const OUT = ['entry_type', 'department', 'category', 'subcategory', 'person', 'note', 'merchant', 'bucket', 'set_account'];
const FILTERS = { merchant_filter: 'merchant', plaid_raw_name: 'raw', clean_description: 'description', account: 'account_id', bank_category: 'bank_category', store_department: 'dept' };
const code = p => !p ? 'NA' : ({ Alexa: 'AL', Stephen: 'ST', Ava: 'AV', Family: 'FA' }[p] || p.slice(0, 2).toUpperCase());

export async function buildLedger(db) {
  const [lines, rules, edits, splits, presets, trx, items] = await Promise.all([
    'SELECT * FROM v_lines', 'SELECT * FROM rules WHERE active=1 ORDER BY priority, rule_id',
    'SELECT * FROM edits ORDER BY edit_id', 'SELECT * FROM splits ORDER BY split_id', 'SELECT * FROM split_presets',
    'SELECT plaid_txn_id id, plaid_raw_name raw, plaid_bank_category cat FROM plaid_trx',
    'SELECT order_line_id id, store_department dept, item_taxable taxable, item_image_url img FROM store_items'
  ].map(s => all(db, s)));
  const byId = a => new Map(a.map(x => [x.id, x]));
  const T = byId(trx), I = byId(items), E = {}, S = {}, P = {};
  edits.forEach(e => ((E[e.ledger_id] ??= { manual: {}, gemini: {} })[e.source === 'gemini' ? 'gemini' : 'manual'][e.field] = e.value));
  splits.forEach(s => (S[s.ledger_id] ??= []).push(s));
  presets.forEach(p => (P[p.preset.toUpperCase()] ??= []).push({ person: p.person, share_pct: p.pct / 100 }));
  const compiled = rules.map(r => ({ r, tests: Object.entries(FILTERS).filter(([k]) => r[k]).map(([k, f]) => [glob(r[k]), f]) }));

  return lines.flatMap(l => {
    const it = I.get(l.ledger_id), bank = T.get(l.ledger_id), isItem = l.line_source.startsWith('store');
    const ctx = { ...l, raw: bank?.raw, bank_category: bank?.cat, dept: it?.dept };
    const hits = compiled.filter(({ r, tests }) =>
      (!r.is_item || r.is_item === (isItem ? 'Y' : 'N')) &&
      (r.amt_min == null || Math.abs(l.amount) >= r.amt_min) && (r.amt_max == null || Math.abs(l.amount) < r.amt_max) &&
      tests.every(([re, f]) => re.test(ctx[f] ?? '')));
    const { manual = {}, gemini = {} } = E[l.ledger_id] || {};
    const v = {}, from = {};
    for (const f of OUT) {
      const rule = hits.find(h => h.r[f]);
      [v[f], from[f]] = manual[f] != null ? [manual[f], 'manual'] : rule ? [rule.r[f], 'rule ' + rule.r.rule_id]
        : gemini[f] ? [gemini[f], 'gemini'] : ['', ''];
    }
    const type = (v.entry_type || (!isItem && l.amount > 0 ? 'refund' : 'expense')).toLowerCase();
    // ledger sign: spending is positive
    const sign = n => type === 'transfer' ? Math.abs(n) : type === 'income' ? n : -n;
    const trusted = ['transfer', 'income'].includes(type) || (from.category && from.person && from.category !== 'gemini' && from.person !== 'gemini');
    const reviewed = manual.reviewed || (trusted && hits.some(h => h.r.auto_review) ? 'Y' : 'N');
    const parts = S[l.ledger_id] || P[v.person.toUpperCase()] || [{ person: v.person, share_pct: 1 }];
    const total = sign(l.amount), used = new Set();
    let left = total;
    return parts.map((p, i) => {
      const cents = i === parts.length - 1 ? left : Math.round(total * p.share_pct);
      left -= cents;
      const share = total ? cents / total : 1;
      let id = `${l.ledger_id}-${code(p.person)}`;
      if (used.has(id)) id += i;
      used.add(id);
      return {
        ledger_item_id: id, ledger_base_id: l.ledger_id, ledger_trx_id: l.ledger_txn_id, date: l.date,
        merchant: v.merchant || l.merchant, account_id: v.set_account || l.account_id, entry_type: type,
        department: p.department || v.department, category: p.category || v.category, subcategory: p.subcategory || v.subcategory,
        person: p.person, notes: v.note, project: manual.project || '', description: l.description,
        present_from: manual.present_from || '', present_to: manual.present_to || '',
        subtotal: Math.round(sign(l.subtotal) * share) / 100, adj_subtotal: Math.round(sign(l.subtotal) * share) / 100,
        tax: Math.round(sign(l.tax) * share) / 100, amount: cents / 100, 'item_taxable_y/n': it?.taxable ? 'Y' : 'N',
        image_url: it?.img || '', source_order_line_id: isItem ? l.ledger_id : '', 'reviewed_y/n': reviewed,
        bucket: type === 'income' ? 'income' : type === 'transfer' ? 'bank' : isItem ? 'items' : (v.bucket || 'merchants').toLowerCase(),
        matched: isItem ? 'y' : v.bucket?.toLowerCase() === 'items' ? 'n' : '', sources: from
      };
    });
  });
}

// One pass for any number of line saves: validate in memory, then write in a single transaction.
async function save(db, list) {
  const ledger = await buildLedger(db), edits = [], splits = [], clear = [], failed = [];
  const itemized = new Set((await all(db, 'SELECT ledger_id FROM splits WHERE category IS NOT NULL OR department IS NOT NULL')).map(r => r.ledger_id));
  for (const b of list) {
    try {
      const rows = ledger.filter(r => r.ledger_base_id === b.base);
      if (!rows.length) throw new Error('line not found');
      if (itemized.has(b.base) && (b.parts || b.category !== undefined)) throw new Error('itemized line: editing not ported yet');
      const set = (field, value) => value !== undefined && edits.push({ ledger_id: b.base, field, value });
      if (b.parts?.length) {
        const total = rows.reduce((a, r) => a + r.amount, 0), sum = b.parts.reduce((a, p) => a + Number(p.amount), 0);
        if (Math.abs(total - sum) > 0.011) throw new Error(`parts add to ${sum.toFixed(2)}, line is ${total.toFixed(2)}`);
        clear.push(b.base);
        set('person', b.parts.length === 1 ? b.parts[0].person : '');
        if (b.parts.length > 1) b.parts.forEach(p => splits.push({ ledger_id: b.base, person: p.person, share_pct: sum ? p.amount / sum : 1 / b.parts.length }));
      }
      if (b.category !== undefined) { set('department', b.department || ''); set('category', b.category); set('subcategory', b.subcategory || ''); }
      set('note', b.note); set('project', b.project); set('entry_type', b.entry_type || undefined);
      set('merchant', b.merchant?.trim() || undefined); set('reviewed', b.reviewed || undefined);
      set('present_from', b.present_from); set('present_to', b.present_to);
    } catch (e) { failed.push({ base: b.base, error: e.message }); }
  }
  const j = (sql, v) => db.prepare(sql).bind(JSON.stringify(v));
  await db.batch([
    j('DELETE FROM splits WHERE ledger_id IN (SELECT value FROM json_each(?1))', clear),
    j("INSERT INTO splits(ledger_id,person,share_pct) SELECT value->>'ledger_id', value->>'person', value->>'share_pct' FROM json_each(?1)", splits),
    j("INSERT INTO edits(ledger_id,field,value) SELECT value->>'ledger_id', value->>'field', value->>'value' FROM json_each(?1)", edits)
  ]);
  return { saved: list.length - failed.length, failed };
}
const one = async (db, b) => {
  const r = await save(db, [b]);
  if (r.failed.length) throw new Error(r.failed[0].error);
  return {};
};

export const ACTIONS = {
  bootstrap: async (db, b) => ({
    ledger: (await buildLedger(db)).filter(r => r.date >= (b.since || '1900') || r['reviewed_y/n'] !== 'Y'),
    merchants: await all(db, 'SELECT * FROM merchants'), categories: await all(db, 'SELECT * FROM categories'),
    projects: await all(db, 'SELECT project_id, project_name AS name FROM projects'),
    balances: (await all(db, 'SELECT * FROM plaid_accounts')).map(a => ({ ...a,
      current: a.current / 100, available: a.available == null ? '' : a.available / 100, limit: a.credit_limit == null ? '' : a.credit_limit / 100 })),
    people: [], budgets: [], settings: [], wallet: [], walletHist: [], reserve: [], walletSettings: [], bank: [], sitems: [], built: 0, note: ''
  }),
  saveItems: (db, b) => save(db, b.items),
  setCategory: (db, b) => one(db, b),
  setSplit: (db, b) => one(db, { base: b.base, parts: b.parts }),
  review: (db, b) => save(db, b.bases.map(base => ({ base, reviewed: b.value }))),
  addProject: async (db, b) => {
    const name = String(b.name || '').trim();
    if (!name) throw new Error('empty name');
    if (await db.prepare('SELECT 1 FROM projects WHERE lower(project_name)=lower(?1)').bind(name).first()) return { existed: true };
    await db.prepare('INSERT INTO projects(project_id,project_name) VALUES(?1,?2)').bind('PR-' + crypto.randomUUID().slice(0, 8), name).run();
    return {};
  },
  addRule: async (db, { rule }) => {
    const map = { merchant: 'merchant_filter', raw_name: 'plaid_raw_name', 'item_y/n': 'is_item' };
    const ok = ['clean_description', 'account', 'bank_category', 'store_department', 'entry_type', 'department', 'category', 'subcategory', 'person', 'note', 'bucket'];
    const e = Object.entries(rule).map(([k, v]) => [map[k] || k, v]).filter(([k, v]) => v && (ok.includes(k) || Object.values(map).includes(k)));
    if (!e.length) throw new Error('empty rule');
    const filters = e.filter(([k]) => k in FILTERS || k === 'is_item').length;
    if (!filters) throw new Error('rule needs a filter');
    e.push(['priority', 500 - 10 * filters]);
    await db.prepare(`INSERT INTO rules(${e.map(x => x[0])}) VALUES(${e.map(() => '?')})`).bind(...e.map(x => x[1])).run();
    return {};
  },
  setLogo: async (db, b) => {
    await db.prepare('INSERT INTO merchants(merchant,logo_url) VALUES(?1,?2) ON CONFLICT(merchant) DO UPDATE SET logo_url=?2')
      .bind(b.merchant, b.url || '').run();
    return { url: b.url || '', merchants: [b.merchant] };
  }
};
