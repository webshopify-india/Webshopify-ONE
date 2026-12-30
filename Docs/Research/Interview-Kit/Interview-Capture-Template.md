# Interview Capture Template — field guide

Status: Draft for founder approval · Owner: Founder · Last updated: 2026-12-29 · Source: `Docs/Research/Customer-Interview-Plan.md` §5

`Interview-Capture-Template.csv` holds the header row only. Copy it to a private spreadsheet or to `Docs/Research/Interview-Kit/private/` (ignored by git) before entering data.

## The privacy rule

Filled capture files contain personal data and business details given in confidence. They never enter this public repository, the wiki, GitHub issues or the project board. Names and phone numbers are not entered in the capture sheet at all: keep contact details in a separate private list held by the owner, keyed by `interview_id`. Only aggregated, anonymised findings go into `Docs/Research/Customer-Interview-Report.md`. Interviewees were told this in the consent sentence; keep the promise.

## Fields

| Field | Allowed values | Notes |
| --- | --- | --- |
| `interview_id` | `INT-001` … `INT-050` | Sequential; the only link to the private contact list |
| `interview_date` | `YYYY-MM-DD` | — |
| `interviewer` | initials | Not the full name |
| `town` | `chennai` · `virudhunagar` · `sivakasi` · `madurai` · `other` (name in `notes`) | Towns pending OD-017 |
| `segment` | `maligai_kadai` · `departmental` · `restaurant_cafe` · `hotel_lodge` · `other_retail` · `service` | Quotas: 15 · 10 · 10 · 5 · 5 · 5 |
| `consent_recorded` | `yes` | Interview is not valid without it |
| `staff_count` | integer | Including the owner |
| `counters` | integer | For restaurants record tables, for lodges rooms, and say which in `notes` |
| `bills_per_day` | integer or range `80-120` | — |
| `avg_bill_value_inr` | integer or range | ₹ |
| `gst_status` | `regular` · `composition` · `unregistered` · `unknown` | — |
| `current_billing_method` | `handwritten` · `mobile_app` · `desktop_software` · `none` | — |
| `current_product` | free text | Product name only |
| `annual_spend_inr` | integer | 0 if none |
| `top_pain_1` … `top_pain_3` | verbatim Tamil | Translate for the report, not here |
| `outage_frequency_per_month` | integer | Internet outages as the owner estimates |
| `outage_duration_minutes` | integer | Typical duration |
| `prints_receipts` | `yes` · `no` · `sometimes` | — |
| `printer_model` | free text | Brand and model if visible |
| `receipt_language` | `tamil` · `english` · `both` · `none` | — |
| `packs_loose_goods` | `yes` · `no` | Rice, dal, sweets, snacks |
| `labels_used` | `none` · `handwritten` · `printed` | What is on the label goes in `notes` |
| `gives_credit` | `yes` · `no` | Kadan |
| `credit_customers` | integer or range | — |
| `outstanding_range_inr` | range, e.g. `20000-50000` | ₹ |
| `has_website_or_listing` | `website` · `google_listing` · `both` · `none` | — |
| `online_orders_per_day` | integer or range | WhatsApp and phone orders |
| `would_take_website_orders` | `yes` · `maybe` · `no` | — |
| `hardware_owned` | list separated by `;` | e.g. `pc;scanner_1d;printer_80mm;drawer` |
| `pc_windows_version` | `win10` · `win11` · `other` · `none` · `unknown` | — |
| `pc_ram_gb` | integer or `unknown` | — |
| `internet_type` | `fibre` · `mobile_hotspot` · `dongle` · `none` | — |
| `backup_power` | `inverter` · `ups` · `none` | — |
| `price_too_cheap_inr` | integer | Monthly ₹ at which the owner would doubt the product |
| `price_fair_inr` | integer | Monthly ₹ that feels fair |
| `price_too_expensive_inr` | integer | Monthly ₹ above which they would not consider it |
| `billing_preference` | `monthly` · `yearly` · `either` | — |
| `switch_condition` | verbatim Tamil | What they need to see before switching |
| `pilot_willingness` | `yes` · `maybe` · `no` | — |
| `pilot_condition` | free text | What would make them say yes |
| `referrals_count` | integer | Number of referrals offered; names stay in the private list |
| `notes` | free text | No names or phone numbers |

## Analysis helpers

- Price points: for each segment, sort `price_fair_inr` and `price_too_expensive_inr`; report medians and ranges, not averages alone (plan §6).
- Pains: tally `top_pain_*` by segment after translation; keep the Tamil verbatim for the pitch.
- Outages: distribution of `outage_frequency_per_month` × `outage_duration_minutes` supports or weakens the offline-first requirement.
- Hardware: `hardware_owned`, `printer_model`, `pc_windows_version` feed `Hardware-Compatibility.md` priorities.
