# Player flow (动线)

1. **Screen flow**: which screens and states exist and how the player moves between them.
2. **Interaction flow**: the physical cost of the core loop (clicks, keys, pointer travel, choices).
3. **Spatial flow**: how the eye (and the avatar, if any) is led through the space.
4. **Information flow**: what the player must know at each moment, and where it is.

---

### Inventory

List every screen, then every state inside the play screen. A learning game in a browser
usually has:

| State | Entered by | Must show | Exits |
|-------|------------|-----------|-------|
| `boot` | page load | first meaningful frame within 1 s of load (a static scene, not a spinner) | `play` automatically |
| `title` (optional) | boot | title, one "Start" button that is also the default key (Enter/Space) | `play` |
| `play.await` | any resolve finishes | goal, options with costs, meters | `play.resolve`, `pause` |
| `play.resolve` | an action | the world answering (motion, sound, number deltas) | `play.await`, `play.event`, `summary`, `ending` |
| `play.event` | rule-driven interrupt (rumour, run, default) | what happened, why it matters, what the player can do | `play.await` |
| `play.confirm` | heavy/fatal action (see hud-ui §4) | the consequence in numbers, safe option focused | back to `play.await`, or `play.resolve` |
| `summary` | end of turn/day/beat | what changed and why (ledger), next goal | `play.await` |
| `ending.won` / `ending.lost` | `status()` changes | cause line, the moment it went wrong, what would have helped, replay | `play` (new run) |
| `pause` / `settings` | Esc, a gear button | resume, text size, motion, sound, controls | previous state |

Skip `title` unless the person asked for one: the game accessibility guidance (basic) ask that
the game can be started "without the need to navigate through multiple levels of menus".

### Rules for the diagram

Write the diagram as Mermaid so it lives in the repo and diffs:

```mermaid
stateDiagram-v2
  [*] --> play_await: first frame (≤1 s)
  play_await --> play_resolve: routine action (1 click / 1 key)
  play_await --> play_confirm: heavy or fatal action
  play_confirm --> play_resolve: confirm
  play_confirm --> play_await: cancel / Esc
  play_resolve --> play_event: rule interrupt
  play_event --> play_await: acknowledge by acting, not by "OK"
  play_resolve --> summary: end of day
  summary --> play_await: next day
  play_resolve --> ending: status() != playing
  ending --> play_await: replay (1 click)
  play_await --> pause: Esc / gear
  pause --> play_await: Esc / resume
```

Under the diagram, a transition table: `from | trigger | to | what the player sees | ≤ ms`.

---

### Count it

| Action | Trigger | Clicks | Keys | Pointer travel (px, from last action) | Options in view | Words to read first | Feedback ≤ 100 ms? |
|--------|---------|--------|------|------|------|------|------|

Count everything the player must do, including opening a panel, switching a tab, scrolling,
closing a toast, or dismissing a modal. Each of those is a click.

**Targets.**
- Core action (done every turn): 1 click or 1 key, no scroll, no panel switch.
- Any action done more than once per turn: ≤ 2 interactions.
- Repeated actions have a keyboard shortcut shown on the button (`[A] 收下存款`).
- No action requires more than one decision screen. If it needs parameters, offer the 2–3
  sensible presets as separate buttons rather than a form.

### Pointing time: size and placement

Shannon formulation (MacKenzie 1992): movement time `MT = a + b · log2(D/W + 1)`, where D is
the distance to the target and W its width along the direction of movement. The log term is the
index of difficulty (ID, in bits). Mouse throughput (ID/MT) in studies that followed pointing-device standard 9241-9
fell in the range 3.7–4.9 bits/s (Soukoreff & MacKenzie 2004), so ~0.2–0.27 s per bit.

