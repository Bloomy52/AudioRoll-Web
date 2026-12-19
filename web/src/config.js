// Every tunable lives here. MIN_SECONDS is a promise to the user and is never lowered.
export const MIN_SECONDS = 30;            // Shown on every device, no exceptions.
export const MAX_SECONDS = 60;            // Only for devices that pass the probe below.
export const TARGET_ANALYSIS_SECONDS = 15; // Extend to MAX_SECONDS only if the projected analysis stays under this.
export const PROBE_SECONDS = 3;           // Length of the timing probe run before the real analysis.
export const PROBE_SAFETY = 1.3;          // The probe may land on a quiet intro; pad its extrapolation.
export const MAX_FILE_BYTES_NO_WORKERFS = 200 * 1024 * 1024; // MEMFS fallback guard.
export const FADE_OUT_SECONDS = 1.5;

export const REPO_URL = 'https://github.com/Bloomy52/AudioRoll-Web';
export const APP_URL = 'https://github.com/Bloomy52/AudioRoll';
export const RELEASES_URL = 'https://github.com/Bloomy52/AudioRoll/releases';
export const CORE_VERSION = 'v1.2.0'; // The pinned vendor/AudioRoll tag; keep in step with the submodule.

export const LOCKED_MODES = ['Fast', 'AER', 'Lead vocal', 'MIDI sidecar', 'Spatial audio', 'Video export', 'WAV export'];
