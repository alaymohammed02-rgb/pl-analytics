# Board and abstract games

- **Core verb** Read the shared board, commit one piece to a physical slot, then read what that placement lets the next seat do.
- **Fantasy** Run the test table at a lamp workshop or share the last weighing bench at a market. Make the last useful connection or close an order with the weights you saved.
- **Knowledge fits** Graph connectivity determines which edges actually join. Discrete weights and finite supply determine what can close an order. A cap facing the wrong seam can turn a near win into the rival's win. The heaviest weight can spoil the only open order that would put you ahead. The samples use their own versioned rules.
- **Screen** Keep the whole board and the affected corners in one overhead shot. Give the two seats different rail patterns and silhouettes. In Hinge Lights, cut a visible notch at the cap and draw each open port to the edge of its tile. In Last Weigh, set the quota and two bays on each scale, with one or two private pieces at the active viewer's edge. Use a warm paper ground, flat ink contours and a separate value for active contacts. A low idle pulse at the current seat's rail can settle into a steady outline in reduced motion.
- **Examples**
  - **Hinge Lights / 铰灯盘.** An old inland lamp workshop tests a shared 4×4 grid. A new tile rotates the tile its capped edge points at. One placement can close your light path and rewire the rival's. The whole position and both objectives are public.
  - **Last Weigh / 合秤收摊.** Two stallholders fill three two-bay orders at a covered market. A closed order pays only if its weights add to the posted quota. You see your own weights, the occupied bays and how many pieces the rival holds. Show the next order you could finish with the piece you kept back.
- **First minute** Start Hinge Lights with one obvious empty cell by your rail. Select it, point its cap and place. Watch the next move stay outlined until you answer it, then try a cap that turns an already placed neighbor. In Last Weigh, pick a weight from your sleeve and drop it into an open bay; read the remainder on the scale, see the private replacement arrive, then watch the other seat's follow-up. The first deliberate placement is a 30-second playtest target.
- **Tension** In Hinge Lights, an easy path might let the other seat rotate the same hinge next turn. Preview the closed seam, the turned neighbor and both affected paths. In Last Weigh, use the right weight now or save it for a larger order; show the known remainder and score change for the selected piece. Future draws and the rival's weights stay face down.

## Five visible responses

| State | What the player sees | Boundary |
|---|---|---|
| Select | Raise only the selected piece or ghost. Show the cap tabs or eligible bays in the board plane. Keep the target preview under the pointer or focus. | Selection and preview stay in the view. They change neither the turn nor the random stream. A private selection stays on its seat's view. |
| Place | Seat the piece in the marked cell with a dry click. Let the neighboring hinge turn or let the scale arm settle before the next emphasis. | Resolve the action once. Soft-snap only from a gutter into an unambiguous, visibly marked target. Over an occupied cell or beyond the board, return the piece to its origin. |
| Reject | Keep the rejected target in view, put a stop mark on the occupied cell or unavailable bay, and return the piece. Use a short reason at focus and a steady mark in reduced motion. | Keep the board, turn, score, remaining supply and random stream. A valid over- or under-weight placement still fills its bay. |
| Hand off | Move a solid arrow from the old seat rail to the new one; hold the last accepted board change until the next accepted placement. In shared-device private play, close the old sleeve before offering the new one. | The next seat is determined by the rule state. The handoff overlay and animation have no effect on action order. |
| Settle | Hinge Lights lights the actual connecting path and its two rails. Last Weigh stamps each closed order in board order and moves the credited weights to the seat totals. Both leave the final board and rematch control in view. | The result and score are already final when these cues begin. Skip and reduced motion retain the full explanation and result. |

- **Ceremonies** A connection sweeps from the feeding rail to the far rail and holds on the final cap. A double connection holds both rail patterns. At the market's close, walk the three scales from top to bottom, with a quiet stamp for zero and one short click for each credited weight. A broken seal stays visible on the order that missed.
- **Playable trials** From the same six-move Hinge Lights position, point the cap in `a4` east to protect A's connection or south to feed B's. For Last Weigh, restore after the fifth parcel and try both weights at the last bay to change the winner from B to A. Test an occupied-cell attempt between snapshot and placement. Frozen rules, paper replays and nearest references
- **Traps** Dropping over a forbidden cell silently moves to a different one. Revealing the next weight in the hover preview erases the choice to reserve a piece. Hiding board changes under a winner modal makes the outcome hard to explain.
- **Edu trap** A question about connectivity or sums between turns breaks the loop. Let the wrong seam route the light to the other rail, or let the wrong weight seal the order for zero.
- **Later** Teach the reply with a replay of the final hinge or rejected order. Add layout and quota families after the first decisive choice and both endings survive uncoached play.

