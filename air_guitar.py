"""Air Guitar desktop app (Track B, Step 4): full webcam hand-tracking guitar with Karplus-Strong audio."""

import math
import os
import sys
import threading
import time
import cv2
import mediapipe as mp
import numpy as np
import sounddevice as sd
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision

CONFIG = {
    "smoothing": 0.6,
    "hold_ms": 150,
    "deadband_px": 8,
    "end_tolerance_px": 30,
    "debounce_ms": 80,
    "pluck_flash_ms": 150,
    "sample_rate": 44100,
    "full_velocity_speed": 1000.0,
    "max_voices": 12,
    # E minor open tuning in Hz (E3, G3, B3, E4, G4).
    "tuning": [164.81, 196.00, 246.94, 329.63, 392.00],
}

TARGET_WIDTH = 1280
TARGET_HEIGHT = 720
WINDOW_TITLE = "Air Guitar"
MODEL_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "hand_landmarker.task")

TIP_IDS = (4, 8, 12, 16, 20)
NUM_STRINGS = 5

# OpenCV uses BGR ordering: green bones and red joints.
BONE_BGR = (106, 224, 39)
JOINT_BGR = (59, 59, 255)


def render_pluck(freq: float, sr: int = CONFIG["sample_rate"]) -> np.ndarray:
    """Synthesize one Karplus-Strong plucked note as a pitch-corrected float32 array."""
    n_delay = max(2, round(sr / freq))
    line = np.random.uniform(-1.0, 1.0, size=n_delay)
    out_len = int(sr * 1.5)
    out = np.empty(out_len, dtype=np.float64)

    for n in range(out_len):
        i = n % n_delay
        out[n] = line[i]
        line[i] = 0.996 * 0.5 * (line[i] + line[(i + 1) % n_delay])

    # Fade the last 60 ms linearly to zero so the note never ends with a click.
    fade_samples = min(out_len, int(sr * 0.06))
    out[-fade_samples:] *= np.linspace(1.0, 0.0, fade_samples, dtype=np.float64)

    # Averaging line[i] with line[i + 1] shifts phase by half a sample per cycle, making the real
    # period N - 0.5 samples (playing sharp). Resampling at step = freq / actual_freq restores true pitch.
    actual_freq = sr / (n_delay - 0.5)
    step = freq / actual_freq
    x_new = np.arange(0.0, out_len - 1, step, dtype=np.float64)
    corrected = np.interp(x_new, np.arange(out_len, dtype=np.float64), out)
    return corrected.astype(np.float32)


class AudioMixer:
    """Lock-protected polyphonic mixer driven by one low-latency sounddevice OutputStream."""

    def __init__(self, tuning: list[float], sr: int = CONFIG["sample_rate"], max_voices: int = CONFIG["max_voices"]) -> None:
        self.sr = sr
        self.tuning = list(tuning)
        self.max_voices = max_voices
        self.fade_total = max(1, int(sr * 0.02))
        self.cache = {freq: render_pluck(freq, sr) for freq in self.tuning}
        self.voices = []
        self.lock = threading.Lock()

    def pluck(self, string_idx: int, speed: float) -> None:
        if not (0 <= string_idx < len(self.tuning)):
            return
        freq = self.tuning[string_idx]
        buf = self.cache.get(freq)
        if buf is None:
            buf = render_pluck(freq, self.sr)
            self.cache[freq] = buf

        gain = 0.35 + 0.65 * min(speed / CONFIG["full_velocity_speed"], 1.0)
        new_voice = {
            "string": string_idx,
            "buf": buf,
            "pos": 0,
            "gain": gain,
            "fade_rem": -1,
        }

        with self.lock:
            # One active voice per string: smoothly fade out any ringing note on this string over ~20 ms.
            for v in self.voices:
                if v["string"] == string_idx and v["fade_rem"] < 0:
                    v["fade_rem"] = self.fade_total
            self.voices.append(new_voice)
            while len(self.voices) > self.max_voices:
                self.voices.pop(0)

    def callback(self, outdata, frames, _time_info, _status) -> None:
        outdata.fill(0.0)
        mix = outdata[:, 0]

        with self.lock:
            alive = []
            for v in self.voices:
                buf = v["buf"]
                pos = v["pos"]
                avail = len(buf) - pos
                if avail <= 0:
                    continue

                take = min(frames, avail)
                chunk = buf[pos : pos + take] * v["gain"]

                if v["fade_rem"] >= 0:
                    fade_take = min(take, v["fade_rem"])
                    if fade_take > 0:
                        start_f = v["fade_rem"]
                        end_f = start_f - fade_take
                        env = np.linspace(
                            start_f / self.fade_total,
                            end_f / self.fade_total,
                            fade_take,
                            endpoint=False,
                            dtype=np.float32,
                        )
                        mix[:fade_take] += chunk[:fade_take] * env
                    v["fade_rem"] -= fade_take
                    if v["fade_rem"] <= 0:
                        continue
                else:
                    mix[:take] += chunk

                v["pos"] = pos + take
                if v["pos"] < len(buf):
                    alive.append(v)

            self.voices = alive

        np.clip(mix, -1.0, 1.0, out=mix)


