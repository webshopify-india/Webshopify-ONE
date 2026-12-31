# Security Architecture

Status: Draft v0 for G08 review · Owner: Founder (technical lead) · Last updated: 2026-12-30

## 1. Objectives

1. No organisation can ever see another organisation's data.
2. A lost or stolen POS PC does not expose customer data or allow fraudulent bills.
3. Money paths (payments, kadan, voids, discounts) are attributable to a person and a device and are tamper-evident.
4. The platform meets the Digital Personal Data Protection Act 2023 and its Rules as they come into force (core obligations from May 2027, verified in the research log) from the first pilot.
5. Security work is routine: automated checks in CI, reviews at every gate, a penetration test before each general availability.

## 2. Threat model (summary)

| Asset | Threat | Controls |
| --- | --- | --- |
| Tenant data in PostgreSQL | Cross-tenant access through an application bug or injection | Row-level security, parameterised queries only, isolation test suite, least-privilege roles |
| POS local database | Theft of PC, cloned database, tampering with bills | Encrypted local database, device key in OS credential store, immutable documents with hash chain per terminal, duplicate-series detection |
| Owner and staff accounts | Credential stuffing, OTP interception, session theft | Rate limits, OTP expiry and attempt limits, httpOnly secure cookies, optional TOTP for owners, device list and remote logout |
| Cashier actions | Fake discounts, voids, cash skimming | Permission limits, manager PIN approvals, shift reconciliation, audit log, exception reports |
| Payments | Spoofed webhooks, replayed confirmations, mismatched amounts | Signature verification, idempotent `webhook_event`, amount and reference matching, reconciliation against settlements |
| Custom domains | Attaching a domain the customer does not own; takeover of abandoned hostnames | Cloudflare ownership verification, one hostname per organisation, prompt detachment |
| Secrets | Leakage through repository, images or logs | Secret manager, no secrets in repository (scanned), log redaction |
| Supply chain | Malicious or vulnerable dependencies | Lockfile, dependency audit and update automation, SBOM, pinned base images |
| Backups | Leak of all tenants' data | Encryption at rest with separate keys, access logging, restore only through runbook |
| Insider | Platform staff reading tenant data | Support access through break-glass with reason, time limit and audit; data minimisation in support tools |
| Availability | Denial of service against the website edge or API | Cloudflare WAF and rate limits, per-tenant quotas, POS unaffected offline |

A full STRIDE walk-through per module is produced in M03.

## 3. Identity and authentication

| Actor | Method |
| --- | --- |
| Owner, manager, accountant, staff (web) | Phone OTP (DLT-registered SMS sender) or email with password; optional TOTP; passwords hashed with Argon2id; sessions in httpOnly, Secure, SameSite cookies; refresh rotation; device list |
| Cashier (POS) | Local PIN (6 digits, hashed, lockout after attempts) unlocks a registered terminal; the terminal holds the device credential |
| Terminal | Asymmetric device key generated on the device at registration using a one-time code shown in the admin app; requests signed; key stored in the Windows credential store; revocable |
| Shopper (online store) | Phone OTP; guest checkout allowed with order tracking by OTP |
| Partner (R4) | Separate role with scoped access; actions logged with the partner identity |
| Platform operators | SSO with hardware-backed MFA; break-glass access to tenant data requires a ticket reference and expires |

## 4. Authorisation

- Role-based permissions grouped by module and action, branch-scoped; evaluated in the service layer for every request.
- Database RLS as the second line; platform operations run through explicitly marked code paths.
- Monetary limits as permissions: maximum discount percent, void allowed, kadan limit override, price override.
- Manager approvals at the POS are performed with the manager's PIN and recorded with both identities.

## 5. Data protection

