// Tunable parameters shared across modules so timing and feel can be adjusted in one place.
export const CONFIG = {
  // Weight of the new sample in the exponential moving average (0..1).
  smoothing: 0.6,
  // How long (ms) to keep showing the last strings after a hand disappears.
  holdMs: 150,
  // Half-width (px) around each string where side state does not flip, preventing noise triggers.
  deadbandPx: 8,
  // Extra distance (px) past endpoints A and B that still counts as touching the string.
  endTolerancePx: 30,
  // Minimum time (ms) between consecutive plucks on the same string.
  debounceMs: 80,
  // Pluck speed (px/s) that maps to full note velocity (1.0).
  fullVelocitySpeed: 1000,
  // Neon hue (HSL degrees) for each of the five strings.
  fxHues: [180, 200, 320, 45, 140],
  // Caps prevent unbounded draw cost during rapid strumming.
  maxTrails: 30,
  maxSparkles: 300,
  // EMA weight and band-edge hysteresis (fraction of frame height) for chord selection.
  chordSmoothing: 0.3,
  chordHysteresis: 0.04,
  // Requested webcam resolution (ideal hint; e.g. 1280x720 or 960x540).
  cameraWidth: 1280,
  cameraHeight: 720,
  // When true, feed MediaPipe a 640x360 offscreen copy to boost detection FPS on slower GPUs/CPUs.
  downscaleDetection: false,
  // Drum bus gain and tempo bounds.
  drumGain: 0.5,
  drumDefaultBpm: 100,
  drumMinBpm: 90,
  drumMaxBpm: 120,
  // Palm-mute pinch thresholds (fraction of chord palm size 0->9) and post-release guard.
  pinchEngageRatio: 0.25,
  pinchReleaseRatio: 0.35,
  muteTauSeconds: 0.03,
  muteCooldownMs: 150,
  // Vibrato LFO and wrist-speed mapping.
  vibratoHz: 5.5,
  vibratoSmoothing: 0.35,
  vibratoFullSpeedPx: 600,
  vibratoMaxCents: 30,
  // Maximum hands tracked simultaneously by MediaPipe.
  numHands: 2,
  // Minimum detection, presence, and tracking confidence for MediaPipe HandLandmarker.
  handConfidence: 0.3,
  // Brighten dark camera frames before hand detection (auto amount, off in bright rooms). Toggle with key L.
  detectBoost: true,
  // Distinct neon palettes for Player A (cyan) and Player B (pink/amber).
  playerAHues: [180, 190, 200, 175, 195],
  playerBHues: [325, 340, 35, 45, 315],
  // Pinch detector thresholds (gap / palm) with hysteresis.
  pinchOn: 0.25,
  pinchOff: 0.35,
  // Anti-false-pinch: frames in a row the gap must stay small before a pinch starts (detection frames, not display frames).
  pinchConfirmFrames: 2,
  // Hands smaller than this fraction of frame width are treated as phantom detections and cannot pinch.
  minPalmFrac: 0.04,
  // After a pinch ends, ignore that hand's fingertips for plucking for this long (ms), so releasing never plucks.
  postPinchQuietMs: 250,
  // A drawn string is only created if both pinches were held at least this long (ms).
  minDraftMs: 250,
  // Two pinching hands whose wrists are closer than this fraction of frame width are the same hand detected twice.
  minWristSepFrac: 0.05,
  // Free-string editor limits and geometry (fractions of frame width W).
  maxStrings: 8,
  minLength: 0.08,
  endGrabRadius: 0.04,
  snapDistance: 0.05,
  // Top-level interaction mode: 'free' or 'hands' (toggled with key M).
  mode: 'free',
  // Sub-mode in 'hands' mode: 'chords' or 'pentatonic' (toggled with key P).
  tuningMode: 'chords',
  // Skeleton style: 'off', 'demo' (green/red), or 'mono' (1px white bones + lime joints), cycled with K.
  skeleton: 'off',
  // Wave glow palette ('lime' | 'spectrum', toggled with G) and dual-pass bloom toggle (key B).
  glowMode: 'lime',
  bloom: true,
  // Per-string instrument split mode (toggled with V) and default voice per slot (0..7).
  split: false,
  stringVoices: [
    'acoustic',
    'classical',
    'electric',
    'crunch',
    'harp',
    'acoustic',
    'classical',
    'electric',
  ],
  // Fixed-size spark ring buffer and physics constants (V3).
  sparks: {
    poolSize: 800,
    baseCount: 22,
    speedCount: 38,
    maxSpeedNorm: 1400,
    angleSpread: 1.2,
    baseVel: 140,
    burstVel: 620,
    liftVy: 40,
    minLife: 0.35,
    lifeRange: 0.6,
    minSize: 1.1,
    sizeRange: 1.9,
    hueJitter: 7,
    drag: 2.3,
    gravity: 300,
    maxDt: 0.05,
    tailSeconds: 0.04,
    minTailPx: 2,
  },
  // Tabla hand strikes: speeds are fractions of frame width per second (downward index fingertip).
  tablaHands: {
    hitSpeed: 0.55,
    fullSpeed: 1.0,
    rearmSpeed: 0.2,
    rearmMs: 120,
  },
  // Tabla modal synthesis tuning (B3..G#4, default E4 329.63 Hz).
  tabla: {
    tonic: 329.63,
  },
};
