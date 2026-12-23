# Difficulty

## 1. Flow channel: challenge against skill

Csikszentmihalyi (*Flow*, 1990, ch. 4 "The Conditions of Flow") describes optimal experience as
a balance between the challenge of an activity and the person's skill. Too much challenge for
the skill produces anxiety, and too little produces boredom. Flow sits in a channel between the
two. Because skill grows with practice, the challenge has to grow too, or the player drifts into
boredom.

Chen (CACM 2007, "Flow in Games (and Everything Else)") brings this to games:

- The listed components of flow include a challenging activity requiring skill, clear goals,
  and direct, immediate feedback. Those three are the ones a level designer controls directly.
- Different players have different flow zones (novice vs. hardcore). A single static curve
  keeps the typical player in flow and loses both ends.
- The answer is not to pile on menus of choices. Embed the choice of challenge in the core
  activity, the way a surfer chooses which wave to ride.

What this means for us:

- The curve is planned for **the intended player**. Write their
  starting skill into the Difficulty section.
- Build **embedded difficulty choices** into beats: an optional harder customer for a bonus, a
  safe route and a fast route, a stretch goal. These widen the flow channel without a difficulty
  menu, and they are the only form of adaptation that leaves the `ga` agents' measurements
  honest (see DDA below).
- The channel has slack. Chen notes we tolerate a short lack of stimulation if more is promised.
  This is why rest beats work.

## 2. Sawtooth curves

Plot attempts and recoveries alongside objective complexity. A short quiet interval after an expensive choice gives the player time to inspect consequences. A second identical quiet interval can turn into waiting. A rising sequence can work when each attempt tests a different hypothesis and failure is cheap. In endurance play a sustained plateau may be the entire point.

Example. Ask for one accurate placement, then one on a moving surface. Follow it with a slower surface and a tighter gap. Watch whether the player adjusts aim or appears to abandon a control they just learned. If errors cluster at the jump, hold speed constant while introducing the gap. Comparing those attempts tells you more than lowering every speed. Try ending on a use of mastery rather than a spike if the intended emotion is relief.

## 3. Measurable difficulty

"Hard" must mean a number. These are the measures `ga` and the playtest can produce.

1. **Delayed consequences are attributed late.** If over-lending in beat 2 sinks the bank in beat
   4, the death counts against beat 4. In a knowledge game with delayed consequences (common:
   see the "delayed consequence" rule shape), put the payoff beat right after the cause, or
   measure with the restart clear rate.
2. **Late beats are reached rarely.** Random play dies early, so later beats may have < 10
   entries and be unmeasurable. Add a noisy informed agent (informed with ε ≈ 0.3 random moves)
   that reaches every beat.
3. **Long beats look harder.** Hazard is per entry, not per minute. Compare beats of similar
   length, or report hazard per minute alongside.

**Target bands.** For the *intended player*, which we approximate with a mid-ladder agent
(informed with 1 rollout, or ε-noisy informed), and for first-time humans in the playtest:

Two anchors behind these bands, with their limits:

- Wilson, Shenhav, Straccia and Cohen (Nature Communications 2019) derive that, for learners
  trained by gradient descent on binary classification, learning is fastest at an error rate of
  about 15.87 %, roughly 85 % accuracy. This is a model result for simple two-choice tasks,
  checked on artificial learners and against earlier animal-learning data. It is a reasonable
  anchor for practise beats, not a law for whole games.
- Lomas et al. (CHI 2017) ran three experiments with more than 20,000 sessions of an online
  educational game. When difficulty was assigned at random, the easiest versions were the
  most motivating. When players chose, moderate difficulty did best. Suspense in close games
  helped. The authors suggest that educational games aim for "easy and interesting". So do not
  push teach and practise beats harder in pursuit of flow. Put the challenge in tests and the
  climax, and make wins close rather than rare.

