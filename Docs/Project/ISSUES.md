# Issues

Status: Living record · Owner: Founder · Last updated: 2026-12-29

Repository-level issues that are not tasks: defects in documents, data conflicts, risks that need an owner. GitHub issues track milestones and gates; this file tracks document and process issues.

| ID | Issue | Severity | Status | Resolution |
| --- | --- | --- | --- | --- |
| ISS-001 | Research export states "10.55 crore" MSME registrations without a date; secondary sources quoted 10.26 crore (as of 2026-11-30) | Low | RESOLVED | The dashboard confirms 10,55,60,656 as on 29-12-2026; the 10.26 crore figure is the parliamentary count for 2026-11-30. Both are correct for their dates; every use now carries the date and source (RC-001). |
| ISS-002 | Research export includes third-party product images and pricing of a previous internal concept ("Webillify"); not suitable for a public repository | Medium | OPEN | Excluded by `.gitignore` pending OD-004. |
| ISS-003 | Competitor entry price for myBillBook appears with conflicting values across third-party listings; the export's "₹349/month" could not be matched to the official page at first check | Low | OPEN | Awaiting the official pricing page check in `Docs/Research/Raw/A1-market-competitors.md`. |
| ISS-004 | Export's final table states Electron as the chosen runtime while its body calls for a benchmark first | Low | RESOLVED | Roadmap and OD-010 record Electron as preferred pending ADR-002. |
| ISS-005 | Export's roadmap had GST, purchases and ledgers (M10) after billing (M07) and the first pilot (M11) after the website builder | High | RESOLVED | Re-sequenced in `Docs/Plan/milestones.json`; see roadmap §7. |
| ISS-006 | Release label format `DDMMYYYY` does not sort lexicographically across years | Low | RESOLVED | Build versions use CalVer `YYYY.MM.DD`; tags are `v<label>`; see Release-Plan §1. |
| ISS-007 | Fact-check reports and their source snapshots were initially directed to a temporary directory | Low | RESOLVED | All four reports and their source snapshots now live under `Docs/Research/Raw/`; the agents confirmed nothing remains under the temporary directory. Two empty scratch folders created earlier by this session remain to be deleted. |
| ISS-008 | Gate issues could not be attached as sub-issues of milestone issues; the sub-issues endpoint returned 404 | Low | OPEN | Board still shows all 36 items with dates; retry after checking whether sub-issues are enabled for the repository. |
| ISS-009 | The first draft of the invoice series format in Offline-Sync-Architecture was 17 characters, exceeding the 16-character limit of CGST Rule 46(b) | Medium | RESOLVED | Format changed to `<Type><Branch><Counter>/<YY>/<NNNNNN>` (≤ 16); Database-Design updated; CA to confirm at G08. |