def open_camera(index: int):
    """Open a camera device and request the target resolution (hint only)."""
    cap = cv2.VideoCapture(index)
    if not cap.isOpened():
        cap.release()
        return None
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, TARGET_WIDTH)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, TARGET_HEIGHT)
    return cap


def to_px(landmark, width: int, height: int) -> tuple[int, int]:
    """Convert normalized [0..1] landmark to pixel coords on the already-flipped frame."""
    return (int(landmark.x * width), int(landmark.y * height))


def assign_hands(hand_landmarks_list, width: int, height: int):
    """Convert landmarks to pixel space and assign chord (left) vs strum (right) by wrist x."""
    hands = [[to_px(lm, width, height) for lm in hand] for hand in hand_landmarks_list]
    if len(hands) != 2:
        return hands, None
    hands.sort(key=lambda pts: pts[0][0])
    return hands, (hands[0], hands[1])


def draw_skeleton(frame, points: list[tuple[int, int]]) -> None:
    """Draw hand bones and joints in OpenCV BGR space."""
    for conn in vision.HandLandmarksConnections.HAND_CONNECTIONS:
        cv2.line(frame, points[conn.start], points[conn.end], BONE_BGR, 2)
    for pt in points:
        cv2.circle(frame, pt, 4, JOINT_BGR, -1)


def draw_dashed_line(frame, p1, p2, color=(255, 255, 255), thickness=2, dash=8, gap=8) -> None:
    """Draw a dashed line between two points using short cv2.line segments."""
    dx = float(p2[0] - p1[0])
    dy = float(p2[1] - p1[1])
    length = math.hypot(dx, dy)
    if length < 1e-6:
        return
    ux, uy = dx / length, dy / length
    step = dash + gap
    pos = 0.0
    while pos < length:
        end = min(pos + dash, length)
        a = (int(round(p1[0] + ux * pos)), int(round(p1[1] + uy * pos)))
        b = (int(round(p1[0] + ux * end)), int(round(p1[1] + uy * end)))
        cv2.line(frame, a, b, color, thickness, cv2.LINE_AA)
        pos += step


