---
title: End releases and rigid joint zones in a 2D frame
description: A two-storey, two-bay frame with rigid zones at every joint and pinned beams.
features: elasticBeamColumn -release, geomTransf -jntOffset, dispBeamColumn with offsets, beamUniform loads
---

Every member stops at the face of the members it meets: columns carry a rigid zone of half the beam depth at each floor, beams half the column width at each end (`geomTransf Linear -jntOffset dI dJ`). The right bay's beams are pinned at both ends (`-release 3`), and the left roof beam at its outer end (`-release 1`). One ground-storey column is a displacement-based fiber member (elastic fibers) with the same offsets.

The beams carry a uniform gravity load, held, then the frame is pushed sideways. Carapace forms each member between its offset points and carries it to the nodes by the rigid arms; a released end moment is condensed out of the member's stiffness and of its fixed-end forces. Element forces are those at the member faces, as OpenSees reports them.
