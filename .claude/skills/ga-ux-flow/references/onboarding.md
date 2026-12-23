# Onboarding

## The first two actions

Compare a cold start with a returning player. Mark when the world becomes legible, when input is accepted, when the player attempts a purposeful action and when the game acknowledges it. A long gap before pressing can indicate uncertainty or deliberate planning. Ask what they were deciding.

Try the opening without instructions once. Keep controls legible during the normal run. Observe whether a silent idle run accidentally triggers the same completion cue as a deliberate attempt. If it does, a player may never discover the action.

## Teach by doing

- **Show → try safely → prove it.** Introduce one ability at a time; let the player try it
  where it cannot hurt; then present a situation that needs it .
- **The first situation has one sensible answer.** Bank-run day 1: a depositor, one button
  "收下存款". The point of the first action is to learn the verb and see the answer, not to
  test judgement.
- **The second situation introduces the first real trade-off** with its cost on the button.
- **The first failure risk arrives telegraphed and survivable**: the warning shows, the
  player has a turn to react, and a mistake costs part of a meter, not the run.
- **Learning through play** is the design philosophy Miyamoto describes for World 1-1: the
  level is built so the player understands "gradually and naturally"; the first enemy is the
  one you can defeat by the move you already know.
- **Safe space to experiment.** The bank-run tester pressed "关门谢客" "as an experiment" and it
  decided the game. Players experiment; make experiments cheap: preview, undo within the turn
  (the Game API's `snapshot`/`restore` make this free), or a practice day. game guidance intermediate:
  "Include a means of practicing without failure".

## Affordances and signifiers (Norman)

From *The Design of Everyday Things* (Norman, revised 2013, ch. 1–2):
- **Affordance**: what an object lets you do. **Signifier**: the perceivable sign of where and
  how to act. On a screen almost everything is a signifier problem: a canvas sprite affords a
  click only if the code made it a hotspot, and the player knows only if something signals it.
- **Discoverability, feedback, conceptual model, mapping, constraints** are the other levers.
- **Gulf of execution** (how do I do what I want?) and **gulf of evaluation** (did it work, what
  happened?) are the two gaps to close: signifiers and previews close the first, immediate
  feedback and cause lines close the second.

Applied to a web game:

| Element | Signifiers it needs |
|---------|---------------------|
| DOM button | raised/filled shape, `cursor: pointer`, hover and pressed states, visible focus ring, verb label |
| Canvas hotspot | hover outline or glow; idle pulse when it is the thing to do; cursor change; the same hotspot is a `[data-ga-action]` element |
| Draggable/sliding thing | do not rely on drag; give buttons (web accessibility criterion 2.5.7) |
| Disabled action | stays in place, greyed, with the reason ("金库不够：还差 6") rather than vanishing |
| Limited action | uses left on the face ("今天还可 1 次") before the first use |
| Dangerous action | danger style **plus** an icon and the cost in words, never colour alone |
| Meter | number, limit, threshold mark; see hud-ui §6 |

Mapping: controls sit next to what they control; a rate dial goes up/right for "more"; the
order of buttons follows the order of the decision (look → choose → commit).

## Progressive disclosure

Show what is needed now; reveal the rest when it becomes useful (NN/g, Nielsen 2006: put
everything frequently needed on the initial display, keep it short, make the path to the rest
obvious, ≤ 2 levels).

## Tutorials that do not block

- **Never freeze the game behind text.** No "Next, Next, Next" modals. game guidance basic: "Allow
  players to progress through text prompts at their own pace"; "Include interactive tutorials".
- **Anchor the prompt to the object**, next to the action it refers to, as a verb + object
  ("收下这笔存款"): ≤ 12 English words / ≤ 20 CJK characters (house rule).
- **Dismiss by doing.** The prompt goes away when the player performs the action, not by an OK
  button.
- **One instruction at a time.** Two prompts on screen = neither is read.
- **Escalate only when the player stalls** (house rule, tune with playtests): after the first
  two prompted actions, 5 s idle at a decision with an obvious action → pulse the primary action;
  10 s → show the anchored prompt;
  20 s → point at it (arrow/hand). Reset on any input. Never escalate during reading of an event.
- **Skippable and replayable.** A returning player skips; anyone can reopen the controls and
  the current goal (game guidance intermediate: "Indicate / allow reminder of controls", "...of current
  objectives during gameplay").
- **Contextual help at the moment of need**, e.g. the first time the vault drops under the
  reserve line, a one-line note anchored to the line, once (game guidance intermediate: "Include contextual
  in-game help / guidance / tips").

## Time to first purposeful action

Time the first intentional input from the first interactive frame. Count skipped intros separately. Compare the shortest and longest cases. A player hunting for a clickable area may need a signifier, a player afraid to risk a precious resource may need a preview, and a player tapping through an animation may need earlier input handling. Shorter reading time alone does not show greater comprehension.
