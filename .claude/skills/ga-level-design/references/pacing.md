# Pacing

## 1. Intensity curve

Schell (*The Art of Game Design*, 3rd ed., ch. 17 "Experiences Can Be Judged by Their Interest
Curves") treats an experience as a curve of the player's interest over time and judges it by
its shape. Plan a buildup, a short sustained peak, a fade and 30–45 seconds of relief before
the next buildup in fast action. Vary the spacing to keep peaks from becoming predictable,
give players time to recover and avoid a long wait with no decision.

Draw the curve for the whole session before you write the level data: one point per beat, with
intensity on a 1–5 scale, next to intendedDifficulty.

Shape rules (ours, consistent with the sources above):

Intensity knobs, independent of difficulty: tempo of events, audio density, number of moving
things on screen, visible stakes (a crowd growing), countdowns, music layer, camera proximity.
A rest beat can be visually calm while the next threat is foreshadowed (a headline, a rumour).

**Difficulty against intensity.** They usually move together, but not always:
- a *test* can be quiet and tense (the decision is hard, the screen is calm);
- a *rest* can be visually busy (celebration) while being trivially easy;
- a *teach* beat must be low on both.

Tension comes from *uncertainty about an outcome the player cares about*. Build it with:

- **Visible stakes:** show what will be lost (coins in the vault, the crowd at the window).
- **Foreshadowing:** announce the threat before it arrives (rumour on day 6, run on day 7). The
  player then spends the waiting time preparing, which is where the rule gets applied.
- **Close outcomes:** Lomas et al. (2017) found suspense in close games motivating. Aim for
  informed wins with small margins (see difficulty.md, margins).
- **Delayed resolution with a clock:** maturities on a known day, a timer the player can see.

## 3. Session length planning

`sessionMinutes` comes from the clarify round (the four always-asked questions include session
length and device). Genre cards assume a 15–20 minute build. Budget:

| Part | Share of session | For 18 min |
|------|------------------|-----------|
| first beat (teach) | 5–10 % (≤ 2 min) | 1.5 min |
| other teach / practise beats | 35–45 % | 7 min |
| tests and twists | 25–30 % | 5 min |
| rests | 8–12 % | 1.5–2 min |
| climax | 10–15 % | 2–2.5 min |
| denouement / recap | ≤ 5 % | 0.5 min |

- Beats: 6–10 for 15–20 minutes. Average 1.5–3 minutes each. Under 1 minute is hard to
  measure, and over 4 minutes usually hides two beats.
- New-concept rate: ≤ 1 per 2 minutes averaged over the session. Total concepts for a 15–20
  minute game: about 6–10.
- `minutes` per beat must sum to `sessionMinutes` within ±10 %. The blind playtest reports
  actual times. A beat that runs > 1.5× its plan is a pacing defect even if it is not too
  hard.
- If a session must be interruptible (phone, classroom), end beats at natural save points and
  keep any beat ≤ 3 minutes.

## 4. The first meaningful attempt

Time the gap between seeing an opportunity and being allowed to act. In a handling game, offer room to try a bad turn before introducing a penalty. In a mystery, an early contradiction can give purpose to a longer period of reading. Check whether players inspect the relevant clue by choice or scroll only to find a way forward.

## 5. Watch the next attempt

A lucky first win followed by the same automatic choice can conceal an empty system. Change one readable condition and observe whether the player changes tactics. Compare the moment of recovery, any new cost and how long the player waits before trying again. If expertise eliminates most of the activity, decide whether speed, expression or a new problem should sustain it.

## 6. Goal visibility

- Give the immediate objective a clear priority in the beat. Describe it in the level data.
  Show it at the target, on a matching instrument or in a consistent part of the HUD.
  If the cue uses text, use the active locale and name a checkable outcome, such as
  “Keep both workstations powered.”
- The long-term goal (win condition) and progress toward it are always one glance away.
- When the beat changes, the goal changes with a visible transition (≤ 2 s, not modal).
- The goal must be checkable from the screen. If the player cannot tell whether they are
  meeting it, it is not a goal.
- Subgoals may chain within a beat (serve the queue → close the day), but only the active one
  is emphasised.
- Show the goal *in the world* when possible: three open spaces in a delivery tray, a flag on the map, or a
  target band on an instrument.
