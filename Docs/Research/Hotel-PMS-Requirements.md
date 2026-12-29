# Hotel PMS Requirements

Status: Draft v0 (hypotheses; interview evidence pending G02; frozen before M14) · Owner: Founder · Last updated: 2026-12-29 · Release: R3 (GA label 01012029)

Requirements are numbered `REQ-HTL-NNN`. Sources: `Export`, `Law` (verified in `Compliance-Requirements.md` §5 and §1.8), `Integration` (verified in `Integration-Landscape.md`), `Interview`.

## 1. Segments

| Segment | Shape | Distinct needs |
| --- | --- | --- |
| Lodge and budget hotel (10–40 rooms) | Walk-ins, cash and UPI, a register, often a mess or restaurant | Fast check-in, ID capture, room-wise billing, restaurant posting |
| Homestay and resort | Advance bookings, seasonal rates, direct website bookings | Booking engine, rates by season, guest communication |
| Business hotel (40+ rooms) | OTAs, corporate guests, GST invoices with GSTIN | Channel manager, folio detail, reports |

## 2. Front desk

| ID | Requirement | Priority | Source |
| --- | --- | --- | --- |
| REQ-HTL-001 | Check-in, check-out, walk-ins, early and late handling, room moves | P0 | Export |
| REQ-HTL-002 | Guest records with configurable ID capture; store ID type and number by default, scans only when enabled; retention rules | P0 | Export, Law |
| REQ-HTL-003 | Foreign guests including OCI cardholders: capture passport and visa particulars on arrival; produce Form III data for the FRRO portal within 24 hours of arrival and departure; keep records electronically for at least one year | P0 | Law |
| REQ-HTL-004 | Domestic guest register following common practice, configurable per State; Tamil Nadu rule to be confirmed | P1 | Law (unverified) |
| REQ-HTL-005 | Housekeeping status (clean, dirty, inspected, out of order) and maintenance notes | P1 | Export |

## 3. Rooms, rates and reservations

| ID | Requirement | Priority | Source |
| --- | --- | --- | --- |
| REQ-HTL-006 | Room types, rooms, availability calendar | P0 | Export |
| REQ-HTL-007 | Rates by season, day of week and room type; extra bed and meal plans | P0 | Export |
| REQ-HTL-008 | GST on accommodation by tariff: 5% without input tax credit up to ₹7,500 per unit per day, 18% above, with effective dates | P0 | Law |
| REQ-HTL-009 | Reservations with advances, cancellations and no-shows | P0 | Export |
| REQ-HTL-010 | Direct booking engine on the property's website with UPI and card payment | P0 | Export |

## 4. Billing and folios

| ID | Requirement | Priority | Source |
| --- | --- | --- | --- |
| REQ-HTL-011 | Folio per stay with room rent, food, laundry and other charges; split and group folios | P0 | Export |
| REQ-HTL-012 | Restaurant bills posted to rooms from the restaurant POS | P0 | Export |
| REQ-HTL-013 | GST invoices with guest GSTIN for business travellers; same numbering and document rules as retail | P0 | Law |
| REQ-HTL-014 | Settlement by cash, UPI, card, company account | P0 | Export |

## 5. Distribution

| ID | Requirement | Priority | Source |
| --- | --- | --- | --- |
| REQ-HTL-015 | Channel manager connection for OTAs (MakeMyTrip, Goibibo, Agoda, Booking.com) through an existing certified channel manager; direct OTA APIs not pursued while Booking.com's partner intake is paused | P1 (R4) | Integration |
| REQ-HTL-016 | Google Hotel free booking links through a connectivity partnership or the channel manager | P2 (R4) | Integration |

## 6. Reports and operations

| ID | Requirement | Priority | Source |
| --- | --- | --- | --- |
| REQ-HTL-017 | Occupancy, average daily rate, revenue per available room, revenue by source | P0 | Export |
| REQ-HTL-018 | Night audit and day close | P0 | Export |
| REQ-HTL-019 | Multiple properties under one organisation | P1 | Export |
| REQ-HTL-020 | Offline operation for check-in, folio and billing at the front desk | P0 | Export |

## 7. Privacy

| ID | Requirement | Priority | Source |
| --- | --- | --- | --- |
| REQ-HTL-021 | Identity documents encrypted at column level; access logged; retention per law then deletion | P0 | Law |
| REQ-HTL-022 | Guest notice in Tamil, English and Hindi explaining data use; consent for marketing | P0 | Law |

## 8. Questions for interviews (G02)

Rooms and occupancy; current PMS or register; OTA share and channel manager used; restaurant on premises; foreign guest frequency; price acceptance versus per-room PMS pricing.
