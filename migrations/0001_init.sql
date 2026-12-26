-- Money is INTEGER cents. Negative = money out. Dates are 'YYYY-MM-DD'.
-- ===== raw: only what the source sent =====
CREATE TABLE plaid_items(item_id TEXT PRIMARY KEY, institution TEXT, token_secret TEXT NOT NULL,
  cursor TEXT, last_sync TEXT, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE plaid_accounts(plaid_account_id TEXT PRIMARY KEY, item_id TEXT, name TEXT, mask TEXT, type TEXT, subtype TEXT,
  current INTEGER, available INTEGER, credit_limit INTEGER, as_of TEXT);
CREATE TABLE plaid_trx(plaid_txn_id TEXT PRIMARY KEY, plaid_account_id TEXT NOT NULL, plaid_date TEXT NOT NULL,
  amount INTEGER NOT NULL, plaid_trx_type TEXT, plaid_payment_channel TEXT, plaid_raw_name TEXT, plaid_merchant_name TEXT,
  plaid_bank_category TEXT, plaid_bank_category_detailed TEXT, pending INTEGER NOT NULL DEFAULT 0, pending_txn_id TEXT,
  removed INTEGER NOT NULL DEFAULT 0, imported_at TEXT NOT NULL);
CREATE TABLE store_orders(order_key TEXT PRIMARY KEY /* merchant:order_id */, merchant TEXT NOT NULL, order_id TEXT NOT NULL,
  order_date TEXT, order_subtotal INTEGER, order_tax INTEGER, order_total INTEGER, imported_at TEXT);
CREATE TABLE store_items(order_line_id TEXT PRIMARY KEY, order_key TEXT NOT NULL, store_item_id TEXT, raw_description TEXT,
  clean_description TEXT, store_department TEXT, item_qty REAL, item_unit_price INTEGER, item_subtotal INTEGER,
  item_discount INTEGER DEFAULT 0, item_taxable INTEGER DEFAULT 0, item_url TEXT, item_image_url TEXT, imported_at TEXT);
CREATE TABLE manual_trx(manual_id TEXT PRIMARY KEY, account_id TEXT, date TEXT, merchant TEXT, amount INTEGER, description TEXT);

-- ===== keys =====
CREATE TABLE accounts(account_id TEXT PRIMARY KEY, account_name TEXT, institution TEXT, last4 TEXT, type TEXT,
  plaid_account_id TEXT UNIQUE, scheme_id TEXT, status TEXT DEFAULT 'active');
CREATE TABLE merchants(merchant TEXT PRIMARY KEY, logo_url TEXT);
CREATE TABLE categories(department TEXT, category TEXT, subcategory TEXT NOT NULL DEFAULT '', PRIMARY KEY(category, subcategory));
CREATE TABLE projects(project_id TEXT PRIMARY KEY, project_type TEXT, project_name TEXT);

-- ===== your decisions =====
CREATE TABLE tenders(ledger_txn_id TEXT NOT NULL, txn_source TEXT NOT NULL CHECK(txn_source IN('plaid','store','gift')),
  txn_source_id TEXT NOT NULL, amount INTEGER, PRIMARY KEY(txn_source, txn_source_id, ledger_txn_id));
CREATE TABLE rules(rule_id INTEGER PRIMARY KEY, priority INTEGER DEFAULT 500, active INTEGER DEFAULT 1,
  plaid_raw_name TEXT, clean_description TEXT, account TEXT, amt_min INTEGER, amt_max INTEGER, bank_category TEXT,
  store_department TEXT, merchant_filter TEXT, is_item TEXT,
  bucket TEXT, source TEXT, set_account TEXT, merchant TEXT, entry_type TEXT, department TEXT, category TEXT,
  subcategory TEXT, person TEXT, note TEXT, auto_review INTEGER DEFAULT 0);
CREATE TABLE splits(split_id INTEGER PRIMARY KEY, ledger_id TEXT NOT NULL, person TEXT, share_pct REAL NOT NULL,
  department TEXT, category TEXT, subcategory TEXT);
CREATE TABLE edits(edit_id INTEGER PRIMARY KEY, ledger_id TEXT NOT NULL, field TEXT NOT NULL, value TEXT,
  source TEXT NOT NULL DEFAULT 'manual', created_at TEXT NOT NULL DEFAULT (datetime('now')));

CREATE INDEX i_trx_date ON plaid_trx(plaid_date);
CREATE INDEX i_items_order ON store_items(order_key);
CREATE INDEX i_tenders_txn ON tenders(ledger_txn_id, txn_source);
CREATE INDEX i_edits ON edits(ledger_id);
CREATE INDEX i_splits ON splits(ledger_id);

-- ===== base ledger lines: unmatched bank trx + store items + manual. Rules/splits/edits layer on top. =====
CREATE VIEW v_lines AS
WITH m AS (
  SELECT DISTINCT t.ledger_txn_id, o.* FROM tenders t JOIN store_orders o ON t.txn_source='store' AND t.txn_source_id=o.order_key
  WHERE EXISTS(SELECT 1 FROM store_items i WHERE i.order_key=o.order_key)
    -- only swap in items once charges + gift cards cover the order(s), so split shipments never double count
    AND (SELECT SUM(ABS(p.amount)) FROM tenders p WHERE p.ledger_txn_id=t.ledger_txn_id AND p.txn_source IN('plaid','gift'))
      >= (SELECT SUM(o2.order_total) FROM tenders t2 JOIN store_orders o2 ON t2.txn_source='store' AND t2.txn_source_id=o2.order_key
          WHERE t2.ledger_txn_id=t.ledger_txn_id) - 3
), net AS (
  SELECT i.*, COALESCE(item_subtotal,0)-COALESCE(item_discount,0) AS net FROM store_items i
), items AS (
  SELECT m.ledger_txn_id, m.order_key, m.merchant, m.order_date, n.order_line_id, n.raw_description, n.clean_description, n.net,
    CASE WHEN n.item_taxable=1 THEN COALESCE(CAST(ROUND(1.0*m.order_tax*n.net/NULLIF(
      (SELECT SUM(x.net) FROM net x WHERE x.order_key=m.order_key AND x.item_taxable=1),0)) AS INTEGER),0) ELSE 0 END AS tax
  FROM m JOIN net n ON n.order_key=m.order_key
), acct AS (
  SELECT p.ledger_txn_id, MIN(a.account_id) AS account_id FROM tenders p
  JOIN plaid_trx x ON p.txn_source='plaid' AND x.plaid_txn_id=p.txn_source_id
  JOIN accounts a ON a.plaid_account_id=x.plaid_account_id GROUP BY p.ledger_txn_id
)
SELECT p.plaid_txn_id AS ledger_id, COALESCE(t.ledger_txn_id,p.plaid_txn_id) AS ledger_txn_id, 'plaid' AS line_source,
  p.plaid_date AS date, a.account_id, COALESCE(p.plaid_merchant_name,p.plaid_raw_name) AS merchant,
  p.plaid_raw_name AS description, p.amount AS subtotal, 0 AS tax, p.amount AS amount
FROM plaid_trx p
LEFT JOIN tenders t ON t.txn_source='plaid' AND t.txn_source_id=p.plaid_txn_id
LEFT JOIN accounts a ON a.plaid_account_id=p.plaid_account_id
WHERE p.pending=0 AND p.removed=0 AND NOT EXISTS(SELECT 1 FROM m WHERE m.ledger_txn_id=t.ledger_txn_id)
UNION ALL
SELECT i.order_line_id, i.ledger_txn_id, 'store_item', i.order_date, c.account_id, i.merchant,
  COALESCE(i.clean_description,i.raw_description), -i.net, -i.tax, -(i.net+i.tax)
FROM items i LEFT JOIN acct c USING(ledger_txn_id)
UNION ALL  -- fees, shipping, rounding, so every order ties to its total
SELECT m.order_key||'#fees', m.ledger_txn_id, 'store_fee', m.order_date, c.account_id, m.merchant, 'Fees, shipping, rounding',
  -r.rem, 0, -r.rem
FROM m JOIN (SELECT m2.order_key, m2.order_total-(SELECT SUM(net+tax) FROM items i WHERE i.order_key=m2.order_key) AS rem FROM m m2) r
  ON r.order_key=m.order_key LEFT JOIN acct c ON c.ledger_txn_id=m.ledger_txn_id
WHERE r.rem<>0
UNION ALL
SELECT 'manual:'||manual_id, 'manual:'||manual_id, 'manual', date, account_id, merchant, description, amount, 0, amount FROM manual_trx;
