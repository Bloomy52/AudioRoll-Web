// A file's loop chunk, read with the app's own readers (src/wav.cpp): a WAV `smpl` loop, else an AIFF `INST` sustain
// (else release) loop. For decoder.c, which then looks for loop tags as the app does (src/ffmpeg_audio.cpp).
#include "wav.hpp"

#include <cstdint>
#include <exception>
#include <limits>

// The loop's frames at the file's own rate, end exclusive; 0 when there is none. The end is not yet fitted to the
// audio: the caller knows how much of it was decoded.
extern "C" int ard_chunk_loop(const char* path, std::uint32_t* start, std::uint64_t* end) {
    try {
        // As long as a frame count can be, so nothing is clamped here.
        constexpr auto any = std::numeric_limits<std::uint32_t>::max();
        auto loop = audioroll::readWavLoop(path, any);
        if (!loop) loop = audioroll::readAiffLoop(path, any);
        if (!loop) return 0;
        *start = loop->start;
        *end = loop->end;
        return 1;
    } catch (const std::exception&) {
        return 0;
    }
}
