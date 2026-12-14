# ForteWEB integration (exploration)

What Weyerhaeuser sent (Dec 2024, `FW3rdPartyAPI_KorStructural_Weyerhauser.zip`), what the API does, and how PySees could use it.

> Phase 1 is PySees' own member design plus a `.4te` export for an independent check in Forte, with no API or credentials:
> `docs/member-design-plan.md`. This file covers the API (phase 2, not started).

> The zip's `App.config` holds Kor Structural's **access key** for the test site. The repo is public: keep the zip out of git
> (`.gitignore` has it) and never put the key in client code.

## What is in the SDK

- A one-page Word doc, a VB.NET/WPF sample app (`MainWindow.xaml.vb`, the only code that matters) and a sample job, `forteFile4TEData.4te`.
- No schema or enum tables for the 4TE format. The doc says a separate utility "for creating the Forte file (4TE)" is available on request.

## The API

Base URL (test): `https://fortewebapi-thirdpartytesting.azurewebsites.net`. Production gets its own URL once Weyerhaeuser approves the app.

| Call | Body | Returns |
|---|---|---|
| `POST /token` | form: `grant_type=password&username=…&password=…` (the user's ForteWEB login) | OAuth JSON, `access_token` |
| `POST /api/Design/ImportAll4TEFileMembers` | `{ AccessKey, ForteFileName, ForteFileID, ForteFile4TEData }` | `{ ForteFileID, ImportFileOK, ImportMessages }` |
| `POST /api/Design/DesignForteWEBFileMembers` | `{ AccessKey, ForteFileID }` | design results (below) |
| `POST /api/Design/DesignAll4TEFileMembers` | as Import | import + design in one call (silent mode) |

Headers: `Authorization: Bearer <token>`, `Content-Type: application/json`, `Accept-Language: 0` (en-US; `1` = fr-CA).

- `ForteFileID = 0` creates a new job in the user's ForteWEB account; passing the returned id again updates that job (encouraged, so
  accounts don't fill with copies).
- Results: `ForteFile4TEResultsData` (the job back as 4TE XML, with each member's chosen product) and `DesignedMemberReports`
  (`[{ MemberName, MemberReportPDFData }]`, the PDF as base64).
- Errors: a `ForteWebErrorType` field, `1` file locked, `2` permission denied, `3` file id undefined, `9` unexpected.
- Two modes: **silent** (import and design, no user step) and **interactive** (import, the user edits the job in ForteWEB, then
  `DesignForteWEBFileMembers` brings back whatever members have been designed).

Checked on 2026-12-01: the test site is up (responds, advertises `SupportedForteWebClientVersions: 4.1.0`). Not checked: whether the
2024 key still works (needs a ForteWEB test-site account).

**CORS:** a preflight from another origin gets `Access-Control-Allow-Origin: ORIGIN NOT ALLOWED`, so a browser app cannot call the API
directly. That and the access key decide the architecture (below).

## The 4TE format (from the sample)

XML, UTF-8 with BOM. US units in the file: lengths in **inches**, area loads in **psi** (0.2777778 = 40 psf, 0.0833 = 12 psf).

```
Project
  Version 5.5, PAEVersion 7.3.2.4
  ForteSettings      code (BuildingCode 20, IBC2015Selected), NBCC region/location, wind, UOMSetting, load duration factors
  ProblemContainers/ProblemContainer   a "level": name, building class, exposure, roof heights
    Problems/Problem                   one member
      Name, MemberType + MemberTypeStringTag (1 joist, 4 dropbeam, 31 header), StructuralSystem (1 floor, 3 wall)
      LiveDeflectionRatio / TotalDeflectionRatio (360 / 240)
      FloorPerformance (TJ-Pro rating, decking)
      SpansAndSupports: Spans/Span/Length (clear span), overhangs, Supports/Support (type, material, bearing length)
      NonVerticalMemberLoadData/YAxisLoadData/LoadGroups/LoadGroup/LoadDefs/LoadDef
        LoadType 3 (uniform area load over StartTribWidth/EndTribWidth), Start/EndLocation, Loads/Load: LoadClass + magnitudes
      ConsideredProducts (series ids, depths, plies, spacings), ProductGroups
      Connectors, SelectedDesignResultsProperty (filled on return), MemberReactionLinks
```

Sample members: a 15' TJI joist at 24" o.c. (trib 12"), a 15' drop beam (trib 96"), and an 8'-6" wall header (trib 72"), each with 40 psf
live and 12 psf dead. Span 180" + two 3.5" bearings = 187" load length, so `Span/Length` is the clear span. The returned job fills
`SelectedDesignResultsProperty`, e.g. `SelectedProductLabel` `1 Piece(s) 16" TJI® 360 @ 16" OC`, with series, depth, plies, spacing.

### Schema and catalogue (`ForteFileFormatUtility_v5_5.zip`)

The second zip has the format itself: `ForteFiles/ForteSchema.xsd` (the 4TE v5.5 schema, codes labelled in comments),
`ForteConverter.xslt` (upgrades older 4TE versions to 5.5), `productsData.json` (the product catalogue) and `FFFUtility.exe` (a Windows
tool that checks files). The sample job validates against the XSD (lxml), so the XSD can check what PySees writes in a test.

Codes PySees needs:

| Field | Values |
|---|---|
| `MemberType` / `MemberTypeStringTag` | 1 joist, 2 flushbeam, 4 dropbeam, 8 column, 30 stud, 31 header, 40 freestandingpost, 41 hipBeam |
| `StructuralSystem` | 1 Floor, 2 Roof, 3 Wall |
| `LoadType` | 0 Point, 1 PointLinear, 2 UniformLinear, 3 UniformArea, 4 TaperedLinear, 5 TaperedArea |
| `LoadClass` | 0 Snow, 1 Wind, 2 Seismic, 3 Roof (live), 4 Floor (live), 5 Dead |
| `SupportType` | 0 Beam, 1 plate on steel, 2 plate on concrete, 6 Stud Wall, 9 Column, 10 Trimmer, 15 Plate, 16 Column Cap, … (0–16) |
| Support `Material` | 0 LSL, 1 PSL, 2 LVL, 3 Glulam, 4 Hem-Fir, 5 DF, 6 SPF, 7 concrete/masonry, 8 steel, 9 TJI, 10 SYP, 11 Northern |
| Support `Justification` / `Length` | 1 left, 2 centre, 3 right, 4 clear; bearing length 1.5–14 in |
| `DimensionerTemplate` | 0 out-to-out, 1 clear span, 2 custom |
| `BuildingCode` | 5 IBC, 20 IBC2012, 23 IBC2015, **18 NBCC2010** (the only Canadian code listed) |
| `UOMSetting` | 0–2 feet-inch displays, 3 metric (display only: the file is always inches and psi) |
| `ProductGroups` | 1 TJI, 2 LVL, 4 visually graded lumber, 5 glulam, 7 PSL, 8 LSL, 9 rim board, 10 MSR lumber |
| Deflection ratios | `LOverValue` 120–600, `LiveDeflectionRatio` / `TotalDeflectionRatio` 0–999 |

- Loads: a `LoadDef` per load (type, start/end location, trib widths up to 1200 in), with one `Load` per class (start/end magnitude), so
  one PySees load can carry its D / L / S parts together. Point loads exist (`LoadType 0`), so header and beam point loads from members
  above can be written.
- Columns and studs use `HeightAndSupportsModel` and `VerticalMemberLoadData` (height, spacing, trib, axial and side loads), so posts
  could follow later.
- `MemberReactionLinks` / `LinkedReactions` (`MemberIDTag`, support index, location, trib) let one member's reaction load another inside
  Forte. PySees does the load path itself, so the first version can write plain loads and skip links.
- `productsData.json`: 562 products in 88 series (TJI 110–560, LVL, PSL, LSL, glulam, rim board, MSR lumber), each with id, label,
  depth, series and group: enough to fill `ConsideredProducts` and to read `SelectedProductID` back into a size.

Still missing: the `NbccSelectedRegion` / `NbccSelectedLocation` ids (climate data locations; the sample has 654730 / 655436), and any
code newer than NBCC 2010 or IBC 2015 in this schema version. The live ForteWEB may accept more than the v5.5 file does.

Neither zip's content should be committed (proprietary; the first holds the access key). `.gitignore` excludes `docs/forte-integration/*.zip`.
To use the XSD and catalogue in tests, ask Weyerhaeuser whether they may be checked in, or load them from a local path.

## Where it fits in PySees

PySees already does what Forte doesn't: a whole-building load path. Forte designs single members well. So PySees would send each
member as a Forte problem **with the loads PySees worked out**, and bring the chosen product back.

| PySees | Forte problem | Spans / supports | Loads |
|---|---|---|---|
| Joist floor (`joistFloor`, `lib/floors.ts`) | Joist, one per distinct strip (group identical ones) | bearings the strip's centre line crosses (Carapace's `joistFloorFraming` / `bearings`), continuous or simple | the floor's `floorLoad` area loads by load type, trib = spacing |
| Stud wall header (`framing.openings[i]`, `lib/lumber.ts`) | Header | opening width, jacks as supports | wall-top line loads over the opening (`FloorTransfer.wallLines`) and point loads from members above, per case |
| Beam-column a floor bears on (`isFloorBeam`) | Drop / flush beam | its supports | floor reactions on it (`FloorTransfer.nodal`) per case |

Load classes come from each case's load type (`types/combos.ts` `LoadType`, `caseType`). Model units convert to inches / psi at export
(`lib/units`). Coming back, the chosen product sets the member: joist floor `joist` (depth and EI, so `joists: 'elements'` floors
re-analyse with the real stiffness), opening `header` / plies, beam section; and the member PDFs are offered for download.

## Architecture

1. **4TE export first** (File › Export › ForteWEB job). Pure TypeScript (`lib/forte/`), a headless test against the sample's structure,
   no network. The user opens the file in ForteWEB or Forte desktop. Useful on its own and the base for everything after.
2. **API calls through a thin relay.** The browser can't call the API (CORS) and the access key can't ship in a public bundle. A small
   stateless function (Cloudflare Worker or Azure Function) adds the `AccessKey` and forwards `/token` and `/api/Design/*`; it stores
   nothing. The user logs in with their ForteWEB account in a PySees dialog; the token stays in memory. This is the first server piece in
   PySees, but it is a pass-through to a vendor service, not analysis.
   - Alternative: Weyerhaeuser allows the PySees origin in CORS and accepts a public key (the user's login being the real
     authentication). Their call.
3. **Round trip.** Keep the `ForteFileID` in the saved project (a `forte` entry in the `report` or `entity` directive) so resends update
   the same job. Silent mode: "Design in Forte" on the selection → results panel of products and PDFs → apply as one undo step (an op).
   Interactive mode: "Send to Forte", the user designs there, "Fetch designs".

## Questions for Weyerhaeuser

- ~~The 4TE schema / enum tables~~ (received: `ForteFileFormatUtility_v5_5.zip`).
- Is there a 4TE version newer than 5.5 with NBC 2015 / 2020 (the v5.5 schema lists only NBCC 2010)? The table of
  `NbccSelectedRegion` / `NbccSelectedLocation` ids?
- May the XSD and `productsData.json` be committed to a public repo (for tests), or should they stay local?
- CORS for a browser app, or is a server relay expected? Is the access key considered secret?
- Is the 2024 test key still valid; are there rate limits; is the API versioned (`SupportedForteWebClientVersions 4.1.0`)?
- Does ForteWEB accept a 4TE file uploaded by hand (for step 1 without the API)?
