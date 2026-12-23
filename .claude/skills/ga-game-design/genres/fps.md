# First-person shooter (FPS)

- **Core verb** Traverse, aim, fire and choose safe opportunities to reload or change tools.
- **Fantasy** Navigate by sight and sound while using aimed fictional tools.
- **Knowledge fits** Optics, acoustics and mechanics control readable threat cues and fictional tool
  behavior. Reflective surfaces can carry a signal around a bend, and heavy service drones demand
  sustained exposure during a short actuator window. Mapping and spatial memory determine safe
  movement.
- **Screen** Choose free first-person traversal, a fixed gallery or an on-rails course. Put target state on its body and charge on the tool.
- **Examples**
  - A present-day stage technician tags reflectors with light in a two-minute rehearsal. The angle determines whether each sensor lights up.
  - A lunar maintenance operator tags faulty robots with a fictional pulse tool across a station. Occlusion and energy use shape a campaign.
- **First minute** Cross a marked threshold toward a stalled partner and hit one slow drone at the
  far wall. Its light and pose change on contact, revealing the safe route to the partner.
- **Tension** A direct approach reaches the partner sooner but spends charge under pressure. The
  secondary corridor offers a clearer view at the cost of time.
- **Feel** Contact sparks at the struck material and changes the drone's motion. Sight and sound
  agree on where pressure originates.
- **Ceremonies**
  - A relay restored at a pivotal corner lights successive rooms toward the rescued crew.
  - The last drone shuts down in the player's view and the crew opens the exit under a sustained
    beacon tone.
- **Playable trial — Optical instrument range**
  - **Decision.** From eye height, aim an instrument at reflective panels to classify signals. Angle and intervening panels determine what comes back to the sensor.
  - **Evidence.** Keep the aim command sequence fixed and rotate a panel. The screen and the logged return should agree about the occluded target. Include the first meaningful choice and finish through a result and retry with ordinary controls.
  - **Environment.** Publish returns and available instrument commands. Verify classifications on held-out angles and panel positions. Compare informed and baseline runs with matching seeds.
  - 案例、领域落地和试玩评审见类型拆解。
- **Traps** Camera effects that move aim or uniform silhouettes that make distinct roles look
  identical.
- **Edu trap** Science prompts that grant ammo turn the encounter into a reward. Propagation, charge
  use and movement must decide whether the rescue succeeds inside the arena.
- **Later** Add co-op or dynamic layout variation once the camera, controls and threat feedback hold
  up through a full mission.

## Arena pressure that rewards moving in

- Stage an arena of runaway repair drones. A pulse exposes a drone, then moving to its contact point retrieves a charge. A player can aim, confirm a hit and change targets in seconds, reprioritize roles and restock within a room, then carry the same tools through several distinct layouts.
- Closing for supplies commits the player to a route and funds the next move. Limit how many drones close in together and let other roles hold readable positions. Test the controls and roles early, including whether players retreat indefinitely under simultaneous pressure.
- In the opening, show a drone opening up, give the player room to close in and drop the charge where they made contact. Vary contact animations by relative position, protect the contact pose through effects and return control promptly.

Reference: DOOM (2016)’s close-range supply recovery.

## One physical tool across different rooms

- At a damaged lift station, let the player grip a loose object, turn and sling it. Use the same move to divert a hazard, wedge a hatch or shift a prop in an emergency set piece. Across a room, choose which object to use and whether it can be recovered. Across chapters, give the tool a different use in navigation, threats and puzzles.
- Start with an empty toolbelt and a readable obstruction that makes the player move. Place each new tool immediately before its first safe use. Move later scenes that need a tool after its introduction and check that tools have distinct functions. Play the opening chapters together to find uneven pacing.
- Leave moved objects where the player put them. Test the scene's materials on a style map and refine it alongside the playable room. Tune movement speed with the scale of open areas.

Reference: Half-Life 2’s repeated use of object manipulation across encounters.

## Opponents that react to space

Reference: Halo: Combat Evolved’s patrol reactions within a level layout.

## Our rules

1. `first-contact` Show the next reachable goal from the opening first-person view. Let a newcomer try a tool on one low-pressure target and see the result before a combined encounter.
2. `aim-stability` Use the same aim point once at rest and once while moving. Check contact against the tool model and verify that control continues when the hit effect ends.
3. `enemy-roles` Distinguish fictional target behavior with silhouette, movement or audio. In a solo timed challenge, route and sightline changes can supply the trade-off.
4. `hit-confirm` Compare feedback for a graze, valid contact and a completed objective. A stealth variant can delay confirmation if it leaves a state players can inspect in the scene.
5. `hurt-direction` Give off-screen pressure a direction cue and time to respond. A fixed view that shows the whole scene can use the target's own movement.
6. `room-choice` Give one room two sensible action sequences. Check that they trade off at least one cost in distance, exposure time or supplies.
7. `resource-route` Compare a cautious approach with a quick pickup in the same situation. Resource placement or spawn conditions must change the route decision in an explainable way.
8. `pressure-spacing` Combine two roles in one encounter. Give players time to recognize which role forces movement and which creates opportunity.
9. `rhythm` Follow a tense encounter with a respite players can see, then extend a familiar rule in a new encounter. Play the sequence and record the first hitch or idle wait.
10. `world-read` Keep the reticle, destination and most urgent cue readable in the busiest frame. Start major hit feedback at the contact point and return control after the brief effect.
11. `failure-replay` Trace a loss from the last meaningful choice. Keep the situation recognizable on retry and check that changing the decision gives a visible different outcome.
12. `domain-loop` First model the practitioner's actions, observations and costs. In a stage-lighting game, change only an obstruction or reflector. With identical input, contacts, time and level results should follow the changed light path.

## How domain rules enter the loop

A stage technician watches a reflected spot → moves where the reflector is visible → calibrates the target with a fictional light tool → sees the sensor light up or stay dark → decides whether to go around or adjust the angle. Mistakes cost rehearsal time or limited power. Reuse the same angle relationship on new stages and collect records of successfully lit performances. State the model's limits and keep an obstruction case players can retest. [Law of reflection](https://openstax.org/books/university-physics-volume-3/pages/1-2-the-law-of-reflection)

The environment trains spatial search and resource allocation under partial observation. Difficulty ranges from visible targets to targets that need an indirect light path. Hold out whole venue topologies and obstruction combinations. Agents see what players can observe, and the result depends on completing calibration and clearing the stage.
