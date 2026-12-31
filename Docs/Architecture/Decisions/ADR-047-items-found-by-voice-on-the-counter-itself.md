# ADR-047 — Items found by voice, on the counter itself

Status: Accepted for a trial · Date: 2027-01-01 · Deciders: engineering, on the owner's word; Founder to confirm · Task: WSO-071 · Feature: F-POS-025 · Figures: `Docs/Research/Voice-Search-Trial.md`

## Decision

1. **Hold a key, say the name, choose.** As long as `Insert` or the button is held the counter listens. Up to five items appear under the field, as if typed. Nothing goes on the bill until a person chooses. No quantities, prices or kadan by voice.
2. **On the PC, without internet.** The sound is in memory while it is worked on, and is neither kept nor sent. The microphone is open only while the key is held.
3. **TinyASR in its WebAssembly build**, in a thread of its own. It is given the time and nothing else: no file, no network. The window's rules (content policy) stay as strict as they were.
4. **Only the files that were tried.** Three files, each known by its SHA-256. Where one is missing or another one there is no voice, no button and no microphone, and everything else works.
5. **Names are compared by letters**, after letters that sound alike were made one; brands written in English by their consonants. The recogniser errs in about one letter in twelve.
6. **A scan goes first.** What is scanned or typed while it looks is done, and the list does not come over it.
7. **Not in the installer unless asked** (`--voice`). The files are not in this repository; `tools/voice/fetch.mjs` gets them.

## Before a shop gets it

- Recordings from a shop, with its noise and a cheap microphone.
- The time on a cheap Windows PC.
- Brands in English: the comparison is tested, the recogniser's hearing of them is not.

## Alternatives

- **A service in the cloud.** Needs a line, costs for each word, and sends voices away.
- **Whisper, the small model tuned for Tamil.** Several times larger. Not tried.
- **Listening all the time.** Hears the customers too, and nobody was asked.
