/*!
 * daytime-soundscape.js — Falbonia daytime analog soundscape (DethPony · Roll Film)
 * Lean Web Audio hook for Harry Tuttle's Street View prototype. Zero dependencies.
 *
 *   import { FalboniaDaytimeAudio as Day } from './audio/daytime-soundscape.js';
 *   // or classic <script src="audio/daytime-soundscape.js"><\/script>  -> window.FalboniaDaytimeAudio
 *
 * Four 16 s seamless stems (tape / harbor / boiler / street) loop on AudioBufferSourceNodes
 * (sample-accurate loop, no <audio> element gap). Zone changes crossfade stem gains.
 * duckForInterior() fades the whole daytime bed to silence for Chloe Duet's night interiors.
 *
 * Serve over http(s): browsers block fetch() of local files from file:// pages.
 */

const STEM_FILES = {
  tape:   'tape-hum-4track',
  harbor: 'harbor-water',
  boiler: 'boiler-vent-air',
  street: 'street-ambience',
};
const STEM_KEYS = Object.keys(STEM_FILES);

// Stem weights per zone (0..1). Grounded in the Stage Three datum landmarks.
const ZONE_WEIGHTS = {
  street:  { tape: 0.30, harbor: 0.15, boiler: 0.12, street: 1.00 }, // general daytime streets, Pool Walk, Sortie Ave
  studio:  { tape: 1.00, harbor: 0.10, boiler: 0.15, street: 0.45 }, // The Stacks · Roll Film, Nebulous Wafer, Pete Rose Records, Kitchener HQ
  harbor:  { tape: 0.10, harbor: 1.00, boiler: 0.08, street: 0.40 }, // Claudaria islet, Cable Creek, south harbour front
  boiler:  { tape: 0.20, harbor: 0.05, boiler: 1.00, street: 0.30 }, // Groksonian · Factory Warehouse, Tuttle ducts, boiler bay
  plaza:   { tape: 0.25, harbor: 0.10, boiler: 0.10, street: 0.95 }, // Hotel Intaglio plaza/courtyard, Levendredi! Gallery walk, Solarium apron
  spa:     { tape: 0.15, harbor: 0.55, boiler: 0.70, street: 0.35 }, // Aquarium Day Spa, Room 6 Spa Drain
};

// Stage Three datum IDs / landmark aliases -> zone. setZone() accepts any of these.
const ZONE_ALIASES = {
  default: 'street', day: 'street', streets: 'street', pool_walk: 'street', sortie: 'street',
  anchor_room_0: 'street', anchor_shatnerz: 'street', anchor_travellers_motel: 'street',
  anchor_back_forty: 'street', anchor_solar_station: 'street', anchor_ledger_row: 'street',
  anchor_mount_falbo: 'street', link_sortie_ave: 'street',
  roll_film: 'studio', stacks: 'studio', wafer: 'studio', nebulous_wafer: 'studio', reel_row: 'studio',
  anchor_the_stacks: 'studio', anchor_nebulous_wafer: 'studio', anchor_pete_rose_hall: 'studio',
  anchor_kitchener_hq: 'studio',
  claudaria: 'harbor', cable_creek: 'harbor', waterfront: 'harbor', creek: 'harbor',
  anchor_claudaria: 'harbor', link_cable_creek: 'harbor',
  factory: 'boiler', warehouse: 'boiler', ducts: 'boiler', groksonian: 'boiler',
  anchor_groksonian_factory: 'boiler', anchor_closets: 'boiler', link_tuttle_ducts: 'boiler',
  hotel: 'plaza', hotel_intaglio: 'plaza', gallery: 'plaza', levendredi: 'plaza', solarium: 'plaza',
  anchor_hotel_intaglio: 'plaza', anchor_levendredi_gallery: 'plaza', anchor_solarium: 'plaza',
  aquarium: 'spa', aquarium_spa: 'spa', day_spa: 'spa', drain: 'spa',
  anchor_aquarium_spa: 'spa',
};

const S = {
  ctx: null, basePath: './audio', format: null, buffers: {}, loading: null,
  stemGain: {}, master: null, sources: {},
  started: false, ducked: false, muted: false,
  volume: 0.8, zone: 'street', weights: { ...ZONE_WEIGHTS.street },
  loopCount: 0, // increments each time the shared loop clock wraps (debug/verification)
};

const clamp01 = v => Math.max(0, Math.min(1, Number(v) || 0));

function ensureCtx() {
  if (!S.ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('Web Audio API not available');
    S.ctx = new AC();
    S.master = S.ctx.createGain();
    S.master.gain.value = 0;
    S.master.connect(S.ctx.destination);
    for (const k of STEM_KEYS) {
      const g = S.ctx.createGain();
      g.gain.value = S.weights[k];
      g.connect(S.master);
      S.stemGain[k] = g;
    }
  }
  return S.ctx;
}

function pickFormats() {
  const a = document.createElement('audio');
  const mp3 = !!a.canPlayType('audio/mpeg');
  const ogg = !!(a.canPlayType('audio/ogg; codecs="vorbis"'));
  // Prefer the smaller Ogg Vorbis when playable; MP3 is the universal fallback.
  return ogg && !mp3 ? ['ogg', 'mp3'] : (mp3 ? ['mp3', 'ogg'] : ['ogg', 'mp3']);
}

async function fetchDecode(ctx, url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status + ' for ' + url);
  return ctx.decodeAudioData(await res.arrayBuffer());
}

