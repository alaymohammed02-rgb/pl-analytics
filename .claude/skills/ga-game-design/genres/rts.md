# Real-time strategy (RTS)

- **Core verb** Dispatch workers, build supply, scout and issue simultaneous field orders.
- **Fantasy** Keep a mobile expedition supplied long enough to capture a contested field station.
- **Knowledge fits** Operations research and geography power gathering, travel and tempo. Shorter
  worker cycles increase deployable capacity. A bigger force can arrive late if its staging and
  replenishment cycle is longer than the opponent's.
- **Screen** Use a scrolling field or fixed arena. Show paths and interrupted orders on the map with the unit that received them.
- **Examples**
  - A 1700s expedition gathers timber for one hill station before a rival closes the approaches.
  - Guide settlers across a science-fiction frontier. Competing supply networks and simultaneous objectives span several maps.
- **First minute** Order one worker to a visible seam, then send the scout to the flagged ridge.
  Both act while the rival starts crossing.
- **Tension** Dispatch workers to a dense remote deposit or take the nearby thin seam and reinforce
  sooner. Scouting shows which opening the rival might contest.
- **Feel** An order draws its route and gives one short acknowledgement. Longer paths show where the
  unit is trying to go when blocked.
- **Ceremonies**
  - An approaching wave is revealed in silhouette on the ridge, with a horn before it arrives.
  - The captured station sends a visible signal to the workshop and crews answer in chorus.
- **Playable trial — Orchard frost response**
  - **Decision.** Order scarce crews to shield saplings or open warm-air paths. Night winds and travel times determine which rows stay above the damage limit.
  - **Evidence.** Reverse wind for the same orchard and replay one set of timed orders. Mark which tree rows now need crews first. Include the first meaningful choice and finish through a result and retry with ordinary controls.
  - **Environment.** Provide crew assignments, public forecasts and measured temperatures. Score surviving trees on new wind and terrain pairs. Compare informed and baseline runs with matching seeds.
  - 类型拆解与切片对照
- **Traps** Autonomous retargeting and unseen casualties make a strong economic decision feel
  arbitrary.
- **Edu trap** A resource-allocation quiz between fights strips out real-time opportunity cost. Make
  travel, stock and order timing jointly determine whether the force can arrive and hold.
- **Later** Add fog and adaptive base building after order handling and simultaneous economy hold
  under load.

## Three production systems, three ways to take initiative

1. Give three land teams different production, tools and units. Keep their economic and tactical plans distinct while cutting redundant input.
2. Select, rally and position in seconds. Over minutes, gather, scout, open production and answer pressure. Shift plans and territory across a match.
3. Spend the same resources on research, scale or immediate force. Give a spotted rush a viable defense. Let terrain, unit size and pathing change the response.
4. Use separate challenges for counter choices, shortcuts and pressure, then join gathering and scouting in a first controlled match.
5. Offer a demanding one-on-one setting and lower-execution modes. Overlap expansion and stoppable attacks so a scout changes the next move.
6. Start with resource and damage tables. Check matches and replays, player and expert feedback, win rates by skill tier and map effects.
7. Make rallies and production visible where they take place. Test unit shapes from the normal camera at their smallest expected size.
8. Give factions distinct forms and materials. Review a concept, model and in-game silhouette before polishing details.
9. In testing, move an ability to the class that actually uses it if a shared version produces no other choice.
10. Play each side on the same terrain and check that more clicks bring information or improve positioning.

Reference: StarCraft II’s distinct faction production plans.

## The next age leaves a gap to defend

Reference: Age of Empires II’s worker economy during age advances.

## Winter changes what you can afford to claim

1. Run a foothill cooperative where labor, seasons and territory are part of one survival budget.
2. Assign gatherers or scouts in seconds. Read the season, store food and wood and decide what adjoining land to clear. Over the match, manage expansion and survival together.
3. Moving one worker leaves another job vacant. Pay to claim and defend better land. Show the cost of another investment before winter.
4. Begin with one identifiable worker, one assignment and an observable stock change. Save a reserve before the first winter.
5. Reopen expansion after a lean season and change goals or terrain across missions. Use the coming seasonal pressure as a reason to take another turn.
6. Constrain growth by stock, territory investment and population. Use a public trial long enough to compare recurring seasons and matchup results.
7. Use flags, workers, snow and stock trends to show time and ownership. Observe the same land before and after winter.
8. Separate buildings, trees and workers by silhouette. Change colour temperature with the season.
9. Retest diplomacy and multiplayer feedback after launch-style trials. Keep shared interface controls in the same place across modes.
10. Make an added territory change real resources and risks rather than only a count. Clear seasonal signals should make early reassignment viable.

Reference: Northgard’s seasonal economy and territorial pressure.

## Our rules

These rules come from the comparison and support existing playtests, art reviews and environment reviews.

- `orders-obeyed` Show who receives an order, their route and its result. If blocked or redirected automatically, show the reason and new intent at the spot.
- `unit-counters` Make a role recognizable by silhouette and demonstrate a weakness in matchup, terrain or timing. Even identical units should be able to counter through deployment.
- `under-attack` Point off-screen alerts to the actual object and let players jump there. If the whole scene is visible, frame the threatened object and the source together.
- Start with a newcomer assigning a job on the map, then sending a second order. Show both jobs at once so they can say who is doing what.
- Use one stockpile and clock for orders over seconds, capacity decisions over minutes and the match objective. Show early investment missing a window and timely investment succeeding.
- Let speed, supplies and dispatch constraints determine actual arrivals. Run a short and a long route and check that receipt of an order and arrival are distinct.
- Use scouting to distinguish two rival plans and charge time or labor for it. Leave enough time to respond after players read the signs.
- Give a pressure window one fast and one slow viable opening. Compare results across terrain or opponents. Combine repeated clicks on a command whose payoff stays the same.
- Include at least one pressure that changes resource allocation or positioning, such as a closed road or demand change. Show that preparation and last-minute damage control each let play continue.
- At full activity, keep gathering, fighting and order receipt readable. Use short sounds to separate confirmation from emergency alerts and keep continuous effects clear of the most urgent event.
- Greybox gathering, deployment, rival interference and one result before adding factions. Check balance by swapping sides and replaying multiple maps. Trace problems to times, routes and orders in live replays.
- Put sourced transport, inventory or throughput limits on the clock. Change one constraint with the same start and record when crews actually arrive and why the objective is won or lost.
- Replay headlessly with the same rules and tier pressure or simultaneous jobs. Train concurrent dispatch, hold out map and opponent combinations, expose only scouted state and verify timing and the goal by rule.

### A comparison for the playable slice

Cast the player as a port dispatcher sending orders to cranes, tugboats and crews to open a berth before the next cargo arrives. Source equipment throughput, transit time and yard capacity separately. The scene should show two crews working at once, along with blocks and reroutes. Available crews, the bill and opened berths preserve progress.