class StringWeb:
    """Smooths matching fingertip pairs into five strings and holds briefly across dropouts."""

    def __init__(self, smoothing: float, hold_ms: float) -> None:
        self.smoothing = smoothing
        self.hold_ms = hold_ms
        self.smooth_chord = None
        self.smooth_strum = None
        self.last_seen_ms = -math.inf

    def update(self, assigned_pair, now_ms: float):
        if assigned_pair is not None:
            chord_pts, strum_pts = assigned_pair
            raw_chord = np.array([chord_pts[i] for i in TIP_IDS], dtype=np.float64)
            raw_strum = np.array([strum_pts[i] for i in TIP_IDS], dtype=np.float64)
            self.last_seen_ms = now_ms

            if self.smooth_chord is None:
                self.smooth_chord = raw_chord
                self.smooth_strum = raw_strum
            else:
                a = self.smoothing
                self.smooth_chord = self.smooth_chord + a * (raw_chord - self.smooth_chord)
                self.smooth_strum = self.smooth_strum + a * (raw_strum - self.smooth_strum)

            return True, self.smooth_chord.copy(), self.smooth_strum.copy()

        if self.smooth_chord is not None and (now_ms - self.last_seen_ms) <= self.hold_ms:
            return True, self.smooth_chord.copy(), self.smooth_strum.copy()

        self.smooth_chord = None
        self.smooth_strum = None
        return False, None, None


class StrumDetector:
    """Detects finger crossings across moving strings via signed perpendicular distance."""

    def __init__(self, deadband_px: float, end_tolerance_px: float, debounce_ms: float) -> None:
        self.deadband_px = deadband_px
        self.end_tolerance_px = end_tolerance_px
        self.debounce_ms = debounce_ms
        self.side = np.zeros((NUM_STRINGS, NUM_STRINGS), dtype=np.int8)
        self.prev_d = np.full((NUM_STRINGS, NUM_STRINGS), np.nan, dtype=np.float64)
        self.last_pluck_ms = np.full(NUM_STRINGS, -math.inf, dtype=np.float64)
        self.prev_now_ms = None

    def reset(self) -> None:
        self.side.fill(0)
        self.prev_d.fill(np.nan)
        self.last_pluck_ms.fill(-math.inf)
        self.prev_now_ms = None

    def update(self, visible: bool, chord_tips, strum_tips, now_ms: float):
        if not visible or chord_tips is None or strum_tips is None:
            self.reset()
            return []

        dt_s = (now_ms - self.prev_now_ms) / 1000.0 if self.prev_now_ms is not None else 0.0
        events = []

        for s in range(NUM_STRINGS):
            a = chord_tips[s]
            b = strum_tips[s]
            abx = b[0] - a[0]
            aby = b[1] - a[1]
            length = math.hypot(abx, aby)
            if length < 1e-6:
                continue

            # Vectorized signed distance and along-string projection for all 5 strum fingertips at once.
            ap = strum_tips - a
            d_all = (abx * ap[:, 1] - aby * ap[:, 0]) / length
            along_all = (ap[:, 0] * abx + ap[:, 1] * aby) / length

            for j in range(NUM_STRINGS):
                if j == s:
                    continue

                d = float(d_all[j])
                along = float(along_all[j])
                prev_side = int(self.side[j, s])
                if d > self.deadband_px:
                    next_side = 1
                elif d < -self.deadband_px:
                    next_side = -1
                else:
                    next_side = prev_side

                near_length = -self.end_tolerance_px <= along <= length + self.end_tolerance_px
                if (
                    prev_side != 0
                    and next_side != prev_side
                    and near_length
                    and (now_ms - self.last_pluck_ms[s]) >= self.debounce_ms
                ):
                    prev_d = self.prev_d[j, s]
                    speed = abs(d - prev_d) / dt_s if (not math.isnan(prev_d) and dt_s > 0.0) else 0.0
                    self.last_pluck_ms[s] = now_ms
                    events.append((s, speed))

                self.side[j, s] = next_side
                self.prev_d[j, s] = d

        self.prev_now_ms = now_ms
        return events


