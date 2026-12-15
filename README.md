# Air Guitar

Webcam hand-tracking air guitar built with plain HTML, CSS, ES modules, Canvas 2D, and Web Audio (plus a single-file Python desktop port in `air_guitar.py`).

## Setup & Run

Serve this folder over `http://localhost` (webcam access requires `localhost` or `https://`):

```powershell
py -m http.server 8000
```

Then open `http://localhost:8000` and click **Start camera**.

## Keyboard Controls

- **M** — Cycle mode (`Free` air-drawn strings -> `Hands` 5-string chord mode -> `Tabla` two-drum modal percussion)
- **T** — Start / stop the tabla theka loop (`Teental · 16`, `Keherwa · 8`, `Dadra · 6`, `50`–`160` BPM)
- **I** / **Shift+I** — Next / previous instrument (`ACO`, `NYL`, `ELE`, `CRN`, `HRP`)
- **V** — Toggle per-string split voices (`String 1`–`8`)
- **K** — Cycle skeleton style (`off`, `demo` green/red, `mono` 1 px white/lime)
- **G** — Toggle wave glow palette (`lime` vs. `spectrum`)
- **B** — Toggle dual-pass bloom on/off
- **D** — Toggle debug overlay (fingertip dead-band circles, pluck count, pinch ratio)
- **Z** or **Backspace** — Undo last free string (`Free` mode)
- **C** — Clear all free strings (`Free` mode)
- **P** — Toggle `Chords` (`Em`, `G`, `C`, `D`) vs. `Pentatonic` scale windows (`Hands` mode)

## On-Screen Controls & Gestures

- **Free mode (default):** Pinch with both hands and pull apart to stretch a string (`up to 8`), release to commit, grab near an end to move/snap, and flick any finger across it to play E minor pentatonic notes mapped by string length.
- **Hands mode:** Left hand height picks the chord (`Em`, `G`, `C`, `D`) and right-hand fingers strum the 5 dashed strings; **2P: On/Off** enables 4-hand duet play.
- **Tabla mode:** Strike downward onto the **Bayan** (`GE` inner / `KE` outer) or **Dayan** (`TI · RE` center alternating every hit, `TUN`, `TIN`, `NA` outer) with either index fingertip or mouse/touch; slide toward the dark Bayan syahi patch after hitting `GE` to bend pitch up (`meend`), hit both drums together for `DHA`/`DHIN`, and choose the **Tonic** (`B3`–`G#4`, default `E4 · 330 Hz`) below the stage.
- **Palm mute & vibrato:** Pinching your left thumb and index finger damps active voices; waving your right wrist adds 5.5 Hz pitch vibrato.
- **Drums / Record / Jam:** Start synthesized lookahead drums (`90`–`120` BPM), export a composite `.webm` clip (`air-guitar-jam.webm`), or share copy-paste WebRTC data-channel plucks.
