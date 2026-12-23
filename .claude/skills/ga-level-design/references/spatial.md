# Spatial level design

This applies when the game has space: a map (turn-strategy, roguelite rooms), a scene to search
(investigation), a lobby or floor (management-sim), a board or network (builder-route,
logic-puzzle), or lanes (timing-arcade). Even a single-screen game has a spatial layout: the
screen itself is the level. Skip this file only for pure menu or story games.

## 1. Mental maps: Lynch's five elements

Kevin Lynch (*The Image of the City*, 1960) found that people build mental maps of a city from
five kinds of element: **paths** (routes they move along), **edges** (boundaries that are not
paths: walls, shorelines), **districts** (areas with a recognisable character), **nodes** (points
of focus where paths meet) and **landmarks** (reference points seen from a distance). Totten
(*An Architectural Approach to Level Design*, 2nd ed., in the section on organising sandbox
spaces) applies them to game levels.

| Element | In a Game-Anything world |
|---------|----------------------------|
| path | the route a customer, unit or signal travels. Keep it readable as a line on screen |
| edge | the board's border, a counter between staff and public, the gap between platforms |
| district | zones with distinct roles and looks: the warm-up court, the track and the equipment shed |
| node | where decisions happen: a workstation, a junction or a contested tile |
| landmark | a recognizable reference such as a clock tower, painted stair or damaged antenna |

Rule: guide the eye to the decision point. Use a landmark for an area the player navigates,
a consistent origin or scale for a device they inspect, and route cues for large networks.

## 2. Critical path and optional space

- The **critical path** is the shortest sequence of locations and actions that completes the
  beat's goal. Draw it on the layout sketch. It must be readable without guessing: the next
  step is visible from the current one.
- Optional space (side routes, bonus customers, hidden clues) is where embedded difficulty
  choices live (difficulty.md §1). Mark it clearly as optional, and make the reward visible
  before the cost is paid.
- Keep critical-path length per beat proportional to the beat's `minutes`. Backtracking on the
  critical path is a pacing defect unless the backtrack itself teaches something (the room is
  now different).

## 3. Sightlines and goal visibility

- **Show the goal before the path.** At the start of each beat the target (exit, flag, the
  threatened building, the target band on a graph) is in view or pinned in the HUD. A player
  who can see where they are going plans. A player who cannot see it wanders.
- **Frame the first view.** Frame the first actionable object and where an action can send the player, signal or item.
  A close-up, board view or moving camera can each do this.
- **Reveal threats before they act.** An enemy, a queue or a rumour is visible at least one
  decision before it can hurt the player, so a loss is always legible.
- **Use leading lines** (roads, light, colour gradients, moving particles) toward the node that
  matters now.

## 5. Readability

Dan Taylor's GDC 2013 talk "Ten Principles for Good Level Design" opens with a principle that a
good level is fun to navigate: the player should always know where to go. Concretely:

## 6. Spatial pacing

- Alternate open and enclosed areas (or calm and busy screens) to mirror the intensity curve. A
  rest beat is a calm, open space with the payoff in view.
- Place the first appearance of a new element where the player has room and time: no threats
  in the same frame.
- Reuse a space under new conditions for twists (the same lobby on the run day). Familiar
  space with new rules makes the twist legible.
