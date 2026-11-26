# TODO

## Results
- [ ] Results tab: add a play/run button and a clear results button.

## Joist floors
- [ ] Angled joists give a false warning. Example: set the BC Rowhouse roof to 45° and you get "32 joist strips of floor 93 bear on fewer than two walls or beams and carry no load." Every joist still spans to a wall, so the strip-to-bearing check (`floorTransferRows`, `lib/floors.ts`) is probably wrong for angled joists. If strips really do drop load, it should be an error, not a warning.
- [ ] Joist floor inputs (`FloorCard`) should show units.
