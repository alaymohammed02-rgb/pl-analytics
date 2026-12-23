---
name: game-anything
description: Turn anything educational (a topic, lesson, concept or document) into a playable browser game. حوّل أي موضوع أو درس إلى لعبة تعليمية. Use when the user asks to make a game that teaches something.
---

# Game-Anything: learning into a game

1. Find out what the player should be able to do after playing, from the user's material. Do not invent facts.
2. Follow [ga-start](../ga-start/SKILL.md): the game's rules encode the idea, so the player wins by applying it, not by reading it.
3. Use the other `ga-*` skills and [game-tools](../game-tools/SKILL.md) only when a concrete problem calls for them.
4. Test the game in a real browser before saying it works.

Keep the game in its own folder or repository, never inside the football site's pages.

The optional `ga` command line tool is not stored here. To get it, run outside this repository:
`npm install game-anything@0.1.4 --ignore-scripts && GA_SKIP_BROWSER=1 bash node_modules/game-anything/scripts/install.sh .`

The `ga-*` and `game-tools` skills are copied from HKUDS/Game-Anything (npm 0.1.4, MIT: see LICENSE and THIRD_PARTY_NOTICES.md here). This entry file was written for this repository.
