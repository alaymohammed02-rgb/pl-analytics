# Native controls for a Canvas game

Give each essential scene action a native browser control, and give the player
access to the scene information needed to choose it. In **Kiln Bell**, the kiln
stays visible while the player cools a batch and calls the attendant. A second
pull can chill a batch that was already ready. The vent, bell and gauge are in
the drawn scene. The bench has native buttons, a heat readout and a caption
for the latest event.

## Share the action across inputs

- **Canvas world with visible native UI.** Use the DOM presentation when the
  ready-state screen renders DOM text. A labelled button at a projected target
  or on a reachable bench can serve keyboard, pointer and touch. Its native
  `click` handler covers keyboard activation, so avoid also applying the move
  on the button's Enter/Space keydown. When using a separate canvas pointer
  handler, have it call that same commit function.

## One action, several surfaces

```html
<button id="vent">Cool batch</button>
<output id="event" aria-live="polite"></output>
<script>
let heat = 90;
function cool() {
  heat = Math.max(0, heat - 18);
  document.querySelector('#event').textContent = 'Heat ' + heat;
}
document.querySelector('#vent').addEventListener('click', cool);
</script>
```

Connect a canvas hit to the same function. If the native button sits over the vent, the canvas listener should ignore clicks that started on the button. A held Space key must not turn one activation into many. Do not announce the thermometer on every animation frame.

Tab from the preceding control and activate once with Space. Expect 72, then 54 after a second deliberate press. Repeat with touch at the projected vent after a resize. A heat of 54 on the first tap is evidence to inspect the event path. A heat of 90 is evidence to inspect targeting or eligibility.

For a moving target, freeze a congested frame and compare focus order with the current world position. If a timed prompt is only present for one frame, offer a lasting equivalent or a longer decision window. Test with a screen reader before claiming that speech and focus work.
