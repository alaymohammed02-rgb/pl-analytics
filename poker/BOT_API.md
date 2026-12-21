# Bot API

A bot is a JavaScript file that defines `decide(view)`, either as a global function or as `module.exports = { decide }`. It may also define `init(info)` and `onEvent(event)`.

```js
function decide(view) {
  const L = view.legal;
  if (L.raise && view.myCards[0][0] === view.myCards[1][0]) return { type: L.raiseKind, amount: L.raise.min };
  return L.check ? { type: 'check' } : { type: 'call' };
}
```

`decide` may return the action directly or as a Promise. No timers, network or file system are available.

## The view

The same structure is given to server bots, browser bots and the academy's computer players. It contains only public information plus your own cards.

| Field | Meaning |
|---|---|
| `handId`, `handNumber`, `mode` | identifiers; `mode` is `cash` or `duplicate` |
| `street` | `preflop`, `flop`, `turn`, `river` |
| `myCards` | your two cards, e.g. `["As","Td"]` (rank `23456789TJQKA`, suit `cdhs`) |
| `mySeat`, `buttonSeat`, `sbSeat`, `bbSeat` | seat numbers |
| `board` | community cards so far |
| `pot` | all chips committed this hand, current bets included |
| `currentBet`, `minRaise` | the bet to match on this street, and the minimum raise increment |
| `smallBlind`, `bigBlind`, `ante` | stakes |
| `players[]` | `{seat, stack, bet, total, folded, allIn, hasCards, cards}`; `cards` is `null` for every other player until showdown |
| `actions[]` | every action so far this hand (`type`: `ante`, `sb`, `bb`, `fold`, `check`, `call`, `bet`, `raise`, `deal`, `uncalled`; `amount`, `to`, `allIn`, `auto`) |
| `legal` | what you may do now (below) |
| `entropy` | 32 hex characters, fixed per seat and decision for a given seed; `Math.random` is already seeded from it |
| `names` | display names by seat |

`legal` = `{ fold: true, check, call, raise: {min, max} | null, raiseKind: 'bet'|'raise', currentBet, toCall, stack, bet }`.
`call` is the amount to call: 0 means nothing to call.

## Actions

| Action | Meaning |
|---|---|
| `{type:'fold'}` | always allowed on your turn |
| `{type:'check'}` | only when `legal.check` |
| `{type:'call'}` | calls `legal.call` (all-in if short); a call with nothing to call is a check |
| `{type:'bet', amount}` / `{type:'raise', amount}` | `amount` is the **total to raise to** on this street (an integer, `legal.raise.min` to `legal.raise.max`); a smaller amount is allowed only as an all-in |
| `{type:'allin'}` | all your chips (a call if that does not exceed the current bet) |

Every action is validated by the server. An invalid action, a thrown error, a crash or a missed deadline counts as a failure in the statistics, and the default action is played: check if possible, else fold.

## Limits

* **Time:** each decision must finish within the table's bot time (default 2000 ms; experiments let you set it).
* **Size:** code up to 200 KB.
* **Memory:** a 64 MB V8 heap.
* **Output:** `console.log` keeps 20 lines of 500 characters per decision, visible to the host.
* **Duplicate mode:** your bot's memory is reset before every hand.
* **Normal mode:** global state persists between decisions and hands. `onEvent({type:'handEnd', result})` receives the public result: board, pots, showdown cards and net changes.
