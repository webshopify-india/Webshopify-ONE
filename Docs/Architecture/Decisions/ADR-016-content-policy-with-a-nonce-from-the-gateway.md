# ADR-016 — A content policy without `'unsafe-inline'`: a nonce for every request, written by the gateway

Status: Accepted · Date: 2026-12-30 · Deciders: engineering; Founder to confirm

## Context

A content policy tells the browser which scripts and styles a page may use. It is the second fence against script injection: if a flaw ever lets someone's text reach a page as markup, the browser still refuses to run it.

Since ADR-013 the gateway has sent a policy that allows this site's own files only, but with `'unsafe-inline'` for scripts and for styles. That word gives the fence away: any script written into the page would run. It was needed because a page built by Angular carries a few start-up scripts and its styles inside the page itself. ADR-013 listed the stricter policy as a follow-up, and WSO-034 asks for it.

What a page contains today (counted in the built files): three start-up scripts and two style blocks on a page built ahead, one of each on the application's shell, and no data from a visitor. Every page is built when the release is built: four pages ahead of time, and one shell for everything that runs in the browser. Nothing is rendered per request.

## Decision

**The browser runs a script or applies a style written into a page only when it carries that request's nonce. Nothing else that is inline is allowed.**

```
default-src 'self'; script-src 'self' 'nonce-<nonce>'; style-src 'self' 'nonce-<nonce>';
img-src 'self' data:; font-src 'self'; connect-src 'self';
object-src 'none'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'
```

How the nonce gets into the page:

1. `apps/admin-web/src/index.html` names it on the root element: `ngCspNonce="WSO_CSP_NONCE_PLACEHOLDER"`. Angular's build writes that value as the `nonce` of every script and style block it puts into a page, and Angular in the browser gives it to every style it adds later.
2. The gateway replaces the placeholder with the request's own random id (16 random bytes, new for every request) in every page it passes on, and names the same value in the policy header (`infra/gateway/web-headers.inc.template`).
3. A page changed this way carries no validator, so the browser never gets "not modified" and never holds a page whose nonce differs from its policy.

What had to change in the screens: a style may no longer be written as an attribute. Twelve were: eleven in templates and one on a component's host element. They are classes now.

## Why the gateway, and why a placeholder

| Question | Answer |
| --- | --- |
| Why not let the web server make the nonce? | The policy is the gateway's. One place decides it and one place can prove it; the web server stays a plain server of built files |
| Is a placeholder that anyone can read in this repository a weakness? | It would be if a page could contain a visitor's markup: an attacker could write the placeholder into their own script tag and have the gateway bless it. No page can: every page is built with the release, from the product's own templates, and Angular writes text as text. If a page is ever rendered per request with data from a visitor, this must be looked at again (see Limits) |
| Can the nonce be guessed? | It is 16 bytes from the system's random source and is used for one answer |
| It is the same value as the request id in the gateway's log. Does that matter? | No. The log is written after the answer has gone, and the page that owns the nonce can read it anyway |
| What about Cloudflare, which stands in front? | Cloudflare writes one script of its own into every page today: its bot check ("JavaScript Detections", which comes with Bot Fight Mode; seen in the live pages on 2026-12-30). Its documentation says that when the policy header names a nonce for scripts, Cloudflare reads it and puts it on what it writes (Research-Verification-Log RC-073). So the two fit together. It was seen on the live site on 2026-12-30, right after the first release under this policy: every nonce in the delivered page was the header's, Cloudflare's script included, and a real browser blocked nothing (TEST_LOG, ISS-047). The checks from the internet prove it again after every release: `smoke.mjs --base https://one.webshopify.in` fails if any script in the delivered page lacks the nonce, and `browser-check.mjs --public` fails if the browser blocked anything. Any other Cloudflare feature that writes into pages is a change to check the same way |

## How it is kept true

| Check | What it proves | Where |
| --- | --- | --- |
| `smoke.mjs` | On seven kinds of page: the policy names a nonce for scripts and styles and nothing unsafe; every inline script and style in the page carries that nonce; the placeholder never reaches the visitor; no style attribute or event handler in the markup; every request gets a nonce of its own; a page carries no validator | Every release; CI |
| `browser-check.mjs` | In a real browser over HTTPS: nothing was blocked; the page is styled (a component's own styles and the full stylesheet apply); every screen of the application opens | CI on a throwaway tile; `--public` on the live site |
| The browser test suite | The development server sends the same policy, with the placeholder standing for the nonce. A scenario fails if the browser had to block anything. So every screen and every state the suite reaches is tested under the policy | CI |
| `baseline.mjs --repo` | The development server's policy is the gateway's; no template has a style attribute, an event handler in markup, a bypass of the sanitiser or code built from a string | CI |

## Limits

- **Pages rendered per request.** If a route is ever rendered on the server with a visitor's data, the placeholder must stop being a fixed, public word: the web server should then take the nonce from the gateway in a request header and write it only where it built a tag. Until then `app.routes.server.ts` has no such route, and the table above explains why that matters.
- **Styles set by code.** `element.style.x = …` still works; the policy governs what is written as markup. The check on templates is by reading the source.
- **Trusted Types** are not required by the policy. They would stop markup built from strings in the browser itself; the source check covers the same ground for now.
- **No reports.** The browser does not tell us when it blocks something. That comes with error tracking (WSO-037).
- **Data in pages.** Two blocks of data (`application/json`, `application/ld+json`) carry no nonce: the browser does not run them.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| Keep `'unsafe-inline'` | The policy would not stop an injected script |
| List the hash of each inline script and style | Angular adds a style block per component as screens open; the list would have to hold every one, and would break silently when one changed |
| Turn off the scripts and styles Angular writes into pages | Component styles cannot be turned off; the page would also load slower |
| The web server writes the nonce | Two places would have to agree on the policy; see the table above for when this becomes right |
| A nonce made once per release | A nonce that repeats is a password, not a nonce |

## Consequences

- An injected script does not run, and an injected style attribute does not apply, on any page of the product.
- A new screen cannot quietly need what the policy forbids: the source check, the browser suite and the tile's checks each fail first.
- Anything that writes into pages between the gateway and the visitor has to respect the nonce. Cloudflare's bot check does, by its documentation and as seen on the live site on 2026-12-30; the checks from the internet are what tell us if that ever stops.
- ADR-013's open item "Content policy" is closed.