Genre card · Original rule specification `board-and-abstract@1.0.0`

Both matches use two seats, `A` and `B`. They alternate after each accepted placement. The default opener is `A`. An ordinary rematch resets the board and alternates the opener. A replay uses the recorded opener, scenario and seed. The sections below specify the starting scenarios, handoff and natural endings. Use these rules when implementing the two matches.

## Hinge Lights — Read, turn, connect

**Hook.** “I can turn a tile by placing the next one.” A capped edge shuts one seam and can turn a neighbor. The opening shows a warm workbench with the north–south and west–east rails traced into the wood. The moment to watch is a hand pausing over the last cap as the two possible light paths diverge.

| Contract | Frozen behavior |
|---|---|
| State | A 4×4 `board` in row-major order, columns `a`–`d` left to right and rows `1`–`4` top to bottom. Each entry is `null` or its sole capped side, one of `n`, `e`, `s`, `w`. Reset to 16 empty cells. Each tile is neutral and its other three ports are open. Store `startSeat`, `activeSeat`, `ply` (accepted placements, initially 0), `endCause`, `winner` and the last accepted public events. `endCause` and `winner` start at `null`. |
| Action | `place-<cell>-<cap>` (type `place`), e.g. `place-a4-e`. The active seat can choose any cap at any empty cell. A cap pointing off the board is legal. There is one tile per cell, inexhaustible supply and no pass. |
| Commit | Set the new tile's cap. If the orthogonal neighbor in that cap's direction already has a tile, rotate its cap once, clockwise `n → e → s → w → n`. That turn stops at the neighbor. Increase `ply` once. Evaluate both axes on the resulting board, then hand off only if play continues. |
| Connectivity | A seam joins two orthogonally adjacent tiles only if both facing ports are open. A perimeter rail joins its edge tiles where their outward ports are open. Trace A from north to south and B from west to east through the board seams. The other rails cannot act as shortcuts. The two paths may share tiles. For a reproducible display path, use shortest paths, queue entry cells in left-to-right order for A and top-to-bottom order for B, and visit neighbors in `n, e, s, w` order. |
| Ending | Exactly one connection wins for that axis's seat, even on the other seat's turn (`endCause: connected`). Two connections on the same commit draw (`double_connection`). If neither connects and the 16th tile is down, draw (`full_board`). Check both connections before checking capacity. Set `activeSeat` to `null` on every ending. |
| Visibility | Everybody sees the caps, both axes, the seat to move, the accepted placement and any rotated neighbor. The preview can compute both paths from public state. No draw or private rule data affects this sample. |

**Rhythm.** One move at a time with room to think. Open with an unopposed rail extension. After the reply, point to the hinge that can change two seams. The first commitment shows the tile seat visibly. Later, show both projected rail paths before a decisive commitment so the other player can call the danger. Light the winner's path through the actual ports, then leave its two rails lit and both seats' outcomes readable. If both axes connect, hold both patterns. A full-board draw highlights two distinct gaps at the partial paths when there are legible gaps, with both unfinished rails still visible.

**Rule IDs.** `HL1` = placement and one neighbor turn. `HL2` = reciprocal seam and rail ports. `HL3` = priority of the two path checks over capacity. These describe a fictional electrical test board with binary connectivity.

## Last Weigh — Commit, refill, close

**Hook.** “A heavy weight can ruin an order you were about to win.” Two sellers lean over a market counter with three shallow scales. Watch the pointer pass the quota notch and the seal fail while the other seller keeps the weight that would have fit.

