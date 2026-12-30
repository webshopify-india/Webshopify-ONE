# ADR-014 — During the pilot, sign-in codes are passed on by the operator

Status: Accepted as the pilot arrangement; to be replaced by SMS before public sign-up opens (OD-025, OD-029) · Date: 2026-12-30 · Deciders: Founder (to confirm), engineering

## Context

People sign in with a one-time code for their mobile number (WSO-020). In India a business may send such messages only through a sender registered for transactional SMS; that registration has not started (OD-029).

Until now the API had one way to deliver a code: the development sender, which writes the code to the log and also returns it to the page so that tests and local sign-in can read it. The API rightly refuses to start with that sender in production. So with no SMS sender, the API could not start in production at all, and the tile (ADR-013) could not run.

The owner needs to open `one.webshopify.in`, sign in, and sit with a pilot shop while they try it.

## Decision

A third sender, chosen with `OTP_PROVIDER=operator`, beside `console` (development only) and the SMS sender still to come:

1. The code is written to the API's log with the number masked (`98xxxxxx10`). The person running the pilot reads it there and tells it to the person signing in.
2. The code is never part of an answer to the browser, in any environment.
3. The sign-in page says so: "During the pilot, the Webshopify team gives you the code. Ask the person who invited you." It does not promise an SMS.
4. The API logs a warning at start that this sender is for a pilot.
5. `console` stays refused in production. A sender that is not built still stops the API at start.

The tile uses `operator` by default (`WSO_OTP_PROVIDER`).

## Why this is safe enough for a pilot

| Question | Answer |
| --- | --- |
| Can someone sign in as another person by asking for a code for their number? | No. The code goes to the server's log only; the person asking never sees it |
| Who can read the log? | Whoever administers the server. That person can already read the database |
| How long does a code matter? | Ten minutes, one use. Five requests an hour per number in the API, twenty a minute per visitor address at the gateway |
| Where do the logs go? | Nowhere: they stay on the server, at most 30 MB per container |

## Limits

- **Not for public sign-up.** A stranger can ask for a code and will not get one; the page tells them why. Sign-up is in effect by invitation while this sender is in use.
- **Logs now hold codes.** Do not send the API's logs to an outside service while this sender is in use (relevant to OD-021).
- **It needs a person.** Nobody can sign in while the operator is unavailable. Sessions last, so this matters at first sign-in and on a new device.

## Alternatives considered

| Alternative | Why not |
| --- | --- |
| No sender: the site shows its pages and nobody can sign in | The owner could not show the product on its own address |
| Codes by e-mail | Needs a mail service and e-mail sign-in, neither of which is built |
| Codes by WhatsApp | Needs an approved business sender, the same kind of wait as SMS |
| One fixed code for the pilot | Anyone who learns it can sign in as anyone |
| Run the tile in development mode | Turns on development switches that must never face the internet |

## Consequences

- Pilots can start before the SMS registration is done.
- The launch checklist keeps its item: a registered SMS sender before sign-up opens to the public (`System-Design.md` §14, OD-029). When it exists, the change is one setting.

How the operator reads a code: `Docs/Operations/Runbooks/Deployment.md`, "Give someone a sign-in code".