| Data | Protection |
| --- | --- |
| In transit | TLS 1.2 or higher everywhere; HSTS; origin accepts Cloudflare only; internal services on a private network |
| At rest (cloud) | Encrypted disks; column-level encryption for customer phone numbers, hotel guest identity documents and any government ID; keys in a KMS or secrets manager, rotated |
| At rest (POS) | Encrypted SQLite database (cipher and performance decided in M03 after M01 measurements); encrypted local backups |
| Backups | Encrypted with separate keys; tested restores; retention 30 days PITR plus monthly archives for the statutory period. Implemented since WSO-023: `scripts/db/backup.mjs` (AES-256 with PBKDF2 through openssl, passphrase from the secret store, sha256 manifest) and `scripts/db/restore-drill.mjs` (scratch restore with per-table checksum comparison), both run in CI; runbook in `Docs/Operations/Runbooks/Backup-and-Restore.md` |
| Logs and traces | No personal data beyond identifiers; redaction of phone numbers and tokens; retention 30 days |
| Exports | Signed URLs with short expiry; download audit |

## 6. Privacy and the DPDP Act

| Obligation | Implementation |
| --- | --- |
| Lawful purpose and notice | Tamil and English privacy notice at signup and in the store checkout; notices explain purposes in plain words |
| Consent records | `notifications.consent` records per subject, channel and purpose with source and timestamps; marketing messages require consent; transactional messages do not |
| Data principal rights | Access, correction and erasure requests handled by the organisation through built-in tools (customer anonymisation preserving tax documents) and by Webshopify for platform-held data; response timelines per the Rules |
| Breach notification | Rule 7: affected principals informed without delay; the Data Protection Board informed without delay and given a detailed report within 72 hours; the platform provides merchants a breach export and reports for platform-held data (`Compliance-Requirements.md` §2) |
| Timeline | Rules 3, 5 to 16, 22 and 23 apply from 2027-05-13 (G.S.R. 846(E) of 2025-11-13); every control here is in place before the alpha pilot of August 2027 |
| Logs | Rule 6 requires logs and personal data retained for one year unless another law requires otherwise; audit and access logs are retained for at least one year |
| Children's data | Not knowingly collected; age not requested; no behavioural tracking of shoppers |
| Processors | Hosting, SMS, WhatsApp, payment and email providers listed in the notice with purposes; data processing terms in contracts |
| Retention | Tax documents for the statutory period; operational personal data deleted or anonymised after the published schedule |
| Grievance | Named grievance officer and contact in the notice; ticketing with timelines |
| Significant Data Fiduciary duties | Not expected at R1 scale; reviewed at each GA gate |

Data map and records of processing are produced in M03 and maintained thereafter.

## 7. Application security

- OWASP ASVS level 2 as the R1 control baseline.
- Input validation at the API boundary with schema validation; output encoding in SSR; CSRF protection for cookie sessions; CORS allow-list.
- Idempotency keys on all document-creating endpoints; optimistic concurrency on reference data.
- Security headers: CSP per application, frame-ancestors none, referrer policy, permissions policy.
- File uploads: type and size validation, image re-encoding, malware scanning for documents.
- Rate limiting per IP, per user and per organisation; OTP and login throttles; account lockout with notification.
- Dependency management: lockfile, automated update pull requests, vulnerability audit in CI, SBOM published per release.
- Static analysis, secret scanning and container image scanning in CI; builds fail on high findings.

## 8. POS endpoint security

- Signed installers and signed auto-updates with rollback. Microsoft Artifact Signing Public Trust is not available to organisations in India (verified 2026-11-20 documentation), so an OV code-signing certificate from a commercial CA with a FIPS token or cloud HSM is budgeted; Microsoft states EV certificates no longer bypass SmartScreen, so reputation is built with one consistent signing identity through the pilots (`Technology-Stack.md`).
- Local database encryption; PIN lock after inactivity; screen lock on cashier change.
- Tamper evidence: each bill records a hash of the previous bill on the same terminal; the cloud verifies the chain on sync and alerts on breaks.
- Remote deactivation; remote log bundle upload with owner consent; no remote screen access without the owner's live approval.
- The POS stores only the reference data the branch needs; customer phone numbers are encrypted at rest locally.