| Target (W along movement) | Distance D | ID (bits) | ≈ MT at 4.3 bits/s |
|---|---|---|---|
| 200 px wide button | 300 px | log2(2.5) = 1.32 | 0.31 s |
| 160 px | 600 px | log2(4.75) = 2.25 | 0.52 s |
| 48 px (a button's height, moving vertically) | 600 px | log2(13.5) = 3.75 | 0.87 s |
| 24 px icon | 600 px | log2(26) = 4.70 | 1.09 s |
| 24 px icon | 1200 px | log2(51) = 5.67 | 1.32 s |

(MT ≈ ID / throughput; the intercept `a` is ignored, so these are relative, not absolute.)

What it means in layout:
- **Put the actions where the eye and pointer already are**: next to the object being decided
  on (the customer card), not in a far toolbar. Object first, then its verbs beside it.
- **Make frequent targets big along the axis you approach them from.** A wide button in a
  bottom bar is easy to hit when moving down, harder when moving sideways.
- **Keep the persistent turn button (end day) in a fixed place**, so the motion becomes
  habitual; never move it between turns.
- **Never put a destructive action where a frequent one was a moment ago**, or adjacent to it
  (< 8 px gap). Habitual motion then becomes a misclick.
- **Browser edges are not infinite targets.** In a windowed browser the pointer leaves the page
  at the edge, so the classic "corners are free" rule from desktop OS menus does not hold. Keep
  ≥ 16 px margins.
- **Touch:** W ≥ 44 CSS px (see `hud-ui.md` §10); the finger hides the target, so feedback must
  appear outside the finger's footprint (above, or as a world reaction).

### Choice time: how many options

Choice reaction time grows with the information in the choice: `RT = a + b · log2(n + 1)` for n
equally likely options (the 1952 and 1953 choice-time studies). The decision term in bits:

| Options in view | log2(n+1) | vs 4 options |
|---|---|---|
| 2 | 1.58 | −32 % |
| 4 | 2.32 | — |
| 7 | 3.00 | +29 % |
| 12 | 3.70 | +60 % |

The law holds for options the player already knows. For unfamiliar options the player scans
and reads them one by one, which is roughly linear in n and much worse. So for a first-time
player:

- **≤ 4 kinds of action at the start** (also matches the ~4-chunk working-memory limit, Cowan
  2001). Count action types, not targets: eight cells that take the same verb are one kind, and
  the idle action does not count. **≤ 7 in view at any decision point** (house rule).
- **Contextual actions**: show the verbs for the selected object only; global actions stay in
  one fixed group.
- **Unequal frequencies**: the most likely right action gets the most weight (size, position,
  default focus), but never pre-select a heavy action.
- Grouping helps only if the group names are obvious to a beginner; do not hide a needed
  action behind a menu to pass the count (that adds a click and a recall step).

### Interaction cost summary per turn

`turn cost = Σ clicks + Σ keys + Σ movement times + Σ decision terms + words read / reading rate`.
English adult silent reading averages 238 words/min for non-fiction (Brysbaert 2019), i.e.
~4 words/s; a 40-word panel costs ~10 s, a third of the 30 s first-action budget. (No verified
average for Chinese characters per minute was found; measure it in playtests.)

---

## 3. Spatial flow: leading the eye and the avatar

Eyes go to differences: of value (light/dark), colour, shape, size and above all motion
. Use them as a budget: **at any moment one thing should win
the competition for attention: the thing the player should act on now.**

Tools, from strongest to subtlest:

Checks you can do on a screenshot:
- **Squint/blur test.** Blur the t0 screenshot (Gaussian σ ≈ 8 px at 1080p, house rule). The
  region that still stands out should contain the primary action. If the logo, a decorative
  window or the HUD frame wins, re-value the scene.
- **Grey test.** Desaturate: the interactive and danger states must still be distinct
  (colour-blind safety, see accessibility.md).
- **First-fixation guess.** Ask a person what they look at first in the t0 shot after 1 s;
  it should be the thing to do.

---

## 4. Information flow

For every moment in the core loop, list what the player must know to make the decision well.
Six questions; each answer must be **on screen at the moment of decision**, not in a manual,
not in an end screen:

Rules:
- **Recognition over recall** (Nielsen heuristic 6): the player never has to remember a number,
  a rule or a limit from an earlier screen to decide now.
- **World first, numbers second, words last** (ga-game-design feel rules); but the number
  must exist for every meter that can end the game.
- **No information only after the fact.** If the end screen explains a loss with a number the
  player could not see while playing (bank-run's fire-sale losses), that number belongs on the
  button or in the HUD.
- **One new concept per beat**, at most two new controls in the first minute (ga-game-design).
- **Messages queue**: one toast at a time, ≥ 1 s per 4 words to read (house rule, from the
  ~4 words/s reading rate), never over the decision area, and a scrollable log keeps them.
- **The cause of every loss is visible at the moment it happens** (ga-game-design); the ending
  screen repeats it and points at the decision where it started.
