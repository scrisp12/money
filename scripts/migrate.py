"""Sheet tabs exported as CSV into ./csv/<tab>.csv  ->  seed.sql.   Run: python3 migrate.py"""
import csv, os, datetime
from collections import defaultdict

def read(tab):
    p = f'csv/{tab}.csv'
    if not os.path.exists(p):
        print('skipped, no file:', p); return []
    with open(p, encoding='utf-8-sig') as f:
        return [r for r in csv.DictReader(f) if any(r.values())]

def cents(v):
    s = str(v or '').replace('$', '').replace(',', '').strip()
    if s.startswith('(') and s.endswith(')'): s = '-' + s[1:-1]
    return round(float(s) * 100) if s else None

def day(v):
    s = str(v or '').strip().split(' ')[0].split('T')[0]
    if '/' in s: return datetime.datetime.strptime(s, '%m/%d/%Y').strftime('%Y-%m-%d')
    return s or None

def q(v):
    if v is None or v == '': return 'NULL'
    if isinstance(v, (int, float)): return str(v)
    return "'" + str(v).replace("'", "''") + "'"

out = []
def ins(table, **row):
    out.append(f"INSERT OR REPLACE INTO {table} ({','.join(row)}) VALUES ({','.join(map(q, row.values()))});")
yes = lambda v: 1 if str(v).strip().upper() in ('Y', 'TRUE', '1') else 0

for r in read('plaid_items'):   # cursor left blank on purpose: first sync re-pulls and fills the new columns
    ins('plaid_items', item_id=r['item_id'], institution=r.get('institution'), token_secret=r['token_env'],
        active=0 if r.get('active_y/n', '').upper() == 'N' else 1)
to_plaid = {r['account_id']: r['plaid_account_id'] for r in read('plaid_accounts') if r.get('plaid_account_id')}
for r in read('account_master'):
    ins('accounts', account_id=r['account_id'], account_name=r.get('account_name') or r.get('name'),
        institution=r.get('institution'), last4=r.get('last4'), type=r.get('type'),
        plaid_account_id=to_plaid.get(r['account_id']), status=r.get('status') or 'active')
for r in read('bank_trx'):
    if r.get('data_source') != 'plaid': continue
    a = r['account_id']
    ins('plaid_trx', plaid_txn_id=r['bank_id'], plaid_account_id=to_plaid.get(a, a.replace('UNMAPPED-', '')),
        plaid_date=day(r['date']), amount=cents(r['amount']), plaid_trx_type=r.get('bank_txn_type'),
        plaid_raw_name=r.get('raw_name'), plaid_merchant_name=r.get('bank_merchant'),
        plaid_bank_category=r.get('bank_category'), pending=yes(r.get('pending_y/n')),
        removed=yes(r.get('removed_y/n')), imported_at=r.get('imported_at') or 'migrated')

items = read('store_items')
keys = {}
for o in read('store_orders'):
    k = keys[o['order_id']] = f"{o['merchant']}:{o['order_id']}"
    taxable = sum((cents(i.get('item_subtotal')) or 0) - (cents(i.get('item_discount')) or 0)
                  for i in items if i['order_id'] == o['order_id'] and yes(i.get('item_taxable_y/n')))
    tax = cents(o.get('order_tax'))
    if tax is None: tax = round(taxable * float(o.get('order_taxrate') or 0))
    ins('store_orders', order_key=k, merchant=o['merchant'], order_id=o['order_id'], order_date=day(o['order_date']),
        order_subtotal=cents(o.get('order_subtotal')), order_tax=tax, order_total=cents(o['order_total']),
        imported_at=o.get('imported_at'))
for i in items:
    if i['order_id'] not in keys: continue
    sub = cents(i.get('item_subtotal'))
    if sub is None: sub = round(float(i.get('item_qty') or 0) * (cents(i.get('item_unit_price')) or 0))
    ins('store_items', order_line_id=i['order_line_id'], order_key=keys[i['order_id']], store_item_id=i.get('store_item_id'),
        raw_description=i.get('raw_description'), clean_description=i.get('clean_description'),
        store_department=i.get('store_department'), item_qty=float(i.get('item_qty') or 1),
        item_unit_price=cents(i.get('item_unit_price')), item_subtotal=sub, item_discount=cents(i.get('item_discount')) or 0,
        item_taxable=yes(i.get('item_taxable_y/n')), item_image_url=i.get('item_image_url'), imported_at=i.get('imported_at'))

