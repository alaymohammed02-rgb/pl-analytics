# CJK, Latin and bidirectional game text

Use this recipe when adding a script or revising the HUD, captions or dialogue
around long player-facing values. Start on a game copy and keep the original
languages available. Use the locale toolkit for table shape,
terminology and pseudo-locales.

## Let text shape and wrap

| Text | Layout recipe | Check in play |
| --- | --- | --- |
| CJK | Let the text engine break at the language's normal opportunities. Use the relevant `lang` on mixed-script passages and allow the box to grow. | Check a long line without spaces, opening brackets at line ends, closing punctuation at line starts, embedded Latin tokens and the line's final cue. |
| Latin | Wrap at words first. Allow a truly long unbroken value to wrap using `overflow-wrap: anywhere` where it can safely be read across lines. Allow flex and grid children to shrink and rows to grow. | Check long compounds, accents and a line with the widest plausible substitutions, at the actual font and UI size. |
| Arabic or other RTL text with Latin runs | Set base direction on the container and use logical layout properties, such as `padding-inline` and `text-align: start`. Isolate interpolated values in DOM text with `<bdi dir="auto">` for names or `<bdi dir="ltr">` for a known LTR code. Insert values as text nodes. | Read joining and marks, brackets, decimal separators, signs, units, codes and sentence punctuation around slots. Tab through the resulting layout and check physical map directions. |

Leave a real arrow or compass direction tied to the map. A reading-order
affordance, such as going to the next dialogue page, can change direction
with the interface. Keep sequence and focus order in the markup as layout
reflows. Test both when a narrow column stacks the controls.

For text drawn into canvas, use the active locale's base direction on the
drawing context and shape each line as a whole using a renderer with script
support. Keep logical text order. Use a text layout path that understands
line breaks, bidi isolates and the font's shaping. Where only plain text
is available, wrap a known LTR value in LRI/PDI and an unknown-direction
value in FSI/PDI, keeping the pair inside one logical text span. Drawing
each character separately can break letter joining, marks and visual order.
Check glyph fallback and line metrics after the actual fonts are ready.
Put essential text and controls in DOM when the renderer cannot supply a
legible, operable equivalent. Canvas equivalents

## Handle the longest values

Exercise the longest permitted localized name, largest number, narrowest
viewport and largest supported text size together. Reserve lines for action
labels, hazards, amounts and the reason for the result. Reflow, expand the
panel or shorten the surrounding phrase while retaining the decision cues.

Use a compact representation for secondary information when the player can
open the full value. A cargo log can show the last two digits as an explicit
suffix and expose the full identifier in a native disclosure. For an arbitrary
label with a constrained width, measure against the loaded font and cut on
grapheme boundaries, for example using `Intl.Segmenter(locale, { granularity:
'grapheme' })`. Measure the candidate with its ellipsis and applicable text
direction. Keep abbreviations outside translated action IDs and never cut in
the middle of an isolate. Make the full value available to pointer, keyboard
and touch users and check that assistive technology reads it in context.

## Stress the real layout

Try a name mixing Latin letters, digits and Arabic inside a right-to-left sentence. Use a separate bdi element for the name. Check that the sign and unit stay attached to a negative amount. Re-open the same offer in a narrow viewport with the longest supported translation. The amount, risk and confirmation should remain readable together. Confirm keyboard focus moves in reading order.

Load a saved session in another language. Restore stable IDs and quantities and format labels again. If a choice changes because a translated label was used as a key, separate the displayed string from the rule ID. Compare the outcome of the same choice in each locale.
