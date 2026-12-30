# ADR-020 — A transfer between branches leaves the source at once, is on its way, and arrives when the destination says what came

Status: Accepted · Date: 2026-12-30 · Deciders: engineering; Founder to confirm

## Context

WSO-041 builds transfers between branches (F-INV-011, REQ-RET-036, AC-INV-010: "a transfer decreases stock at the source and increases it at the destination only on receipt; in-transit quantity is visible"). A shop can have a second branch since WSO-043, and both branches are places of one registered person in one State (ADR-019).

Until now stock could be moved between branches only by two entries by hand, one out and one in. Nothing tied them together, nothing said what was on the road, and what went missing on the way had no place in the records.

What the Rules say was read first (`Docs/Research/Raw/A7-goods-moved-between-branches.md`, RC-081 to RC-083): goods moved "for reasons other than by way of supply" may travel on a delivery challan in place of an invoice, numbered in a series of at most sixteen characters, and need an e-way bill above the consignment value threshold. That a move between two branches of one registration is such a movement is an inference, marked for the chartered accountant.

## Decision

### 1. A transfer is a document, sent in one step

A transfer names the branch the goods leave, the branch they go to, and its lines: an item, a quantity, and for an item kept by batch which batch. Sending writes the document and takes the goods out of the source's stock in the same transaction, one ledger row per line (`transfer_out`, pointing at its line). There is no draft: like a purchase bill, a transfer is entered when it happens.

The source's rule on negative stock applies (a shop that blocks it cannot send what its records do not show), and a line may name a part of an item's stock as any stock entry may: the item as a whole, one batch, or its stock without a batch. The batch goes with its goods: the same batch, with its dates, then shows stock at the other branch.

### 2. On its way: in neither branch's stock, and visible

From the moment it is sent until it is received or taken back, a transfer is `in_transit`. Its goods are in no branch's on-hand. They are visible in three places: the destination's stock list says for each item how much is on the way, the destination's dashboard says that a transfer is coming, and the list of transfers shows it at both ends.

### 3. Received once, line by line; what was short is written off there

The branch the goods were sent to says what arrived of **every** line. Nothing is assumed: a line that is not answered is refused, and more than was sent cannot arrive (if the source sent more than it wrote down, that is put right at the source by an entry of its own).

Then, in one transaction:

- everything that was sent enters the destination's records (`transfer_in`, the full quantity);
- what did not arrive leaves them again as **wastage** at the destination, pointing at the same line and carrying the reason, which is required when anything is short;
- each line keeps what arrived, and the transfer is `received`.

So a transfer never makes stock appear or vanish without a row that says why: its `transfer_out` and `transfer_in` rows add up to nothing, and what was lost on the way is a wastage row like any other loss. `scripts/db/check-figures.mjs` checks both, in CI after every suite.

A shortage written off this way is not a correction by hand in the sense of a stock count (ADR-018): the goods never reached the shelf and the same receipt brought them into the records. A count taken before the goods arrived stays good.

### 4. Taken back while it is on its way, never after

A transfer that should not have been sent is cancelled by the branch that sent it, with a reason, while it is `in_transit`: the goods are in the source's stock again, by rows of the same kind as the ones that took them out, the other way round. History is added to, not rewritten (ADR-015). After it is received a transfer is final; goods that have to go back are sent back by a transfer of their own.

### 5. Who does what

Sending, receiving and taking back change stock and need the permission any stock entry by hand needs (`inventory.stock.adjust`: managers; owners hold everything). No new permission.

Where a person works decides the rest (ADR-019): whoever sends or takes back works at the source; whoever receives works at the destination; either of them may read the transfer, and nobody else. To send, a person has to know the shop's other open branches, also those they do not work at: they are given their names and nothing more.

### 6. Its number is the delivery challan's

A transfer's number is `T`, the source branch's bill prefix, the last two digits of the year in which the financial year ends, and its place in that branch's series for that year: `TMUR/27/000001`, fourteen characters, at most sixteen (CGST Rule 55(1)). Numbers are taken one at a time per branch and year. The transfer prints as a delivery challan: both branches with the shop's legal name, address and GSTIN, each line with its HSN code, description, quantity and value, and a line for a signature.

The value is at what each item cost on the day it was sent, kept on the line. An item without a cost price has no value and is counted apart, so that a total is never shown as if it were whole.

### 7. Final, and the database says so

After it is received or cancelled nothing on a transfer can change. While it is on its way the only change is its end, and a line keeps what was sent; "received" requires that every line says what arrived. Two triggers hold this, and neither a transfer nor a line can be deleted by the application (migration 0013; baseline SB-04).

A branch with a transfer on its way from it or to it cannot be closed (ADR-019): the goods arrive, or come back, first.

## Limits

- **One receipt.** A transfer is received once, whole. Goods that arrive in two lorries are two transfers, or are received when the last has come.
- **No draft**, and a sent transfer cannot be changed: it is taken back and sent again.
- **The destination cannot refuse a transfer by itself.** Taking it back writes into the source's stock, so it is the source's to do; the destination asks.
- **The e-way bill is not made, and the product does not yet say when one is needed.** Which value counts for a move between branches, and whether such a move by the shop's own people needs one, are questions for the chartered accountant (RC-083, `Compliance-Requirements.md` §8). Recorded as ISS-059.
- **The printed value is cost**, not selling price, and is labelled as value at cost. What a challan between branches should state is the same open question.
- **A shop that is not registered** gets the same document; whether it needs one at all was not looked up.
- **The item's cost price**, not the batch's, values a line.
- **Between branches of one shop only.** A place in another State is another organisation (ADR-019); goods moved to it are a sale and a purchase.
- **One location per branch**, as everywhere in R1: a transfer is between branches, not between a shop floor and a godown.
- **The series letter `T`** joins the letters of the bill series (Offline-Sync-Architecture §5) and is confirmed with them at G08.

## Alternatives considered

- **Move the stock in one step**, out of one branch and into the other. Simpler, and what two entries by hand did. Rejected: the acceptance criterion asks for the opposite, and so does the shop: goods on a van are in neither branch, and whoever unpacks them is the one who knows what came.
- **Bring in only what arrived**, with no row for what was short. One row fewer. Rejected: a shop's total stock would fall with no row that says why, and reports of losses would miss it. The receipt writes the loss where losses are written.
- **Write the shortage at the source.** The source sent it, but only the destination can see it, and its people cannot write into another branch's stock.
- **A place called "in transit"** with stock of its own. It would make the figure on the road an ordinary on-hand figure. Rejected for now: one more location in every shop, and every list would have to leave it out. The figure is one sum over the transfers that are on their way.
- **Permissions of its own** for sending and receiving. Nothing a shop has asked for yet; a branch that wants its cashier to receive makes that person a manager of that branch.
- **A separator-free number in the bill series.** A transfer is not a bill; its series is its own.

## Consequences

- AC-INV-010 is met: the source falls when a transfer is sent, the destination rises only on receipt, and what is on the way is visible.
- Stock can be brought to zero at a branch that is to be closed by a transfer instead of two entries by hand.
- The ledger's reasons `transfer_out` and `transfer_in`, there since the ledger was built, are now written.
- The stock history names the transfer on every row it wrote; a taken-back transfer and a shortage read as such.
- For the owner to confirm: the criterion added with this decision (AC-INV-014) and, with the chartered accountant, the open points in Limits.
