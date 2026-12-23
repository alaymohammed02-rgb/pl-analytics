# Staged sequences

For a rendered video cut-in, prove the branch and exit with placeholder frames first, then
review one generated segment before batching. Verify the costume, held prop and final frame
against the approved scene. On skip or load failure, present the same final frame and retain
the same branch. Keep essential dialogue on the localized subtitle track.

## Reduced motion

Use the system media query at startup and respond to live changes. Offer a persisted in-game
reduction setting where appropriate and combine it with the system preference. Listen to
`matchMedia('(prefers-reduced-motion: reduce)')` for JS and use the media query for CSS
driven accents. [web accessibility technique C39](https://www.w3.org/WAI/WCAG22/Techniques/css/C39)

| Sequence element | Alternative |
| --- | --- |
| Pan, shake, zoom and parallax | Keep gameplay framing and direct attention with an anchored outline. |
| Flying reward, broad wipe or sweeping effect | Set the prop and final reference mark immediately. A local opacity fade can work where the snapshot still reads in both settings. |
| Idle motion and decorative trails | Hold a visibly occupied pose and keep existing world landmarks. |
| Required traversal | Move directly to the committed position in a turn-based scene, or retain essential position and aim cues in realtime. |
| Contact | Keep a distinct static result or pose alongside the sound. |
| Mid-sequence preference switch | Finish or replace the current ceremony immediately. Keep rules state, input and the new result intact. |

A fixed visual map from event to result makes reduced motion reliable even during overlapping
impacts. On reset or skip, set every transient to rest in one `finish` path. Test skipping just
before contact, after contact, and while opening the pause/settings menu. Compare the same
seed and actions in both modes and confirm the next legal action works.