# tenders from trx_matches. An order paid in several charges gets ONE ledger_txn_id.
matches = read('trx_matches')
first, alias = {}, {}
for m in matches:
    if m['source_type'] in ('order', 'order_part'):
        t = first.setdefault(m['source_id'], m['ledger_trx_id'])
        if t != m['ledger_trx_id']: alias[m['ledger_trx_id']] = t
with_order = set(first.values())
for m in matches:
    t = alias.get(m['ledger_trx_id'], m['ledger_trx_id'])
    if t not in with_order: continue
    kind = {'bank': 'plaid', 'order': 'store', 'order_part': 'store', 'gift': 'gift'}.get(m['source_type'])
    sid = keys.get(m['source_id']) if kind == 'store' else m['source_id']
    if not kind or not sid: continue
    amt = cents(m.get('amount'))
    ins('tenders', ledger_txn_id=t, txn_source=kind, txn_source_id=sid, amount=amt)

# your reviewed/edited work, taken from the ledger tab
overrides = read('overrides')
src = lambda o: o.get('created_by') or o.get('source')
touched = {o['target_id'] for o in overrides if src(o) != 'n8n'}
groups, new_id = defaultdict(list), {}
for r in read('ledger'):
    base = r.get('ledger_base_id') or r['ledger_item_id']
    line, bank = r.get('source_order_line_id'), r.get('source_bank_id')
    if line:
        lid = f"{keys.get(line[:-5], line[:-5])}#fees" if line.endswith('#fees') else line
    elif bank:
        lid = bank
    else:
        lid = 'manual:' + base
        ins('manual_trx', manual_id=base, account_id=r.get('account_id'), date=day(r['date']), merchant=r.get('merchant'),
            amount=sum(cents(x['amount']) or 0 for x in read('ledger') if (x.get('ledger_base_id') or x['ledger_item_id']) == base),
            description=r.get('description'))
    new_id[base] = lid
    groups[lid].append(r)
for lid, rows in groups.items():
    reviewed = any(yes(r.get('reviewed_y/n')) for r in rows)
    if not reviewed and not any((r.get('ledger_base_id') or r['ledger_item_id']) in touched for r in rows):
        continue   # rules will redo these
    fields = ['merchant', 'notes', 'entry_type', 'project']
    if len(rows) == 1: fields += ['department', 'category', 'subcategory', 'person']
    for f in fields:
        if rows[0].get(f):
            ins('edits', ledger_id=lid, field='note' if f == 'notes' else f, value=rows[0][f], source='migrated')
    if reviewed: ins('edits', ledger_id=lid, field='reviewed', value='Y', source='migrated')
    total = sum(cents(r['amount']) or 0 for r in rows)
    if len(rows) > 1 and total:
        for r in rows:
            ins('splits', ledger_id=lid, person=r.get('person'), share_pct=(cents(r['amount']) or 0) / total,
                department=r.get('department'), category=r.get('category'), subcategory=r.get('subcategory'))
for o in overrides:   # Gemini answers, so you don't pay to ask again
    if src(o) == 'n8n' and o['target_id'] in new_id and not o['field'].startswith('n8n_'):
        ins('edits', ledger_id=new_id[o['target_id']], field=o['field'], value=o.get('new_value') or o.get('value'), source='gemini')

for r in read('rules'):
    g = lambda k: r.get(k) or None
    ins('rules', priority=int(float(r.get('priority') or 500)), active=0 if str(r.get('active')).upper() in ('N', 'FALSE', '0') else 1,
        plaid_raw_name=g('raw_name'), clean_description=g('clean_description'), account=g('account'),
        amt_min=cents(r.get('amt_min')), amt_max=cents(r.get('amt_max')), bank_category=g('bank_category'),
        store_department=g('store_department'), merchant_filter=g('merchant'), is_item=g('item_y/n'), bucket=g('bucket'),
        entry_type=g('entry_type'), department=g('department'), category=g('category'), subcategory=g('subcategory'),
        person=g('person'), note=g('note'), auto_review=yes(r.get('reviewed_y/n')))
for r in read('category_master'):
    ins('categories', department=r.get('department') or r.get('section'), category=r['category'], subcategory=r.get('subcategory') or '')
    if not r.get('subcategory'): out[-1] = out[-1].replace(",NULL);", ",'');")
for r in read('merchant_logos'):
    if r.get('logo_url'): ins('merchants', merchant=r['lookup_name'], logo_url=r['logo_url'])

open('seed.sql', 'w').write('\n'.join(out) + '\n')
print(len(out), 'statements written to seed.sql')
