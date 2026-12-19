// spectrogram.cpp dispatches to these for the modes the demo does not offer. They are linked, never called:
// the API only ever asks for StreamAnalysis::Detailed.
#include "aer.hpp"
#include "basic_pitch.hpp"

namespace audioroll {

namespace aer {
Spectrogram analyze(const std::vector<std::int16_t>&, unsigned, const std::atomic<bool>*, std::optional<SampleLoop>,
                    Trace*) {
    return {};
}
} // namespace aer

namespace basic_pitch {
Spectrogram analyze(const std::vector<std::int16_t>&, unsigned, const std::atomic<bool>*, std::optional<SampleLoop>) {
    return {};
}
} // namespace basic_pitch

} // namespace audioroll