**Margins.** A healthy informed win is close: a median margin of roughly +10 to +40 % over the
win line (ours). A margin above +60 % means the late game is a formality (Jaffe's "lame duck"
phase, see balance). A margin under +5 % means the informed policy wins only by luck. Track
how early the outcome becomes predictable. If the final result can be read off `progress()`
in the first third of the game, the remaining two thirds have no tension.

## 4. Difficulty knobs

Identify which parameter changes the decision before combining changes.

**Knowledge knobs** (difficulty comes from understanding the rule):

- temptation: how good the `K:violate` action looks in the short run (higher immediate payoff)
- consequence delay: steps between a mistake and its visible cost
- rule interaction: how many rules a decision must weigh at once
- signal clarity: how directly the clues reveal the rule-relevant property (for example
  borrower clues from obvious to subtle)
- distractors that match the misconception (red herrings)
- the margin for error around a threshold (reserve line at 20 % with ±5 tolerance, then ±1)
- the share of decisions where the rule matters, compared with neutral ones

**Load knobs** (use sparingly, never as the only source of difficulty):

**Economy knobs:** starting resources, income rate, cost of mistakes, recovery tools (loans,
undo, shields), and the size of random variance.

**Forgiveness knobs** (lower the *cost* of difficulty without lowering the challenge):
checkpoints, undo, previews of an action's effect, slower tempo, partial credit.

## 5. Dynamic difficulty adjustment (DDA)

DDA changes the game in response to how the player is doing.

- *Hamlet* (Hunicke and Chapman 2004, a first-person prototype) watches inventory statistics to
  predict when a player is "flailing" and adjusts supply and demand: a health pack appears,
  enemies get weaker or less accurate. Its two example policies keep the player around a target
  health band, about 50 % in a "comfort zone" and fighting back from 15–20 % in a "discomfort
  zone". The authors warn that DDA systems "take control away from the designer and put it in
  the hands of code".
- A pacing system can estimate each player's intensity and vary the interval between
  encounters. After the buildup, hold the peak briefly, fade it and leave 30–45 seconds of
  relief. Keep scripted finales outside the adjustment.
- Offer player-selected assistance for speed, damage tolerance and stamina. Keep the
  baseline rules as the default.

Pros: wider audience, fewer quits at walls, less tuning for skill extremes. Cons: it hides the
designer's intent; it can be exploited (play badly to get help); when noticed, it devalues
success; it makes outcome measurement meaningless if it reacts to the same signal it is meant to
measure.

| Allowed | Not allowed |
|---------|-------------|
| player-chosen assists that are visible and recorded in state (slower tempo, previews, undo) | hidden adjustments in `test`, `twist` or `climax` beats |
| pacing-side adjustment: longer rests or fewer simultaneous threats after a loss streak, in `teach`, `practise` and `rest` beats | any adjustment that changes the outcome of a knowledge rule (the misconception must fail every time) |
| between attempts: offer an easier retry of a failed beat, recorded in state | rubber-banding that rescues a failing player |
| embedded difficulty choices (optional harder goals) | randomness from wall-clock time or anything outside seed + actions (breaks `determinism`) |

## 6. Failure cost proportional to frequency

If a beat fails with probability *p* per attempt and each failure costs *L* seconds of replay,
the expected replay overhead per clear is *L · p / (1 − p)*. At *p* = 0.5 a player spends as
long replaying as playing. Rules (ours):

## 7. Recovery

- **Avoid death spirals.** A positive feedback loop where losing makes you lose faster must have
  a brake: a recovery tool whose cost teaches (borrowing from the central bank at a penalty
  rate), or a soft floor.
- **Lose forward.** After a failure, the next attempt starts with one piece of information more
  (the clue now highlighted, the line drawn on the meter).
- **Recovery is a beat.** After the first big hit (the test), the next beat lets the player fix
  the damage using the rule. That is a twist or a rest with a goal, not dead time.
- **Keep the comeback honest.** Recovery must still require following the rules. A comeback
  that random play also gets is rubber-banding.
