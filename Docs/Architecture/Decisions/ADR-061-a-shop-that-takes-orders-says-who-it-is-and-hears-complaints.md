# ADR-061 — A shop that takes orders says who it is, and hears complaints

Status: Accepted · Date: 2027-01-02 · Deciders: engineering, on the owner's word; Founder and a lawyer to confirm · Task: WSO-086 · From ISS-090 and `Docs/Research/Raw/A9-orders-on-a-shops-website.md` · Builds on ADR-049, ADR-054 and ADR-055

## Context

The Consumer Protection (E-Commerce) Rules, 2020, amended from 1 January 2027, ask much of a website that takes orders. Whether they apply where goods are fetched and paid at the shop is for a lawyer. What they ask helps a shopper in any case, and costs a shop a few lines once.

## Decision

1. **A page "About this shop"** on each website, in both languages: legal name, address, other branches, telephone, e-mail, FSSAI number, who hears complaints, and the terms of return. Linked from the website, from the list to order from, and from the page on which an order is sent.
2. **No orders without it.** The website takes orders only while the published site has legal name, address, telephone, e-mail, the three facts about who hears complaints, and the terms of return. The rule is asked each time and not only when the shop opens orders: whoever takes a line away takes no more orders. The FSSAI number and the branches are asked for and not required, as not every shop has them.
3. **A complaint gets a number, a page of its own with a copy of it, and an answer there.** The address of that page is secret, as with an order; only its hash is kept, and no log has it. It shows neither name nor number.
4. **The shop sees until when**: 48 hours to look at it, a month to answer. Complaints stand on the first page. Owner and manager deal with them. An answer closes a complaint and cannot be changed.
5. **Name, number and words are deleted 180 days after the answer**, in every shop, every hour, by one function of the database (migration 0036). The law names no time; 180 days is our proposal.
6. **Against play**: three open complaints from one number, a hundred for one shop, and the limits an order has.

## What is left

- A lawyer's reading. Until then no shop should open orders to the public.
- Not built: country of origin and importer; the declarations of packed goods; best before; a lower price with the one before; the yearly self-audit on dark patterns and its certificate; partnership with the National Consumer Helpline.
- A new complaint is seen on the first page and its own page only. No message goes to a phone or by e-mail.
- An account that has run out can read complaints and not answer them.
