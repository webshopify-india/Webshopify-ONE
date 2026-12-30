# ADR-010 — Catalogue model as documented; GST schedule as effective-dated platform data

Status: Accepted (WSO-025, 2026-12-29); reviewed at G08 and when the HSN master is sourced · Date: 2026-12-29 · Deciders: Founder

## Context

M06 starts with the catalogue. `Docs/Architecture/Database-Design.md` already fixes the tables (`product`, `variant`, `barcode`, `unit`, `unit_conversion`, `tax_class`, `tax_rate`, `hsn_reference`) and the rule that tax rates are never hard-coded. The verified facts are the current GST slabs (5%, 18%, 40% from 2025-09-22, RC-032) and the HSN digit rule by turnover (RC-031). The GST introduction date for the older rows is not in the verification log.

## Decision

1. **Tables follow Database-Design unchanged**, in two schemas: `tax` (classes and rates) and `catalogue` (units, conversions, categories, products, variants, barcodes). Prices are `numeric(12,2)` rupees, quantities `numeric(14,3)`, every product has at least one variant, barcodes are unique per organisation.
2. **The GST schedule is platform data with effective dates.** `tax.tax_class` rows with `org_id IS NULL` (NIL, EXEMPT, GST0_25, GST3, GST5, GST12, GST18, GST28, GST40) and `tax.tax_rate` rows with inclusive `effective_from`/`effective_to`; 12% and 28% end on 2025-09-21, 40% starts on 2025-09-22 (RC-032). The start date of the older rows is written as 2017-07-01 and marked `[UNVERIFIED]` in the migration: only a bill dated before 2025-09-22 would depend on it, and the product issues none. The rate on a date is resolved by `@webshopify-one/tax` (`rateOn`), the same code the POS will use offline.
3. **Shops may add their own classes and units** next to the platform ones (nullable `org_id`, Multi-Tenant-Architecture §platform rows); platform rows change only by migration, with the source cited in `tax_rate.source`.
4. **HSN is validated, not looked up, for now**: 4, 6 or 8 digits on the product; the digits an invoice must print follow the turnover rule (`hsnDigitsForTurnover`). `hsn_reference` waits for a verified HSN master with a licence that allows redistribution; until then the shop types the code (most goods a maligai kadai sells need a handful of codes).
5. **Import is validate-then-commit.** One validator (`@webshopify-one/catalogue`) runs in the browser for the preview and in the API for the truth; a commit writes everything in one transaction or nothing; rows match existing items by SKU, else by barcode, so a corrected re-import updates rather than duplicates (AC-INV-008). Batches of at most 2,000 rows per request; the browser sends 500 at a time.
6. **Search** uses trigram indexes on the English name (lower-cased) and the Tamil name plus exact barcode and SKU prefix, enough for the admin and the first POS search; the full-text `tsvector` columns from Database-Design come with the POS search work when measured.

## Consequences

- Billing (M07) resolves `product.tax_class_id` → rate on the bill date; a rate change is a new `tax_rate` row, never an edit of the product.
- Audit: product creation and every price change produce audit rows (`product:create`, `product:update`, `variant:price`); an import produces one summary row plus price rows for changed prices.
- Open: the HSN master source; weight-embedded and in-store barcode schemes (AC-INV-003) in the labels slice; variants with attributes (size, colour) are stored but the admin edits only the default variant until the apparel template arrives.
