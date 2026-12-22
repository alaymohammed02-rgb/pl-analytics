# Testing

```sh
npm test            # unit tests (node:test)
npm run test:fuzz   # 10,000 randomized hands (FUZZ_HANDS, FUZZ_SEED to change)
npm run test:e2e    # builds the academy, then runs it in Chromium as an emulated Pixel 7
```

## What the tests cover

| File | Checks |
|---|---|
| `tests/unit/evaluator.test.js` | all categories, kickers, wheel, ties; 20,000 random 7-card pairs against an independent brute-force evaluator |
| `tests/unit/rng.test.js` | seed format and uniqueness, deterministic decks, valid permutations, chi-square uniformity, no modulo bias, commitments, constant-time compare |
| `tests/unit/engine.test.js` | heads-up and 3-handed order, min bet/raise, integers, turn order, short all-in not reopening, cumulative short all-ins reopening, short big blind, uncalled bets, three-level side pots, split pots and odd chip, antes all-in, views (own cards only, showdown reveals, folded cards never), auto actions, bad input |
| `tests/unit/match.test.js` | duplicate mode reproducible from the seed (60 hands twice), every participant plays every seat's cards of a board, identical stacks, cash button movement and busting, blind schedule, bot errors / invalid actions / timeouts counted, a bot's view never contains another player's card or a seed |
| `tests/unit/stats.test.js` | bb/100, standard error, verdicts, duplicate units |
| `tests/unit/learn.test.js` | academy quizzes against independent brute force (500 per kind), exact and Monte Carlo equity against known values, coach and bots legal in 300 random hands, obvious coach decisions, lesson examples are the hands they claim |
| `tests/fuzz/chip-conservation.test.js` | 10,000 hands with 2 to 9 players (heads-up and multiway), random stacks, blinds, antes, legal and invalid actions: chips conserved at every step, invalid actions change nothing, no uncalled chips left, payouts equal an independent settlement implementation |
| `tests/e2e/academy.e2e.js` | academy on an emulated Pixel 7: lessons, quizzes, 12 practice hands following the coach with chips adding up, no computer player's cards visible during a hand, four-colour deck, no sideways scroll in portrait and landscape, no script errors |

## Results of the last run (21 Dec 2026, Linux, Node 22.23, Chromium from Playwright)

These were actually executed:

* **Unit tests:** 36 of 36 passed (`npm test`).
* **Fuzz:** 10,000 hands, run six times with different random seeds. All passed. One run had 1,272 heads-up and 8,728 multiway hands, 7,794 with side pots and 843 with split pots.
* **Academy browser test:** 8 of 8 checks passed on an emulated Pixel 7 (Chromium device emulation), last run 22 Dec 2026 after the visual update.
* **Sandbox, by hand (bubblewrap level):**
  * a normal bot works;
  * an infinite loop is stopped at the deadline;
  * eval and the classic vm escape are refused;
  * `require`, `process` and `fetch` are undefined;
  * a memory bomb crashes only the bot process;
  * syntax errors and a missing `decide` are reported.
* **Multiplayer client, by hand:** in Playwright as a Pixel 7, seating, adding bots, starting, raising, landscape rotation, and no overlapping seats.

## Not performed yet

These were **not** run. Do not assume they work:

* Automated integration tests of the multiplayer server: WebSocket play between several clients, leak scanning of every message, reconnection with the seat token, rate limits and origin refusal.
* Automated tests of the sandbox's OS level (simulated full escape) and of browser bots in the sandboxed frame.
* Network interruption, background/freeze and LAN tests of the multiplayer client.
* **Any real phone:** all mobile checks used Chromium's device emulation, not an Android phone, Brave, or Chrome on Android.
* HTTPS tunnels (Cloudflare, Tailscale): documented, not tried.
