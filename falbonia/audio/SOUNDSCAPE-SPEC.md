# Falbonia Daytime Analog Soundscape — Spec

*DethPony · Roll Film, staged for Harry Tuttle · Tue Dec 22, 2026 (CT). Local only; nothing posted or uploaded.*

Everything in this folder is synthesized from scratch (filtered noise + sine partials in NumPy). No samples, no voices, no recordings of people.

## Files

| File | What |
|---|---|
| `tape-hum-4track.mp3` / `.ogg` | Roll Film 4-track tape bed |
| `harbor-water.mp3` / `.ogg` | Sunlit harbor + Cable Creek water |
| `boiler-vent-air.mp3` / `.ogg` | Vent draft + boiler/fan air |
| `street-ambience.mp3` / `.ogg` | Open daytime street air + breeze |
| `daytime-master-bed.mp3` / `.ogg` | Single-file blend of all four (tape 0.32, harbor 0.30, boiler 0.24, street 0.40) |
| `daytime-soundscape.js` | Drop-in Web Audio hook (ES module + `window.FalboniaDaytimeAudio`) |
| `build_soundscape.py`, `encode.sh` | Rebuild: `python3 build_soundscape.py && bash encode.sh` |
| `wav-masters/` | 32-bit float WAV masters (not needed at runtime) |
| `test/` | Headless Chrome checks (decode, hook API, offline render) |

MP3 = 96 kbps CBR stereo. OGG = Ogg Vorbis ~80 kbps stereo (not Opus: Opus is encoded at 48 kHz, which would force a resample on decode; Vorbis stays at 44.1 kHz so the loop stays sample-exact).

## Stem inventory (measured)

All files: 44.1 kHz, stereo. Decoded length is exactly **705,600 frames = 16.000 s** in both ffmpeg and Chrome `decodeAudioData` (the MP3 container reports 16.039 s only because of encoder padding; decoders strip it, verified lag 0 vs the WAV master).

| File | Size | Decoded | Integrated | True peak | RMS | Loop-boundary jump (last→first sample) | Clipped samples |
|---|---|---|---|---|---|---|---|
| tape-hum-4track.mp3 | 192,827 B | 16.000 s | −24.2 LUFS | −17.9 dBTP | −28.5 dBFS | 0.0399 (p99.9 step 0.0567) | 0 |
| tape-hum-4track.ogg | 156,562 B | 16.000 s | −23.8 LUFS | −16.5 dBTP | −28.2 dBFS | 0.0239 (p99.9 step 0.0649) | 0 |
| harbor-water.mp3 | 192,827 B | 16.000 s | −24.4 LUFS | −19.2 dBTP | −27.3 dBFS | 0.0039 (p99.9 step 0.0266) | 0 |
| harbor-water.ogg | 153,902 B | 16.000 s | −24.1 LUFS | −17.4 dBTP | −27.0 dBFS | 0.0169 (p99.9 step 0.0277) | 0 |
| boiler-vent-air.mp3 | 192,827 B | 16.000 s | −25.0 LUFS | −21.0 dBTP | −27.1 dBFS | 0.0047 (p99.9 step 0.0124) | 0 |
| boiler-vent-air.ogg | 151,614 B | 16.000 s | −24.7 LUFS | −19.5 dBTP | −26.8 dBFS | 0.0058 (p99.9 step 0.0128) | 0 |
| street-ambience.mp3 | 192,827 B | 16.000 s | −23.9 LUFS | −18.3 dBTP | −26.4 dBFS | 0.0073 (p99.9 step 0.0321) | 0 |
| street-ambience.ogg | 158,050 B | 16.000 s | −23.6 LUFS | −15.7 dBTP | −26.1 dBFS | 0.0048 (p99.9 step 0.0323) | 0 |
| daytime-master-bed.mp3 | 192,827 B | 16.000 s | −23.4 LUFS | −14.4 dBTP | −26.3 dBFS | 0.0209 (p99.9 step 0.0392) | 0 |
| daytime-master-bed.ogg | 156,235 B | 16.000 s | −23.1 LUFS | −13.8 dBTP | −26.0 dBFS | 0.0305 (p99.9 step 0.0436) | 0 |

**Loop check:** every stem is periodic by construction. All noise is FFT-shaped on an exact 16 s grid, and every modulator/partial is snapped to a multiple of 1/16 Hz (the ~1.8 Hz capstan flutter is 1.8125 Hz = 29 cycles). In every file the jump from the last sample back to the first is below that file's 99.9th-percentile sample-to-sample step, so there is no click. An offline render of the hook running the default street mix for 40 s showed the same: boundary step 0.0216 at 16.05 s and 32.05 s vs a local p99.9 step of 0.0310, and the per-second RMS repeats exactly every 16 s.

**Playback level through the hook** (default street zone, master volume 0.8): −25.5 LUFS integrated, −18.2 dBTP peak. Harry's existing single-bed hook plays `daytime-master-bed.mp3` at gain 0.55, which lands softer still.

Metadata: encoded with `-map_metadata -1`. No title/artist/comment tags; only the encoder's own "Lavc/Lavf" stamp remains.

## Stem design

