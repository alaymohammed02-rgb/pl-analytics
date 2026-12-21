# Security

## Threat model

* The server is run by a trusted owner for a closed group, with play money only.
* Players and bot authors are not trusted to follow the rules.
* Uploaded bot code is treated as hostile.

## Game integrity

* **Server-authoritative:** the server owns the deck and the state. Clients and bots send intentions, and each one is validated by the engine (turn, legality, integer amounts, limits).
* **Hidden cards:** a viewer's state contains only their own hole cards until showdown. Folded cards are never revealed. The deck and unrevealed seeds never leave the server. Unit tests check the views; a bot-view test checks that no other player's card appears.
* **Seeds:** see README, "Experiment integrity". Seeds come from `crypto.randomBytes`, decks from HMAC-SHA256 with unbiased sampling. Commitments are published before each hand and seeds revealed afterwards; in duplicate mode, only after the whole set.

## Access, tokens and rate limits

* **Access code:** creating rooms and experiments needs the server access code. It is random by default and compared in constant time.
* **Tokens:** rooms have a secret room token, carried in the URL fragment, so it is not sent in HTTP requests. The host has a separate token, removed from the address bar after first use. Each seat has a token stored in its browser for reconnection; the server keeps only its SHA-256.
* **Rate limits:** HTTP API requests per IP; room and experiment creation per IP; failed authentications per IP; WebSocket connections per IP (at most 30 open); and 15 messages per second per socket. A WebSocket message may be at most 16 KB, and an upload at most 200 KB.
* **Same origin:** the WebSocket refuses browser connections from another origin.
* **Headers:** a strict Content-Security-Policy (`script-src 'self'`), `frame-ancestors 'none'`, `nosniff`, `no-referrer`, COOP/CORP and a restrictive Permissions-Policy. The academy pages also allow inline style attributes. Names are inserted as text, never as HTML.
* **Secrets:** no secret is in browser JavaScript. Secrets live in environment variables, and bot processes receive an empty environment.

## Uploaded (server) bots

Each bot runs in its own OS process, inside the strongest sandbox found at start-up.

| Level | Isolation |
|---|---|
| `bwrap` | bubblewrap: new user, PID, network, IPC, UTS and cgroup namespaces (no network interface), read-only `/usr`, only the bot host script mounted, empty `/tmp`, uid 65534, all capabilities dropped, `--die-with-parent`, file-descriptor limit |
| `unshare` | server running as root without bubblewrap: new network, PID, IPC and UTS namespaces, then uid/gid 65534 with `no_new_privs` |
| `process` | a plain child process. **Not a security boundary.** Uploads are refused unless `POKER_ALLOW_WEAK_SANDBOX=1` |

Inside every level, these layers add defence in depth but are not boundaries:

* Node's permission model: no file system, child processes, workers, addons or WASI.
* A 64 MB heap.
* A vm context with a null-prototype global and no host objects; data crosses only as JSON strings.
* eval, `new Function` and WebAssembly code generation disabled.
* A per-call CPU timeout.
* A wall-clock deadline after which the process is killed.

**What the bot can never see** is enforced by data flow, not by the sandbox: a bot process is only ever sent its own seat's view. Even a full escape from the vm and Node cannot reveal other players' cards or seeds, because they were never in that process.

**Known limits:**

* Node's permission model and `vm` are documented as not being security mechanisms against malicious code.
* With `bwrap` or `unshare`, the kernel is the remaining attack surface: a kernel exploit could escape.
* A bot can use its full time budget and CPU (one process per bot, deadline-limited).
* The `process` level gives no protection of the host's files or network.
* For stronger isolation, run the whole server in a container or VM with no secrets on it.

## Browser bots

A browser bot is your own code running in your own browser:

* in an `<iframe sandbox="allow-scripts">`, served with a CSP that again sandboxes it and sets `connect-src 'none'`, so it has an opaque origin and cannot read the table page, its storage (your seat token) or the network;
* in a dedicated Worker inside that frame, which is terminated when a decision is too slow.

**Limits:**

* **What it can do:** it plays only your seat and sees only what you see. The server validates its actions like yours.
* **What the sandbox does not stop:** using CPU until the timeout, or code you paste from someone else doing something visible inside the frame.
* **What it does not protect:** it is not a defence against the person at the device. That person can always read their own screen or change their own browser.
* **Why it can't be used in duplicate mode:** isolation in the browser cannot force a bot to forget earlier rotations of the same deck.

## The academy page

It runs entirely in the browser: the computer players and the coach are local code.

* **Hidden cards:** the computer players and the coach receive only their own seat's view (the same engine function), so neither uses hidden cards.
* **What it does not protect against:** because the whole game is in the page, someone using the browser's developer tools can see everything. That is acceptable for a single-player learning page and is the reason it is not used for multiplayer.
* **Storage:** progress is saved only in that browser's `localStorage`.
