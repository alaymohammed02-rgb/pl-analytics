# Hold'em Lab

A private, **play-money** Texas Hold'em (No-Limit) platform for learning and experiments. Chips have no value: they cannot be bought, sold, won or cashed out.

It has two parts that share one engine (`server/engine.js`, `server/evaluator.js`, `server/cards.js`):

1. **Poker academy** (`learn/`): a single page, in Arabic, that teaches the game from zero. It has 11 lessons, 5 kinds of endless quizzes, and a practice table against 1 to 5 computer players with a coach. Everything runs in the browser, with no server and no account. An optional four-colour deck shows ♠ black, ♥ red, ♦ blue and ♣ green.
2. **Lab server** (`server/`, `public/`): a server-authoritative multiplayer table over WebSocket. It has human seats, built-in bots, uploaded bots in an OS sandbox, browser bots, duplicate mode, recorded seeds and statistics with confidence intervals.

## Quick start

Requirements: Node.js 22.13 or later. The `bubblewrap` package (Linux) is recommended for uploaded bots.

```sh
cd poker
npm install
npm run build:learn        # writes learn/dist/poker-academy.html and public/learn/
npm start                  # http://127.0.0.1:8080 ; the access code is printed in the console
```

* **Academy:** open `learn/dist/poker-academy.html` directly (one file, works offline except the web font), or `http://127.0.0.1:8080/learn/` from the server.
* **Multiplayer table:** open `http://127.0.0.1:8080`, enter the access code, create a table, then share the invitation link.
* **Headless experiment:** `node cli/experiment.js --bots builtin:tag,builtin:random,examples/bots/pairs.js --hands 2000 --mode duplicate`

## Networking

| Where | How |
|---|---|
| This computer | `npm run dev` (listens on 127.0.0.1 only) |
| LAN (phones on the same Wi-Fi) | `npm run lan` (listens on 0.0.0.0 and prints the LAN addresses). Open `http://<LAN address>:8080` on the phone. Your OS firewall may ask; allow it for private networks only. |
| Internet, privately | Keep the server on 127.0.0.1 and put an HTTPS tunnel in front of it, for example `cloudflared tunnel --url http://127.0.0.1:8080` or Tailscale Funnel / Serve. The tunnel terminates TLS, so browsers use `https://` and `wss://`. Set `POKER_TRUST_PROXY=1` so rate limits use the forwarded client address, and set a long `POKER_ACCESS_CODE`. |

Do not open the port directly on your router: use a tunnel that provides HTTPS. The WebSocket accepts only same-origin browser connections, and every room needs its secret invitation token.

### Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `POKER_HOST` | `127.0.0.1` | listen address |
| `POKER_PORT` | `8080` | port |
| `POKER_ACCESS_CODE` | random, printed | needed to create rooms and run experiments |
| `POKER_SANDBOX` | `auto` | force `bwrap`, `unshare` or `process` |
| `POKER_ALLOW_WEAK_SANDBOX` | off | `1` allows uploaded bots without an OS sandbox (see SECURITY.md) |
| `POKER_TRUST_PROXY` | off | `1` to trust `X-Forwarded-For` behind a tunnel |

## Rules implemented

No-Limit Hold'em for 2 to 9 players, with antes and a blind schedule.

* **Heads-up:** the button posts the small blind and acts first preflop.
* **Short big blind:** the others still call the full big blind.
* **Raises:** the minimum raise is the last full raise. A short all-in does not reopen the betting, unless several short all-ins add up to a full raise.
* **Pots:** uncalled chips are returned. Side pots are built by contribution level. In a split pot, odd chips go first to the winner closest to the left of the button.
* **Cards:** the dealer burns a card before the flop, turn and river. At showdown every remaining hand is shown (no mucking).
* **Dead button:** not implemented. The button simply moves to the next player with chips.

## Experiment integrity

* **Identical starts:** every participant starts every hand of an experiment with the same stack and blinds. The config is recorded with its hash.
* **Randomness:** seeds come from the OS CSPRNG. Each deck is HMAC-SHA256(seed, hand label) in counter mode, shuffled by Fisher-Yates with rejection sampling.
* **Reproducibility:** the same seed and the same deterministic bots reproduce every deck and decision. Bots' `Math.random` is seeded per decision.
* **Duplicate mode:** each board is dealt N times with the N participants rotated one seat each time, and bot memory is reset before every hand. Live duplicate tables accept server bots only: a person, or a browser bot, would remember the cards of earlier rotations.
* **Commit and reveal:** the hash of each hand seed is shown before the hand. The seed is revealed after the hand, or for duplicate mode after the whole set.
* **Failures count:** timeouts, crashes, errors and invalid actions are counted, the default action (check, else fold) is played, and the hand counts in the results.
* **Results and uncertainty are kept apart:** the actual result is reported (net chips, bb/100). Its 95% interval (±1.96 standard errors; duplicate mode uses one sample per complete set) is shown separately, with a verdict that says *within noise* when the interval includes 0.

## Mobile browsers

The client is mobile-first and plain JavaScript, so it needs no extension and no special permission.

* **Reconnecting:** it reconnects automatically with backoff after network loss. It also reconnects on `online`, `visibilitychange`, `pageshow` and `resume`.
* **Your seat:** the seat is restored with a token kept in this browser.
* **Rotation and background:** portrait and landscape layouts are both supported. When the tab is backgrounded, the server keeps the seat and plays check/fold on timeout.

See TESTING.md for what was and was not verified.

## Files

* `server/`: engine, match driver, live table, HTTP/WebSocket server, statistics, bot sandbox.
* `public/`: multiplayer client and the browser-bot frame.
* `learn/`: academy sources and build script; `learn/dist/` is the built single page.
* `tests/`: unit, fuzz and browser tests.
* `examples/bots/`: example bot.
* BOT_API.md, SECURITY.md, TESTING.md.