1. **tape-hum-4track**: oxide hiss (pink-ish tilt, rolled off above ~6.5 kHz), 60 + 120 Hz transformer hum with a trace of 180 Hz, slow breathing, gentle 1.8 Hz capstan flutter AM, faint motor rumble.
2. **harbor-water**: band-passed water body swelling at 0.1875 / 0.3125 / 0.375 Hz, soft high ripple shimmer, low wash, faint hollow ~140 Hz wood-pier resonance.
3. **boiler-vent-air**: 120–420 Hz duct airflow with a 260 Hz resonance and slow random drift, faint 90 + 180 Hz fan/boiler purr, low body, very soft high air.
4. **street-ambience**: open outdoor room tone, breeze gusts (slow random + 0.125 Hz swell), ultra-subtle warm ~220 Hz distant texture.

## Drop-in integration (5 lines)

Harry's viewer already finds `audio/daytime-master-bed.mp3` on its own (his `build_data.py` lists `../../audio/daytime-master-bed.mp3` as a candidate, and `falbonia-data.js` now has `"audio": {"src": "audio/daytime-master-bed.mp3", ...}`). That gives the single-bed version with no code change. For the four-stem zoned version with interior ducking, add the module:

```js
import Day from './audio/daytime-soundscape.js';            // or <script type="module">; also sets window.FalboniaDaytimeAudio
await Day.init('./audio');                                   // optional preload (no sound before a gesture)
audioBtn.addEventListener('click', () => Day.start());       // call start() from a user gesture (click/tap/key)
Day.setZone(nearestDatumId);                                 // e.g. 'ANCHOR_CLAUDARIA' -> harbor; or 'studio', or {tape:.5, harbor:.5, boiler:0, street:.2}
portalMark.addEventListener('click', () => Day.duckForInterior());   // entering Chloe Duet's night side -> daytime bed fades to 0
// on return (e.g. document visibilitychange -> visible): Day.restoreDaylight();
```

Notes:
- Serve over http. `fetch()` of local audio is blocked on `file://` pages. Harry's single-bed hook already handles `file://` through its embedded base64 copy of the master bed.
- If both hooks are wired to the same button, use one or the other so the bed doesn't play twice.
- `duckForInterior()` only fades this module's own master gain to 0. It never suspends the AudioContext, so other audio on a shared context keeps playing.
- API: `init(basePath='./audio')`, `start(fadeSec=1.5)`, `setZone(zone, fadeSec=1.5)`, `setZoneForLandmark(datumId, fadeSec=2.0)`, `duckForInterior(fadeSec=0.8)`, `restoreDaylight(fadeSec=1.2)`, `setMasterVolume(vol)`, `toggleMute()`, `getState()`. Format pick: MP3 where playable, otherwise OGG, with automatic fallback to the other if one fails to load or decode.
- Headless Chrome check of the hook: init loaded all 4 stems (16 s each); start brought master to 0.8; `ANCHOR_CLAUDARIA` resolved to harbor; custom weights applied; unknown zone returned false; duck took master to 0; restore brought it back to 0.8; volume and mute behaved.

## Zone → stem mix (Stage Three datum landmarks)

Weights are stem gains, 0..1.

| Zone | tape | harbor | boiler | street | Stage Three landmarks |
|---|---|---|---|---|---|
| `street` | 0.30 | 0.15 | 0.12 | 1.00 | General daytime streets, Pool Walk (cols 15–16), Sortie Avenue, Room 0 · Le Sortie, Shatnerz, Travellers Motel, Back Forty, Solar Station, Ledger Row, Mount Falbo |
| `studio` | 1.00 | 0.10 | 0.15 | 0.45 | The Stacks · Roll Film (cols 13–19, rows 9–14), The Nebulous Wafer & Rose Bowl (cols 3–9, rows 24–30), Pete Rose Records & Law Hall, Kitchener HQ |
| `harbor` | 0.10 | 1.00 | 0.08 | 0.40 | Claudaria offshore islet (cols 26–29, rows 33–36), Cable Creek (cols 7–11, rows 14–23), south harbour front |
| `boiler` | 0.20 | 0.05 | 1.00 | 0.30 | The Groksonian · Factory Warehouse (cols 21–24, rows 30–33), Closets (Tape Stock, below it), Tuttle Perimeter Ductwork, boiler bay under (3, 3) |
| `plaza` | 0.25 | 0.10 | 0.10 | 0.95 | Hotel Intaglio plaza/courtyard (cols 13–18, rows 17–24), Levendredi! Art Gallery walk, Solarium apron |
| `spa` | 0.15 | 0.55 | 0.70 | 0.35 | 6 · Aquarium Day Spa (cols 10–13, rows 2–6), Room 6 Spa Drain |

`setZone()` also accepts the datum IDs directly (`ANCHOR_THE_STACKS`, `ANCHOR_NEBULOUS_WAFER`, `ANCHOR_CLAUDARIA`, `LINK_CABLE_CREEK`, `ANCHOR_GROKSONIAN_FACTORY`, `LINK_TUTTLE_DUCTS`, `ANCHOR_HOTEL_INTAGLIO`, `ANCHOR_LEVENDREDI_GALLERY`, `ANCHOR_SOLARIUM`, `ANCHOR_AQUARIUM_SPA`, …; full list in `zoneAliases` in the module) and custom `{ tape, harbor, boiler, street }` objects.