def main() -> None:
    if not os.path.isfile(MODEL_PATH):
        print(f"Error: model file not found at {MODEL_PATH}")
        print(
            "Download it once with:\n"
            "  curl.exe -L -o hand_landmarker.task "
            "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
        )
        sys.exit(1)

    cap = open_camera(0)
    if cap is None:
        print("Camera 0 could not be opened. Trying camera 1...")
        cap = open_camera(1)
    if cap is None:
        print("Error: no working camera found at index 0 or 1.")
        sys.exit(1)

    actual_w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    actual_h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    print(f"Camera opened: requested {TARGET_WIDTH}x{TARGET_HEIGHT}, delivered {actual_w}x{actual_h}")

    mixer = AudioMixer(CONFIG["tuning"], CONFIG["sample_rate"], CONFIG["max_voices"])
    stream = sd.OutputStream(
        samplerate=CONFIG["sample_rate"],
        channels=1,
        dtype="float32",
        latency="low",
        callback=mixer.callback,
    )
    stream.start()

    landmarker = vision.HandLandmarker.create_from_options(
        vision.HandLandmarkerOptions(
            base_options=mp_python.BaseOptions(model_asset_path=MODEL_PATH),
            running_mode=vision.RunningMode.VIDEO,
            num_hands=2,
        )
    )

    string_web = StringWeb(CONFIG["smoothing"], CONFIG["hold_ms"])
    strum_detector = StrumDetector(
        CONFIG["deadband_px"], CONFIG["end_tolerance_px"], CONFIG["debounce_ms"]
    )
    flash_until_ms = np.zeros(NUM_STRINGS, dtype=np.float64)

    fps = 0.0
    frame_count = 0
    window_start = time.perf_counter()
    last_timestamp_ms = -1

    try:
        while True:
            ok, frame = cap.read()
            if not ok:
                print("Warning: failed to read frame from camera.")
                break

            # Mirror first so MediaPipe sees the same coordinates we display; no x-flip needed later.
            frame = cv2.flip(frame, 1)
            h, w = frame.shape[:2]

            rgb = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
            image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
            # MediaPipe VIDEO mode requires strictly increasing integer timestamps.
            timestamp_ms = max(int(time.monotonic() * 1000), last_timestamp_ms + 1)
            last_timestamp_ms = timestamp_ms
            result = landmarker.detect_for_video(image, timestamp_ms)

            now_s = time.perf_counter()
            now_ms = now_s * 1000.0

            hands, assigned = assign_hands(result.hand_landmarks, w, h)
            visible, chord_tips, strum_tips = string_web.update(assigned, now_ms)

            if not visible:
                strum_detector.reset()
            else:
                for string_idx, speed in strum_detector.update(visible, chord_tips, strum_tips, now_ms):
                    print("PLUCK", string_idx, round(speed))
                    flash_until_ms[string_idx] = now_ms + CONFIG["pluck_flash_ms"]
                    mixer.pluck(string_idx, speed)

            for points in hands:
                draw_skeleton(frame, points)

            if visible:
                for i in range(NUM_STRINGS):
                    if now_ms < flash_until_ms[i]:
                        a = (int(round(chord_tips[i, 0])), int(round(chord_tips[i, 1])))
                        b = (int(round(strum_tips[i, 0])), int(round(strum_tips[i, 1])))
                        cv2.line(frame, a, b, (255, 255, 255), 5, cv2.LINE_AA)
                    else:
                        draw_dashed_line(frame, chord_tips[i], strum_tips[i])

            frame_count += 1
            elapsed = now_s - window_start
            if elapsed >= 1.0:
                fps = frame_count / elapsed
                frame_count = 0
                window_start = now_s

            cv2.putText(
                frame,
                f"FPS: {fps:.1f}",
                (20, 40),
                cv2.FONT_HERSHEY_SIMPLEX,
                1.0,
                (255, 255, 255),
                2,
                cv2.LINE_AA,
            )
            cv2.imshow(WINDOW_TITLE, frame)

            if cv2.waitKey(1) & 0xFF == ord("q"):
                break
    finally:
        stream.stop()
        stream.close()
        landmarker.close()
        cap.release()
        cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
