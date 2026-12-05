---
title: End releases and eccentric rigid offsets in a 3D frame
description: A one-bay, two-storey frame whose beams hang below the floor nodes, pinned about one or both axes.
features: elasticBeamColumn -releasez -releasey, geomTransf -jntOffset (off-axis), dispBeamColumn with offsets
---

The beams sit below the floor nodes and stop at the column faces: their offsets point sideways and down (`-jntOffset` vectors off the member axis), so each beam is eccentric to its joints. The columns carry rigid zones over the beam depth. Beams are pinned about their strong axis at both ends (`-releasez 3`), about both axes at one end (`-releasez 2 -releasey 2`), or at one end only, while torsion stays continuous. One ground column is an elastic-fiber `dispBeamColumn` with offsets.

Gravity on the beams is held, then the roof is pushed in X with a Y component. The eccentric offsets couple the floors' sway and twist, which shows in the second plot.