| Contract | Frozen behavior |
|---|---|
| State | Three fixed `orders` in row order `r1`, `r2`, `r3`, quotas `3`, `4`, `5`, each with two initially empty bays. A filled bay records `{seat, weight}`. Per seat, store two fixed hand slots numbered `1` and `2`, with `null` for an empty slot. The private bag is a sequence over the multiset `[1,1,2,2,2,2,3,3]`. Also store `startSeat`, `activeSeat`, `ply`, `endCause`, `winner` and the last accepted public events. Public scores and order status are derived from filled bays. |
| Deal | Use the shared seeded RNG for Fisher–Yates, starting with the listed multiset and swapping indices `i = 7…1` with a uniform integer from `0…i`. Draw from index 0 forward. Deal slot `1` to opener then other seat, then slot `2` in the same order. Record the seed and opener in the host replay. The vectors below use a preset bag order for a rule probe. |
| Action | `pack-<slot>-<row>` (type `pack`), e.g. `pack-1-r2`. The active seat can use any occupied slot on any order with a vacancy; fill the lowest empty bay. Either seat can fill both bays of an order. An over- or under-weight close is legal. There is no pass. |
| Commit | Reveal the placed weight and contributor. Vacate that hand slot and increase `ply`. Close the order immediately if both bays are full. If this is the sixth placement, end the match before any refill or handoff. Otherwise, draw into the vacated slot if the bag has a piece, then hand off. An empty bag leaves the slot empty and play continues. The starting supply guarantees another weight for each seat's three turns. |
| Scoring | A row with two pieces and sum equal to quota credits each weight's value to its contributor. If the sum misses, both get zero. The first piece alone earns zero. Sum credits across closed rows for `scoreBySeat`; two pieces from the same seat both count. At six placements, `endCause` is `all_orders_closed`; the higher total wins, tied totals draw, and `activeSeat` becomes `null`. |
| Public view | Quotas, occupied bays with weight and contributor, `scoreBySeat`, both hand counts, bag count, start/active seat, `ply`, ending, and public events from accepted moves. A shared spectator sees only this projection. |
| Seat view | Add only the viewer's own two hand slots. Project refill as a public count change and deliver its face to the recipient alone. Keep undealt order, opposing faces, seed, RNG, and host snapshot/hash within trusted replay or evaluation. Unspent weights stay private after settlement. |

**Rhythm.** Start with a choice between opening an order and keeping a useful weight in reserve. Every move follows the same short cadence: seat the weight, show the new remainder or seal, tuck a private replacement into the sleeve, light the next seat's arrow. The bag going empty changes the cadence to one dry placement per seat. At the sixth placement, close the last scale and then stamp `r1`, `r2`, `r3` in that order. Put each credited weight under its seat symbol, mark misses with an outlined zero seal, and keep the totals and end verdict on the board. Skipping the count shows the complete settled ledger. Counting reads the same credits as the score, so replaying the ceremony leaves the result intact.

**Rule IDs.** `LW1` = commit and reveal before refill. `LW2` = exact quota and contributor credits. `LW3` = stop on six placements regardless of bag count. These are fictional market orders with integer weights and no measurement error.

## Paper replays

`prefix` uses the default opener `A`. `moves` is a complete sequence with alternating seats. A branch applies its final action to the same saved prefix. The labels describe expected transitions from this spec.

```json
{
  "version": "board-and-abstract@1.0.0",
  "hingeLights": {
    "prefix": ["place-a1-w", "place-d4-s", "place-a2-e", "place-c4-s", "place-a3-e", "place-b4-s"],
    "invalid": "place-a1-e",
    "branches": [
      {"action": "place-a4-e", "endCause": "connected", "winner": "A"},
      {"action": "place-a4-s", "endCause": "connected", "winner": "B"}
    ],
    "edges": [
      {"moves": ["place-a1-s", "place-d4-n", "place-a2-e", "place-c4-n", "place-a3-e", "place-d3-e", "place-a4-w", "place-b1-w"], "endCause": "connected", "winner": "A"},
      {"moves": ["place-c2-s", "place-c1-e", "place-d4-e", "place-a1-s", "place-c3-w", "place-b3-w", "place-d1-w", "place-a2-e", "place-d2-n", "place-b2-w", "place-d3-e", "place-b1-e"], "endCause": "double_connection", "winner": null},
      {"moves": ["place-c1-w", "place-c2-w", "place-d4-s", "place-b4-e", "place-a2-w", "place-a1-w", "place-d1-s", "place-a3-n", "place-d3-s", "place-a4-n", "place-c3-s", "place-b2-w", "place-d2-n", "place-b3-s", "place-b1-w", "place-c4-n"], "endCause": "full_board", "winner": null}
    ]
  },
  "lastWeigh": {
    "bag": [1, 2, 2, 3, 1, 3, 2, 2],
    "prefix": ["pack-1-r1", "pack-1-r1", "pack-2-r2", "pack-1-r3", "pack-2-r2"],
    "invalid": "pack-1-r2",
    "branches": [
      {"action": "pack-1-r3", "endCause": "all_orders_closed", "winner": "B", "scoreBySeat": {"A": 5, "B": 7}},
      {"action": "pack-2-r3", "endCause": "all_orders_closed", "winner": "A", "scoreBySeat": {"A": 5, "B": 2}}
    ],
    "edges": [
      {"moves": ["pack-1-r1", "pack-2-r2", "pack-1-r1", "pack-1-r3", "pack-1-r2", "pack-1-r3"], "endCause": "all_orders_closed", "winner": null, "scoreBySeat": {"A": 0, "B": 0}}
    ]
  }
}
```

