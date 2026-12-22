# Daylight Working Falbonia

Interactive zoom-in package: start on the **Falbonia Topographic Globe · Intaglio Plate Print**, spin it, then dive straight into the sunlit 3D town and its doorway portals.

## How to open

```bash
python3 -m http.server 8000
# then open http://localhost:8000/
```

- Drag or single-finger swipe to spin the globe.
- Pinch, scroll in, tap the brass **Falbonia** pin, or press **Dive into Falbonia ↓** to zoom into the town.
- **◉ Globe** in the top bar pulls back out from anywhere in town.

The rest of this note is the original street-view prototype log.

---

# Falbonia Street View — Prototype

*Harry Tuttle · Boss Liminal · freelance heating & tech*

Walt's question: **how do we get motion into the aerial-to-street dive and into street-level navigation, using the real Falbonia data already on the box?**

Short answer: build the town once as real-time 3D from the Stage Three datum, then move a *camera* through it. Motion comes free when the world is geometry instead of pictures. Everything here runs locally, offline, with zero dependencies.

---

## 1. Motion approaches explored

| Approach | How it moves | Pros | Cons |
|---|---|---|---|
| **(a) 2D multi-scale zoom + image crossfade** | Scale the master grid PNG up, then crossfade to a street picture | Cheap, uses existing art | No real parallax; the "dive" is a flat zoom, buildings never turn in perspective; every street view needs its own picture |
| **(b) Pre-rendered panoramic Street View bubbles** | Hop between fixed 360° panoramas, crossfade between bubbles | Looks photographic; matches Google's hop feel | Needs a panorama rendered per node (hundreds); motion between bubbles is a jump-cut or a fake warp; any datum change means re-rendering all of them |
| **(c) Real-time 3D extruded massing + parabolic camera dive + waypoint glide** | One WebGL scene built from `MASTER-DATUM-TABLE.csv`; camera interpolates continuously | True parallax and perspective; smooth at 60 fps; any coordinate change is a rebuild of one data file; street hops, free-walk and tours all share one world | Massing is stylised, not photographic — until facades get real textures |

**Winner: (c), as a hybrid.** The 3D massing carries all the motion (dive, glide, walk, tour). The existing **unfolded-wall PNGs** become facade textures later, and the **28 HTML VR Den Files** become the interior you step into from the street. So the motion lives in (c), and the detail comes from art the crew already made.

### What the motion actually does in this build

- **Aerial → street dive.** 2.6 s, cubic ease-in-out. Eye position travels a **parabolic arc** (lifted mid-flight), orientation is **slerped** from the downward aerial view to eye-level street view, and the **FOV widens from 42° to 62°** with an extra mid-swoop bulge for the feeling of speed. Roof labels crossfade into amber street signage, and the light warms toward lantern glow. **Pull Back to Aerial** runs the same curve in reverse, rising above wherever you're standing.
- **Street hops.** Glowing amber rings with chevrons sit on reachable street cells. Clicking one (or any street spot) runs a **BFS path** over walkable cells and glides along it with ease-in-out momentum, turning to look ahead. Same idea as Google's arrows, but it follows Falbonia's streets around corners.
- **Free-walk.** WASD / arrow keys, with a slight head-bob. Movement is checked per axis against buildings, the shoreline and sea, so you slide along walls instead of clipping through. Mouse-drag looks around 360°.
- **Guided tour.** One rail: **Room 0 → Kitchener HQ → Hotel Intaglio → Levendredi! Gallery → Solar Station → Nebulous Wafer**. It paths between stops with BFS, pauses about 2 s at each stop and turns to face it.
- **Sub-deck X-ray.** Ground and buildings fade to see-through, revealing the Z −1 / −2 layer: Tuttle perimeter ductwork and the 4 Liminal risers, the Room 6 Spa Drain and Aquarium tanks, Axl's Secret Passage, the Rose Bowl downstairs, the Deep End / Recursive Pool shaft, the MAXX vault seam, and the basement hard floor.

---

## 2. How the real Falbonia data plugs in

`build_data.py` reads the sources (read-only) and writes `falbonia-data.js` (`window.FALBONIA = {...}`), which loads over both `http://` and `file://`.

