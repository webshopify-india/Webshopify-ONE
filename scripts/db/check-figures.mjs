#!/usr/bin/env node
/**
 * Compare the stock figures the database stores with what its ledger adds up to
 * (ISS-050; ADR-017, ADR-020). Read-only. Runs as the owner role
 * (DATABASE_OWNER_URL), so it reads every shop.
 *
 *   node scripts/db/check-figures.mjs
 *
 * Exit 0 when everything agrees, 1 when anything differs (the first few rows are
 * listed), 2 when it could not run.
 *
 * What is compared:
 *   1. an item's on-hand at a location with the sum of its ledger rows;
 *   2. a batch's figure at a location with the sum of the ledger rows that name the batch;
 *   3. what a received transfer line says arrived with what was sent, less what the ledger wrote off for it;
 *   4. a transfer's own rows in the ledger: nothing left over once it is received or cancelled,
 *      and exactly what was sent, taken out, while it is on its way;
 *   5. a counter's bill: what its lines sold with what the ledger took out for it.
 *
 * The figures are written in the same transaction as the ledger row and the
 * application cannot rewrite the ledger, so a difference means code wrote around
 * `InventoryService.post`, or an earlier version ran against a later database
 * (runbook Deployment, "Going back").
 */
import pg from 'pg';

const url = process.env.DATABASE_OWNER_URL;
if (!url) {
  console.error('DATABASE_OWNER_URL is not set (see .env.example)');
  process.exit(2);
}

const CHECKS = [
  {
    name: "every item's on-hand is the sum of its ledger rows",
    sql: `SELECT coalesce(s.location_id, m.location_id) AS location_id, coalesce(s.variant_id, m.variant_id) AS variant_id, s.qty_on_hand AS figure, m.total AS ledger
            FROM inventory.stock_snapshot s
            FULL JOIN (SELECT location_id, variant_id, sum(qty_delta) AS total FROM inventory.stock_movement GROUP BY 1, 2) m USING (location_id, variant_id)
           WHERE coalesce(m.total, 0) IS DISTINCT FROM coalesce(s.qty_on_hand, 0)`,
  },
  {
    name: "every batch's figure is the sum of the ledger rows that name it",
    sql: `SELECT coalesce(b.location_id, m.location_id) AS location_id, coalesce(b.batch_id, m.batch_id) AS batch_id, b.qty_on_hand AS figure, m.total AS ledger
            FROM inventory.batch_stock b
            FULL JOIN (SELECT location_id, batch_id, sum(qty_delta) AS total FROM inventory.stock_movement WHERE batch_id IS NOT NULL GROUP BY 1, 2) m USING (location_id, batch_id)
           WHERE m.total IS DISTINCT FROM b.qty_on_hand`,
  },
  {
    name: 'every received transfer line says what the ledger says arrived',
    sql: `SELECT t.doc_no, l.line_no, l.qty_sent, l.qty_received,
                 coalesce((SELECT sum(m.qty_delta) FROM inventory.stock_movement m WHERE m.ref_type = 'transfer_line' AND m.ref_id = l.id AND m.reason = 'wastage'), 0) AS written_off
            FROM inventory.transfer t JOIN inventory.transfer_line l ON l.transfer_id = t.id
           WHERE t.status = 'received'
             AND (l.qty_received IS NULL
               OR l.qty_received <> l.qty_sent + coalesce((SELECT sum(m.qty_delta) FROM inventory.stock_movement m WHERE m.ref_type = 'transfer_line' AND m.ref_id = l.id AND m.reason = 'wastage'), 0))`,
  },
  {
    name: 'no transfer made stock appear or vanish: what it took out came in or came back, or is still on its way',
    sql: `SELECT t.doc_no, t.status, sum(l.qty_sent) AS sent,
                 coalesce(sum((SELECT sum(m.qty_delta) FROM inventory.stock_movement m WHERE m.ref_type = 'transfer_line' AND m.ref_id = l.id AND m.reason IN ('transfer_out', 'transfer_in'))), 0) AS moved
            FROM inventory.transfer t JOIN inventory.transfer_line l ON l.transfer_id = t.id
           GROUP BY t.id
          HAVING coalesce(sum((SELECT sum(m.qty_delta) FROM inventory.stock_movement m WHERE m.ref_type = 'transfer_line' AND m.ref_id = l.id AND m.reason IN ('transfer_out', 'transfer_in'))), 0)
                 <> CASE WHEN t.status = 'in_transit' THEN -sum(l.qty_sent) ELSE 0 END`,
  },
  {
    name: 'every bill of a counter took its goods out of the stock, once',
    sql: `SELECT b.number, coalesce(l.variant_id, m.variant_id) AS variant_id, l.sold, coalesce(m.taken, 0) AS taken
            FROM (SELECT x.org_id, x.bill_id, x.variant_id, sum(x.qty) AS sold FROM sales.bill_line x JOIN catalogue.variant v ON v.id = x.variant_id JOIN catalogue.product p ON p.id = v.product_id AND p.type = 'goods' GROUP BY 1, 2, 3) l
            FULL JOIN (SELECT org_id, ref_id AS bill_id, variant_id, -sum(qty_delta) AS taken FROM inventory.stock_movement WHERE ref_type = 'bill' GROUP BY 1, 2, 3) m ON m.org_id = l.org_id AND m.bill_id = l.bill_id AND m.variant_id = l.variant_id
            LEFT JOIN sales.bill b ON b.org_id = coalesce(l.org_id, m.org_id) AND b.id = coalesce(l.bill_id, m.bill_id)
           WHERE l.sold IS DISTINCT FROM m.taken`,
  },
];

const client = new pg.Client({ connectionString: url });
let failed = 0;
try {
  await client.connect();
  // Tables of a later migration may not exist yet in a database that is behind: say so instead of failing on SQL.
  const has = async (table) => (await client.query('SELECT to_regclass($1) IS NOT NULL AS there', [table])).rows[0].there;
  for (const check of CHECKS) {
    const needs = ['inventory.batch_stock', 'inventory.transfer_line', 'sales.bill_line'].filter((table) => check.sql.includes(table));
    const missing = [];
    for (const table of needs) if (!(await has(table))) missing.push(table);
    if (missing.length) {
      console.log(`SKIP  ${check.name} (${missing.join(', ')} is not in this database yet)`);
      continue;
    }
    const { rows } = await client.query(check.sql);
    if (rows.length === 0) {
      console.log(`PASS  ${check.name}`);
    } else {
      failed += 1;
      console.log(`FAIL  ${check.name}: ${rows.length} differ`);
      for (const row of rows.slice(0, 5)) console.log(`      ${JSON.stringify(row)}`);
    }
  }
} catch (error) {
  console.error(`Could not compare: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(2);
} finally {
  await client.end().catch(() => undefined);
}
console.log(`\n${CHECKS.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
