// The demo's whole C surface: an analysis (Detailed by default) and getters for the grid it makes.
// The same file builds natively (see CMakeLists.txt) so golden grids come from identical code.
#include "spectrogram.hpp"

#include <cstdint>
#include <exception>
#include <memory>
#include <optional>
#include <vector>

#ifdef __EMSCRIPTEN__
#include <emscripten.h>
#define AR_EXPORT extern "C" EMSCRIPTEN_KEEPALIVE
#else
#define AR_EXPORT extern "C"
#endif

namespace {
struct Result {
    audioroll::Spectrogram grid;
};
const Result* as(std::uintptr_t h) { return reinterpret_cast<const Result*>(h); }
std::optional<audioroll::SampleLoop> nextLoop; // ar_set_loop's, for the analyses that follow.
} // namespace

// The sound's loop for the analyses that follow, in frames, end exclusive (as the app's SampleLoop); start >= end
// clears it. The core uses a loop that runs to the end of the audio it is given: rows near the end hear the loop
// start after it, as playback does when it repeats. Any other loop leaves the analysis as it was.
AR_EXPORT void ar_set_loop(std::uint32_t start, std::uint32_t end) {
    nextLoop = start < end ? std::optional(audioroll::SampleLoop{start, end}) : std::nullopt;
}
// The loop set with ar_set_loop, for other entries built on this API; both 0 when there is none.
AR_EXPORT std::uint32_t ar_loop_start() { return nextLoop ? nextLoop->start : 0; }
AR_EXPORT std::uint32_t ar_loop_end() { return nextLoop ? nextLoop->end : 0; }

// Interleaved stereo s16 in, analysed in `mode` (audioroll::StreamAnalysis as a number). Returns a handle, or 0 on
// failure (too short, rate under 8 kHz, a mode this build leaves out, or an exception).
AR_EXPORT std::uintptr_t ar_analyze_mode(const std::int16_t* stereo, std::uint32_t frames, std::uint32_t rate,
                                         std::int32_t mode) {
    using audioroll::StreamAnalysis;
    if (mode < std::int32_t(StreamAnalysis::Fast) || mode > std::int32_t(StreamAnalysis::BasicPitch)) return 0;
    try {
        const std::vector<std::int16_t> pcm(stereo, stereo + std::size_t(frames) * 2);
        auto result = std::make_unique<Result>();
        result->grid = audioroll::analyzeSpectrogram(pcm, rate, nullptr, StreamAnalysis(mode), nextLoop, nullptr,
                                                     audioroll::NoteTracker::Rules);
        if (result->grid.empty()) return 0;
        return reinterpret_cast<std::uintptr_t>(result.release());
    } catch (const std::exception&) {
        return 0;
    }
}

// Detailed, the demo's mode.
AR_EXPORT std::uintptr_t ar_analyze(const std::int16_t* stereo, std::uint32_t frames, std::uint32_t rate) {
    return ar_analyze_mode(stereo, frames, rate, std::int32_t(audioroll::StreamAnalysis::Detailed));
}

AR_EXPORT void ar_free(std::uintptr_t h) { delete as(h); }

AR_EXPORT std::uint32_t ar_rows(std::uintptr_t h) { return std::uint32_t(as(h)->grid.rows); }
AR_EXPORT double ar_hop(std::uintptr_t h) { return as(h)->grid.hop; }
AR_EXPORT std::int32_t ar_first_key(std::uintptr_t h) { return as(h)->grid.firstKey; }
AR_EXPORT std::int32_t ar_last_key(std::uintptr_t h) { return as(h)->grid.lastKey; }
AR_EXPORT std::int32_t ar_keys() { return audioroll::spectrumKeys; }
AR_EXPORT std::int32_t ar_key_base() { return audioroll::spectrumFirstKey; }
AR_EXPORT std::int32_t ar_percussion_bands() { return audioroll::percussionBands; }

// rows * ar_keys() bytes, row-major, column 0 = ar_key_base().
AR_EXPORT const std::uint8_t* ar_level(std::uintptr_t h) { return as(h)->grid.level.data(); }
AR_EXPORT const std::uint8_t* ar_balance(std::uintptr_t h) { return as(h)->grid.balance.data(); }
// rows * ar_percussion_bands() bytes each.
AR_EXPORT const std::uint8_t* ar_percussion(std::uintptr_t h) { return as(h)->grid.percussion.data(); }
AR_EXPORT const std::uint8_t* ar_percussion_key(std::uintptr_t h) { return as(h)->grid.percussionKey.data(); }