| Source | Used for | Loaded |
|---|---|---|
| `retreat-maps/stage-3/MASTER-DATUM-TABLE.csv` | Every row: id, name, category, pod, `grid_x_range`, `grid_y_range`, `z_min`, `z_max`, status, reconciliation note, source file | **59 / 59 rows** (58 placed; Saguaro Grove is `TBD`, left unplaced as *open, Walt's call*) |
| `retreat-maps/stage-3/stage-3-master-town-grid.png` (2400×3200) | Ground texture, cropped to the 30×40 grid (px 265.5–2134.5 × 325.5–2814.5) and checked against the datum boxes; embedded as base64 so `file://` never hits a cross-origin texture block | 1 |
| Shoreline | Sea cells found by flood-filling the map's water colour, used for walkability | derived |
| `levendredi-gallery/party-rooms/` | Lofted 3D, unfolded walls, stereo SBS, room-live notes, linked in the inspector drawer | **28 / 28** matched to denizen parcels (Liv has a parcel but no party room on disk) |
| `levendredi-gallery/party-rooms-vr-html/` | HTML VR Den Files linked from the drawer | **28 / 28** |
| `levendredi-gallery/structure-interiors/` | Interior concept views linked to their anchors (Hotel Intaglio, Levendredi! Gallery, Shatnerz, Kitchener HQ, Aquarium Day Spa, Factory Warehouse, Groksonian, Ledger Row, Solar Station, Claudaria) | **10 / 10** |

Heights come straight from `z_max`: peaks at +8 (Mount Falbo stepped pyramid with the GOLD monument, Solarium dome), Hotel Intaglio +4, Wafer +4, Gallery +3, and so on. Underground rows (`z_min` < 0) feed the X-ray layer. Denizen parcels that sit inside an anchor show as lit roof markers; standalone parcels are small gabled houses. Pod colours tint the denizen houses.

Orientation: South-Up master datum (row 1 = South, col 1 = East). The aerial view is shown north-up, Google-style, and the compass reads true.

Street lanes are drawn for readability: **Pool Walk** (cols 15–16, the N–S spine named in the reconciliation spec), the south harbour front on row 7, the Sortie Avenue run up col 24, the Gallery walk, the Wafer promenade and the Solar Station approach. Only Pool Walk and the Sortie Avenue extent come from the datum. The other lanes are prototype dressing, not canon.

---

## 3. Controls & how to test locally

```bash
cd /workspace/falbonia && python3 -m http.server 8000
# then open http://localhost:8000/street-view-prototype/index.html
```

Or just double-click `index.html`. Direct `file://` open works: the map texture is embedded, and the drawer images and VR links are ordinary relative links.

To refresh data after the datum changes: `cd /workspace/falbonia/street-view-prototype && python3 build_data.py`

| Where | Control |
|---|---|
| Aerial | Drag = orbit · Shift-drag = pan · Scroll = zoom · Click a building = inspector · Double-click ground or a building = dive |
| Buttons | **Dive to Street** / **Pull Back to Aerial** · **Guided Tour** · **Sub-Deck X-Ray** (or `X`) · quick-jump chips: Hotel Intaglio, Nebulous Wafer, Levendredi! Art Gallery, Solar Station, Room 0 / Le Sortie, General Store Shatnerz, Travellers Motel, Mount Falbo |
| Street | Click a ring or street spot = glide · WASD / arrows = walk and turn · Drag = look 360° · Click a building = inspector · chips glide you there |
| Drawer | Stage 3 datum (cols, rows, Z, note, source), Dive/Glide button, Structure Interior renders, Party Room renders, VR Den link |

Headless verification: `verify-cdp.mjs` drives Chrome over the DevTools protocol and saves the preview PNGs.

---

## 4. Next-step upgrade path

1. **Facade UV-mapping.** Slice each building's three unfolded-wall panels out of its `*-unfolded-walls.png` and map them onto the massing faces, so the street reads as the crew's actual art.
2. **WebXR / stereo handoff.** At a denizen's door, hand off into that denizen's HTML VR Den File (the drawer already links all 28), optionally with a door-push transition.
3. **Room Songs by proximity.** Crossfade ambient Room Songs audio as the street camera nears each parcel, louder at the door.
4. Canon street centrelines once the crew locks them, plus Cable Creek bridges as walkable links.

*Local only. Nothing deployed, published or uploaded.*

---

## 5. Pass 3 — Stage Three datum sync (Tue Dec 22, 2026, CT)

- `build_data.py` reads `retreat-maps/stage-3/MASTER-DATUM-TABLE.csv` and the new `MASTER-POLYLINE-LINKS.csv` directly. Street centrelines (Pool Walk, Sortie Ave), Tuttle's Z = -1/-2 duct run, Axl's Secret Passage and the Claudaria footbridge are datum-driven.
- **Merged anchor `ANCHOR_GROKSONIAN_FACTORY`** ("The Groksonian · Factory Warehouse (Merged)", cols 21–24, rows 30–33) replaces `ANCHOR_FACTORY_COURT` and `ANCHOR_GROKSONIAN`. `SI_MATCH` attaches **both** interior sets (`lance-manyon-groksonian` and `big-pete-rose-factory-warehouse`) to the merged ID, so all **10 / 10** structure interior folders stay linked. The merged building renders with the sawtooth factory roof.
- Closets fold-in: `ANCHOR_CLOSETS` is now underground (cols 21–24, rows 30–33, Z -2..-1), so no surface Closets block is drawn.
- Room 0 unbroken; Tuttle's hatch + gooseneck at **(2, 7)**, Bernie at (3, 7); boiler bay stays under (3, 3) at Z = -1/-2.
- Open water: `(25, 32)` and col 25, rows 30–36 are carved into the sea mask and painted with the map's own sea colour, but only where no locked anchor footprint covers the cell, so the datum stays authoritative.
- Hotel Intaglio renders as four wings around an open courtyard with the Recursive Pool at ground level; compass corrected for the north-up view; dive keeps its target centred; drawer hides missing images.
- `verify-cdp.mjs` now uses its own Chrome profile (`/tmp/fsv-chrome-profile-pass3final`), because the shared default profile had been left on an external page.

## Daylight Working Falbonia (Dec 22, 2026)

Added on top of the locked Stage Three datum, local files only, zero CDN dependencies (works over `python3 -m http.server` and over `file://`):

- **UV-mapped anchor facades.** Textured-quad pass with warm daylight shading. Drop art into `assets/facades/<ANCHOR_ID>/`. Live now: Hotel Intaglio (Salvador Klee, all 5 faces incl. courtyard), Solarium, Levendredi! Gallery, Nebulous Wafer (Salvador Klee); Groksonian · Factory and Travellers Motel (THE MAXX slot-ready; Sal's alternate Groksonian set is kept in `assets/facades/ANCHOR_GROKSONIAN_FACTORY/alternates-salvador-klee/`); Solar Station (auto-crops of Tuttle's unfolded walls). Empty slots stay shaded blocks.
- **Under-street X-ray seam** per Uma's seam contract: every entity with Z < 0, Tuttle boiler ducts from `PL_TUTTLE_BOILER_DUCTS`, Closets tape vault, Axl's Secret Passage + ladder, Recursive Pool shaft (Z −1), The Deep End tank (Z −2), unexcavated "room to dig" at Z ≤ −3.
- **Doorway portals** (three): Recursive Pool lip → The Deep End (night-side); Groksonian bridgehead / column-25 footbridge → Concept B (night-side); Hotel Intaglio lobby / courtyard entrance, south-up (15, 18), Z 0 → Chloe's above-ground Hotel Intaglio (`https://thunder-sunny-xenon-plum.grok.me`, amber marker, distinct from the violet Recursive Pool lip ring). Glowing in-world marker plus drawer button, new tab with `noopener noreferrer`, DethPony daytime audio ducks on click.
- **Audio** (DethPony): HUD **♪ Audio** toggle, muted by default. HTTP uses `audio/daytime-soundscape.js` stems; `file://` uses the single-bed player.
- **Plaques** (Bartleby): `assets/signage/plaques.json`, max 10 words, shown in drawer, portal cards and street banner.
- Drop-in specs: `STRIKE-TEAM-HOOKS.md`, `assets/facades/FACADE-MANIFEST.json`, `assets/audio/README-AUDIO.md`.
- Verify: `node verify-cdp.mjs` and `node verify-daylight.mjs <base-url> . "$PWD"`.
