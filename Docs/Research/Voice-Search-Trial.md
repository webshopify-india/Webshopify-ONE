# Finding items by voice: a trial of TinyASR

Date: 2027-01-01 · Task: WSO-071 · Decision: ADR-047

## The question

Can a counter without internet find an item by its spoken Tamil name?

## What was tried

TinyASR, a speech recogniser by a developer of Telegram ([code](https://github.com/dkaraush/tinyasr) at `c2e03f2`, [models](https://huggingface.co/TelegramMessenger/TinyASR), Apache-2.0, read 2027-01-01): its WebAssembly build with relaxed SIMD, one thread, and its model for Tamil, Telugu, Kannada and Malayalam (39 MB packed). On the company's server (Intel Core i7-7700K, Linux, Node 22.24.0), which had other work at the same time.

**Not a shop's PC, not a shop's noise.** The words are clear recordings from [Wikimedia Commons](https://commons.wikimedia.org/wiki/Category:Tamil_pronunciation), 128 recordings of 101 words by nine people, 74 of them by one person and 39 by another. The noise is mixed in by a program: four people reading Tamil sentences at once.

## Whole sentences

60 sentences of Google's FLEURS set (Tamil, development part, [CC BY 4.0](https://huggingface.co/datasets/google/fleurs)): 23.9% of the 828 words differ, 7.9% of the letters. The makers name 25.0 and 8.2 for the same set. Many differences are only where a word is parted.

## Names of items

101 names from a grocery in 128 recordings, looked for among 1,000 names (134 of a grocery, 866 other Tamil words), with the counter's own way of comparing (`libs/domain/pos/src/lib/spoken.ts`):

| Speech above the noise by | First in the list | Among the first five | Nothing found | Only wrong ones |
| --- | --- | --- | --- | --- |
| no noise | 123 (96%) | 127 (99%) | 1 | 0 |
| 10 dB | 96 (75%) | 101 (79%) | 22 | 5 |
| 5 dB | 46 (36%) | 51 (40%) | 70 | 7 |
| 0 dB (as loud as the speech) | 10 (8%) | 15 (12%) | 105 | 8 |

The first 64 recordings alone had looked better in noise (83% at 10 dB, 53% at 5 dB among the first five); the decision does not change.

- Telling the recogniser the names beforehand changed little: 57 instead of 51 of 128 among the first five at 5 dB, 53 instead of 46 in first place. It is not used.
- A name took 0.63 s in the middle, 95% under 1.2 s, at most 2.4 s, with three of these programs running side by side; 96 MB of memory; the model was loaded in 0.6 s.
- Comparing took 0.08 s with 5,000 items and 1.0 s with 100,000.

## What it means

Good enough to propose items to a person who holds the microphone near the mouth. Not good enough to put anything on a bill, and no use across a noisy counter.

## Not tried

A shop, its noise and its microphone; a cashier's hurried speech and dialects; brands in English ("Colgate") and Tamil mixed with English; a cheap Windows PC.