## 9. Payments

- No card data touches the platform; card payments use external terminals or gateway-hosted pages.
- Gateway webhooks verified by signature, stored once (`webhook_event` unique by provider event id), processed idempotently.
- Amount, currency and reference must match the bill or order before marking a payment verified.
- Reconciliation job matches settlements to payments daily and raises exceptions.
- Refunds require manager permission and are logged.

## 10. Infrastructure

- Hardened Ubuntu images; SSH keys only; automatic security updates; host firewall allowing Cloudflare and internal networks only.
- Separate database roles for migrations, application and read-only reporting; no superuser use by applications.
- Secrets in the provider's secret store or a secrets manager; injected at runtime; rotated on schedule and on incident.
- Immutable, scanned container images; staging and production separated by network, credentials and keys.
- Centralised logs and alerts; anomaly alerts for failed logins, RLS denials, webhook signature failures, sync rejections and duplicate series.

## 11. Incident response

- Severity levels, on-call rota from the beta onward, runbooks for data breach, payment incident, domain takeover and ransomware on a shop PC.
- Communication templates in Tamil and English for affected owners.
- Post-incident review within seven days recorded in `Docs/Project/DEVELOPMENT_LOG.md`.

## 12. Assurance schedule

| When | Activity |
| --- | --- |
| M03 | Threat model per module; data map; control baseline agreed (G08) |
| M05 | Isolation suite in CI; secrets scanning; dependency audit |
| M07 | POS security review: encryption, device keys, hash chain, update signing |
| M11 | External penetration test of cloud and POS; DPDP readiness checklist (G11) |
| Each GA | Re-test; review of processors and notices; attestations as decided in OD |
| Quarterly | Access review, key rotation, restore drill, dependency update sweep |

## 13. Implemented so far (M05, WSO-020)

