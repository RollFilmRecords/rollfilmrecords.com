# Strike-Team Hooks · Daylight Working Falbonia

Local only. One rebuild command after any drop-in: `python3 build_data.py`. Then open `index.html` (works over `python3 -m http.server` or `file://`).

## Salvador Klee & THE MAXX · UV facades
- Drop folder: `assets/facades/<ANCHOR_ID>/` with `north.png`, `south.png`, `east.png`, `west.png`. A single `facade.png` covers any wall that has no PNG of its own.
- Hotel Intaglio courtyard-facing walls: `courtyard-north.png`, `courtyard-south.png`, `courtyard-east.png`, `courtyard-west.png`.
- Slots: `ANCHOR_HOTEL_INTAGLIO`, `ANCHOR_GROKSONIAN_FACTORY`, `ANCHOR_SOLAR_STATION`, `ANCHOR_SOLARIUM`, `ANCHOR_NEBULOUS_WAFER`, `ANCHOR_LEVENDREDI_GALLERY`, `ANCHOR_TRAVELLERS_MOTEL`, `ANCHOR_SHATNERZ` (General Store Shatnerz; the datum ID is `ANCHOR_SHATNERZ`), `ANCHOR_MOUNT_FALBO`. See `assets/facades/FACADE-MANIFEST.json`.
- Size: 256 px per block recommended (e.g. 1024×1024 for a 4×4 wall, 1536×1024 for 6×4). Power-of-two is not required. Aspect should equal face width in blocks : wall height in blocks.
- UV: 0..1. u runs left to right as seen from outside that wall. Image top = top of wall, image bottom = grade (Z 0). No margins.
- Empty slot = the anchor stays a daylight shaded block. A missing or blocked image falls back silently (no console errors). Over `file://` the embedded copy inside `falbonia-data.js` is used.
- Auto-crops (Solar Station) carry a `.autocrop.json` sidecar; replacing the PNG means it is never overwritten by the build.
- Zero real people or faces.

## DethPony · daytime audio
- Over HTTP the HUD button **♪ Audio** drives `audio/daytime-soundscape.js` (`window.FalboniaDaytimeAudio`: `init('./audio')`, `start()`, `setZone`/`setZoneForLandmark` on landmark dive, glide or drawer open, `duckForInterior(0.8)` when a night-side portal is clicked, `restoreDaylight(1.2)` when the tab regains focus).
- Over `file://` module scripts are blocked by the browser, so the button uses the single-bed player: `assets/audio/daytime-bed.mp3` (or `.ogg`/`.wav`), else `audio/daytime-master-bed.mp3`. Configure in `assets/audio/audio-manifest.json` (`"file"`: name or list; `null` = scan candidates). Only one engine ever plays.
- If no bed exists at all, a very quiet synthesized daylight-air placeholder plays and a toast says where to drop the file. Muted by default; nothing autoplays.
- To make `file://` use the stems too, DethPony would need a classic-script (non-`export`) build.

## Bartleby · short plaques
- File: `assets/signage/plaques.json`. `max_words: 10`; anything longer is truncated and reported in the build output.
- Schema: `"plaques": { "<ID>": { "text": "...", "status": "final" | "draft — awaiting Bartleby", "author": "Bartleby Brautigan" } }`
- IDs: datum IDs (`ANCHOR_HOTEL_INTAGLIO`, `ANCHOR_GROKSONIAN_FACTORY`, `ANCHOR_SOLARIUM`, `ANCHOR_MOUNT_FALBO`, …) plus `PORTAL_DEEP_END` (Recursive Pool lip), `PORTAL_HOTEL_LOBBY` (Hotel Intaglio lobby entrance; no plaque text yet), `PORTAL_CONCEPT_B` / `CLAUDARIA_BRIDGE` (column-25 footbridge), `ROOM_0_LE_SORTIE`, `SORTIE_AVE`, `POOL_WALK`.
- Shown in the building drawer header, on portal cards, and as a street-level banner when walking near the anchor or crossing the footbridge.

## Doorway portals
- Hotel Intaglio Recursive Pool lip → Chloe Duet · The Deep End (night-side).
- Groksonian bridgehead (24, 31) / column-25 footbridge → Chloe Duet · Concept B (night-side).
- Hotel Intaglio lobby / courtyard entrance, south-up (15, 18), Z 0 → Chloe Duet · Hotel Intaglio (above-ground), `https://thunder-sunny-xenon-plum.grok.me`. Marker `PORTAL_HOTEL_LOBBY` at world (14.5, 17.65), amber ring; label "Hotel Intaglio Lobby · Above-Ground".
- Each has a glowing in-world marker and a doorway button in the building drawer (Hotel Intaglio's drawer shows both The Deep End and the Lobby / Above-Ground buttons); all open a new tab with `noopener noreferrer` and duck DethPony's daytime audio on click.
- Data: `portals` in `build_data.py` → `falbonia-data.js`.

## Sophia Kubrick (reserve)
- A future animated loop can plug into the same UV facade pass: the facade shader samples one texture per wall on unit 1, so a `<canvas>` or `<video>` frame uploaded with the same CLAMP_TO_EDGE / LINEAR settings and updated per frame would animate a wall without new geometry. Suggested slot name: `assets/facades/<ANCHOR_ID>/<wall>.loop.(webm|mp4)` or a canvas source registered by anchor + wall.