**Read the prefixes.** Hinge Lights has caps `a1:w a2:e a3:e` up the left and `b4:s c4:s d4:s` across the bottom. A acts next at `ply: 6`. The east cap at `a4` turns `b4` from south to west and leaves the north–south path open. The south cap instead shuts A's last exit, since the other south-facing ports are already capped, and completes B's bottom row. The first edge case isolates the turn itself. B's `b1:w` turns `a1:s` to `a1:w` and lights A's full column. Hold the prefix fixed and suppress just that rotation in a rule probe. Play should continue with neither axis connected.

Last Weigh starts with A's slots `[1,2]`, B's `[2,3]`, and four bag pieces. After `ply: 4` the bag is empty and both seats still hold two weights. At `ply: 5`, `r1` is exact with A's `1` and B's `2`, `r2` is exact with two A weights of `2`, and `r3` holds B's `3` in its first bay. A has `[1,null]`, B has `[2,3]`, and the public total is `5–2`. B's `2` completes the row and adds `5` for B. B's `3` leaves an over-weight row and the `5–2` total stands. To probe `LW2`, raise only the last quota from `5` to `6` in the same fixture: the `2` branch then misses and the `3` branch earns six for B.

**Counterexample.** A mockup automatically redirects a drop on closed `r2` to the neighboring `r3` and completes the order. In the given prefix, the same gesture should keep `5–2`, `ply: 5`, B's hand and the last placed bay unchanged. Put the stop mark under the drop, leave B's rail active and let B intentionally choose `r3`. That one case distinguishes forgiving hit targets from a different strategic choice.

**Slice comparison.** Check whether a newcomer can point to the changed seam or last scale, identify the next seat without audio and explain who won with the board still visible. Repeat with both locale tables and reduced motion. Verify the two opposite outcomes, the seat-swapped trace and snapshot continuation in browser and runner. Check that a view can infer only what the game's public counts and its own hand allow.

Allow a small placement tolerance around each target, leave the last move marked, and tally one item at a time. Ground the comparison in the published game rules and check these choices in play.

In Hinge Lights, the board marks the last cap and lights the connected path when it completes a win. Keep both marks on screen so a spectator can point to the move that settled the match.

Reference: Santorini’s immediate win after a move up to level three. [Classic English rulebook, `2017.02.05`, p. 1](https://cdn.shopify.com/s/files/1/0246/2190/8043/files/Santorini_-_Rulebook_-_Print_-_2017.02.05_WEB.pdf?v=1702056099#page=1). © 2016 Roxley Games, all rights reserved.

In Last Weigh, the placed weight is visible before any refill from the hidden bag. The result holds each row’s settled quota beside the seat’s total so a spectator can trace where the points came from.

Reference: Lost Cities’ visible commitment before a hidden refill and its scoring across separate expedition rows. [English rulebook, six-expedition edition, printing `691821-02-280618`, pp. 2–4](https://cdn.shopify.com/s/files/1/0104/6331/3977/files/691821_LC_Card_Game.pdf?v=1780594003#page=2). © 1999 and 2018 Franckh-Kosmos and © 2018 Thames & Kosmos, all rights reserved.
