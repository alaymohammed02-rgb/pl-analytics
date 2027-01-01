# War game (web build)

Browser build of the owner's strategy war game, exported from Godot 4.4.1 (single-threaded web template, so it needs no special server headers). Served at `/game/`. It is separate from the analytics pages: nothing in the site links to it or loads it.

The files are generated; the Godot project itself is not in this repository. To update, export the project again and replace the files in this folder. Saves live in the player's browser (IndexedDB).

Third-party: Godot Engine (MIT), DejaVu Sans Bold (Bitstream Vera licence), bundled in `index.pck`.