async function loadStem(ctx, base, name) {
  let lastErr;
  for (const ext of pickFormats()) {
    try {
      const buf = await fetchDecode(ctx, base + '/' + name + '.' + ext);
      return { buf, ext };
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

function ramp(param, value, sec) {
  const now = S.ctx.currentTime;
  param.cancelScheduledValues(now);
  param.setValueAtTime(param.value, now);
  if (sec > 0) param.linearRampToValueAtTime(value, now + sec);
  else param.setValueAtTime(value, now);
}

function masterTarget() {
  if (S.ducked || S.muted) return 0;
  return S.volume;
}

function resolveZone(zone) {
  if (zone && typeof zone === 'object') {
    const w = {};
    for (const k of STEM_KEYS) w[k] = clamp01(zone[k] ?? 0);
    return { name: 'custom', weights: w };
  }
  const key = String(zone || 'street').trim().toLowerCase().replace(/[\s-]+/g, '_');
  const name = ZONE_WEIGHTS[key] ? key : (ZONE_ALIASES[key] || null);
  if (!name) return null;
  return { name, weights: { ...ZONE_WEIGHTS[name] } };
}

const api = {
  /** Prepare context + load the four stems. Safe to call before any user gesture (no sound yet). */
  async init(basePath = './audio') {
    S.basePath = String(basePath).replace(/\/+$/, '');
    const ctx = ensureCtx();
    if (!S.loading) {
      S.loading = Promise.all(STEM_KEYS.map(async k => {
        const { buf, ext } = await loadStem(ctx, S.basePath, STEM_FILES[k]);
        S.buffers[k] = buf; S.format = S.format || ext;
      })).then(() => true);
    }
    return S.loading;
  },

  /** Call from a click/tap/key handler. Loads if needed, resumes the context, starts all stems in sync. */
  async start(fadeSec = 1.5) {
    await api.init(S.basePath);
    const ctx = S.ctx;
    if (ctx.state !== 'running') { try { await ctx.resume(); } catch (e) { /* needs gesture */ } }
    if (!S.started) {
      const t0 = ctx.currentTime + 0.05;
      for (const k of STEM_KEYS) {
        const src = ctx.createBufferSource();
        src.buffer = S.buffers[k];
        src.loop = true;
        src.loopStart = 0;
        src.loopEnd = S.buffers[k].duration;
        src.connect(S.stemGain[k]);
        src.start(t0);
        S.sources[k] = src;
      }
      S.started = true;
    }
    ramp(S.master.gain, masterTarget(), fadeSec);
    return api.getState();
  },

  /** Crossfade to a named zone ('street','studio','harbor','boiler','plaza','spa'), a Stage Three
   *  datum id / alias ('ANCHOR_CLAUDARIA', 'LINK_CABLE_CREEK', ...), or custom { tape, harbor, boiler, street }. */
  setZone(zone, fadeSec = 1.5) {
    const z = resolveZone(zone);
    if (!z) { console.warn('[FalboniaDaytimeAudio] unknown zone:', zone); return false; }
    S.zone = z.name; S.weights = z.weights;
    if (S.ctx) for (const k of STEM_KEYS) ramp(S.stemGain[k].gain, z.weights[k], fadeSec);
    return z.name;
  },

  /** Walt dives into a night-side / subterranean musical interior: fade daytime bed to silence. */
  duckForInterior(fadeSec = 0.8) {
    S.ducked = true;
    if (!S.ctx) return;
    ramp(S.master.gain, 0, fadeSec);
    // Deliberately do NOT suspend the AudioContext: Harry or Chloe may share it for other audio.
    // Master gain sits at exactly 0, so the daytime bed is silent and cannot clash.
  },

  /** Walt surfaces back to the sunlit town: resume and bring the daytime bed back up. */
  async restoreDaylight(fadeSec = 1.2) {
    S.ducked = false;
    if (!S.ctx) return;
    if (S.ctx.state !== 'running') { try { await S.ctx.resume(); } catch (e) {} }
    if (!S.started) return api.start(fadeSec);
    ramp(S.master.gain, masterTarget(), fadeSec);
  },

  setMasterVolume(vol, fadeSec = 0.1) {
    S.volume = clamp01(vol);
    if (S.ctx && S.started) ramp(S.master.gain, masterTarget(), fadeSec);
    return S.volume;
  },

  /** Toggle mute; returns true if now muted. */
  toggleMute(fadeSec = 0.15) {
    S.muted = !S.muted;
    if (S.ctx && S.started) ramp(S.master.gain, masterTarget(), fadeSec);
    return S.muted;
  },

  /** Optional convenience: nearest-landmark helper. Pass the datum id of the closest anchor/link. */
  setZoneForLandmark(datumId, fadeSec = 2.0) {
    const z = resolveZone(datumId);
    return api.setZone(z ? z.name === 'custom' ? datumId : z.name : 'street', fadeSec);
  },

  getState() {
    return {
      started: S.started, ducked: S.ducked, muted: S.muted, volume: S.volume,
      zone: S.zone, weights: { ...S.weights }, format: S.format,
      contextState: S.ctx ? S.ctx.state : 'none',
      masterGain: S.master ? S.master.gain.value : 0,
      stemGains: Object.fromEntries(STEM_KEYS.map(k => [k, S.stemGain[k] ? S.stemGain[k].gain.value : null])),
      bufferDurations: Object.fromEntries(STEM_KEYS.map(k => [k, S.buffers[k] ? S.buffers[k].duration : null])),
    };
  },

  zones: Object.keys(ZONE_WEIGHTS),
  zoneWeights: ZONE_WEIGHTS,
  zoneAliases: ZONE_ALIASES,
};

export const FalboniaDaytimeAudio = api;
export const init = api.init, start = api.start, setZone = api.setZone,
  duckForInterior = api.duckForInterior, restoreDaylight = api.restoreDaylight,
  setMasterVolume = api.setMasterVolume, toggleMute = api.toggleMute;
export default api;

if (typeof window !== 'undefined') window.FalboniaDaytimeAudio = api;
