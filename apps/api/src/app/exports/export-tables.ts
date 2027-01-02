/**
 * What an owner takes away (ADR-045): every table that holds something of the shop, but for what is named below with its
 * reason. `exports.e2e` compares this with the database: a new table has to be put into one of the two lists.
 */
export interface ExportTable {
  name: string;
  /** Columns that stay here. */
  omit?: readonly string[];
  /** Rows of the platform that the shop's own rows point at go along. */
  shared?: true;
}

export const EXPORTED: readonly ExportTable[] = [
  { name: 'core.branch' },
  { name: 'core.membership', omit: ['pin_hash', 'pin_failed_attempts', 'pin_locked_until'] },
  { name: 'core.terminal', omit: ['device_public_key'] },
  { name: 'core.setting' },
  { name: 'core.subscription' },
  { name: 'core.payment_intent' },
  { name: 'core.entitlement' },
  { name: 'core.audit_log' },
  { name: 'tax.tax_class', shared: true },
  { name: 'catalogue.unit', shared: true },
  { name: 'catalogue.unit_conversion', shared: true },
  { name: 'catalogue.category' },
  { name: 'catalogue.product' },
  { name: 'catalogue.variant', omit: ['changed_xid'] },
  { name: 'catalogue.barcode' },
  { name: 'catalogue.barcode_scheme' },
  { name: 'inventory.location' },
  { name: 'inventory.batch' },
  { name: 'inventory.stock_snapshot' },
  { name: 'inventory.batch_stock' },
  { name: 'inventory.stock_movement' },
  { name: 'inventory.stock_count' },
  { name: 'inventory.stock_count_line' },
  { name: 'inventory.transfer' },
  { name: 'inventory.transfer_line' },
  { name: 'purchase.supplier' },
  { name: 'purchase.purchase_bill' },
  { name: 'purchase.purchase_line' },
  { name: 'purchase.goods_receipt' },
  { name: 'purchase.purchase_return' },
  { name: 'purchase.purchase_return_line' },
  { name: 'purchase.supplier_payment' },
  { name: 'purchase.supplier_ledger_entry' },
  { name: 'crm.customer', omit: ['changed_xid'] },
  { name: 'crm.kadan_entry' },
  { name: 'sales.bill' },
  { name: 'sales.bill_line' },
  { name: 'sales.bill_payment' },
  { name: 'sales.credit_note' },
  { name: 'sales.credit_line' },
  { name: 'sales.shift' },
  { name: 'sales.cash_move' },
  { name: 'sales.bill_share', omit: ['token_hash'] },
  { name: 'sales.counter_message' },
  { name: 'ledger.expense' },
  { name: 'ledger.move_set_aside' },
  { name: 'sites.site' },
  { name: 'sites.address' },
  { name: 'sites.shop_order', omit: ['token_hash'] },
  { name: 'sites.shop_order_line' },
  { name: 'sites.complaint', omit: ['token_hash'] },
  // The pictures themselves go along as files, named by this id.
  { name: 'sites.picture', omit: ['tiny', 'small', 'large'] },
];

export const NOT_EXPORTED: Readonly<Record<string, string>> = {
  'core.device_session': 'Only hashes of the secrets counters sign in with',
  'core.terminal_registration': 'Only hashes of one-time codes',
  'sites.report': 'What visitors reported to Webshopify India about the website, with the names and numbers they gave in confidence',
  'core.export_ticket': 'Only hashes of the tickets for these downloads; that they were made is in the audit log',
};