| Control | Parameters in code |
| --- | --- |
| Phone OTP | Six digits; 10-minute expiry; five requests per hour per number; five verification attempts per challenge; stored as HMAC-SHA256 with `AUTH_SECRET`; single use. Development sender logs the code; `OTP_PROVIDER=console` is refused in production |
| Sessions | 256-bit random tokens stored hashed; 30 days; HttpOnly, SameSite=Lax cookie (Secure in production) and bearer token for non-browser clients; revocation on logout; `last_seen_at` refreshed at most every five minutes |
| Organisation selection | `x-org-id` must match an active membership; otherwise tenant routes answer 403; a single membership is selected by default |
| Terminal registration | Eight-character code from an unambiguous alphabet, 15 minutes, single use, stored hashed; redeemed with the device public key; 365-day device token stored hashed; deactivation revokes it and keeps unsynced data recoverable |
| Development headers | Honoured only when `TENANT_SOURCE=dev-headers` is set outside production; startup warning |
| People and roles (WSO-024) | Invite by phone; owners manage everyone, managers only cashier, accountant and staff; nobody changes their own access; an organisation always keeps an active owner; every change audited with before and after |
| Cashier PIN (WSO-024) | Unlocks a staff identity on a registered counter device only, never the account; 4 to 6 digits, repeats and straight runs refused; scrypt (N=16384, r=8, p=1) with a per-PIN salt; generated PINs shown once; five wrong attempts lock for fifteen minutes (audited); suspension and branch scope checked before the PIN. Since WSO-055 the counter checks PINs itself, without internet, against hashes it keeps sealed; five wrong ones for one person shut its PIN page for fifteen minutes (ADR-032) |
| Session cookie scope (WSO-028, ADR-011) | Host-only cookie on `one.webshopify.in`; in production its name carries the `__Host-` prefix, so no other site under `webshopify.in` can set or read it |
| Account states (WSO-028, ADR-012) | A read-only account (demo ended or plan lapsed) can sign in and read; every request that changes its data is refused with `ACCOUNT_READ_ONLY`, except the two that take access away (deactivating a counter, suspending a person), which always work; one demo per mobile number; `SIGNUP_MODE=closed` refuses new organisations |
| Payments for the platform's own plans (WSO-028) | A provider port; the `test` provider is refused in production; the API never receives card or UPI details |
| Web server host names and search engines (WSO-028, ADR-011) | The Angular server answers only for `one.webshopify.in` and the names in `NG_ALLOWED_HOSTS`; any other `Host` gets HTTP 400, and forwarded-host headers are not trusted. Pages that are not public are sent with `X-Robots-Tag: noindex, nofollow`; unknown addresses answer 404 |
| Gateway (WSO-030, ADR-013) | The only container with a published port, bound to the server's loopback address and reached from outside through the Cloudflare Tunnel only. Answers for the public host name; any other gets no answer. The visitor's address comes from Cloudflare's `CF-Connecting-IP` and is the only forwarded address passed on. Limits per address: 20 requests a minute for sign-in codes, 30 a second for the API. Pages carry HSTS, `X-Frame-Options: DENY`, `nosniff`, a referrer policy, a permissions policy and a content policy that allows scripts, styles, fonts and requests from this site only; since WSO-034 a script or style written into a page needs that request's nonce and nothing unsafe is allowed (ADR-016); API answers are never stored. Fonts are served by the site itself, so no visitor's address goes to a font service |
| The tile (WSO-030, ADR-013) | PostgreSQL has no host port and sits on a network with no route to the internet. The API and web containers run as an unprivileged user on a read-only file system with all capabilities dropped. The API holds only the application role's address; the owner role is known to the migration step and the backup service. Secrets are generated on the server into a file that Git ignores and only its owner can read; the Compose file holds none. Daily AES-256 backups and a weekly restore drill run inside the tile |
| Sign-in codes during the pilot (WSO-030, ADR-014) | `OTP_PROVIDER=operator`: the code goes to the API's log with the number masked and is passed on by a person; it is never in an answer to the browser. The development sender, which returns the code to the page, stays refused in production. While this sender is in use the API's logs must not leave the server |
| Public health answer (WSO-030) | `/api/v1/health/ready` says ready or not ready; in production the database's own error text goes to the log only |
| Sign-in codes cannot be guessed past their limits (WSO-034, ISS-045) | An attempt is counted before the code is weighed, in one statement, and a refusal is thrown only after that count is saved; a code is used once even when two right answers arrive together; requests for one number are taken one at a time, so five an hour holds for a burst. Before this the count of a wrong attempt was undone with the error, and the limit of five never applied |
| Content policy (WSO-034, ADR-016) | A nonce for every request, written into each page by the gateway and named in the policy; no `'unsafe-inline'`, no `'unsafe-eval'`; no style attribute or event handler in any template. The development server sends the same policy, so the browser suite runs under it |
| Device tables fenced by shop (WSO-034, migration 0009) | A counter's registration code and device session are found by their secret before any shop is known; once a shop is selected only that shop's rows exist |
| Gateway container (WSO-034) | Read-only file system; every capability dropped except the four NGINX needs to listen and to hand requests to its unprivileged workers; no new privileges |
| Security baseline (WSO-034) | `Docs/Operations/Security-Baseline.md`: 38 numbered items, each proved by a named check in CI or in the release script, the rest by a named person; the gaps are listed there |
| Packages (WSO-034) | CI refuses a known high or critical advisory against a package that runs in production, and a critical one against the build tools; it also runs every Monday |
| Pending | SMS delivery through a DLT-registered provider (OD-029), e-mail sign-in, TOTP for owners, session listing and revocation, signed device requests (M07), column-level encryption of phone numbers; an off-server copy of the backups (OD-028); the open items of `Docs/Operations/Security-Baseline.md` §10; before public sign-up opens: a bot check on the code request and the privacy notice at sign-up (OD-025, OD-026) |
