# Daytime audio drop-in

See `STRIKE-TEAM-HOOKS.md` (DethPony section).

- Single-bed player (used over `file://`, and as fallback): drop `daytime-bed.mp3`, `daytime-bed.ogg` or `daytime-bed.wav` here and set `"file"` in `audio-manifest.json`. If unset, the build looks for `../../audio/daytime-master-bed.mp3` (DethPony's master bed).
- Stem engine (used over HTTP): DethPony's `audio/daytime-soundscape.js` with the four 16 s stems in `audio/`.
- Muted by default. Toggle with the **♪ Audio** HUD button.
