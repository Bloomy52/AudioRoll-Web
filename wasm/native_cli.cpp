// Native twin of the WASM module for golden grids: native_cli <in.s16 stereo> <rate> <out.grid> [mode].
// mode is audioroll::StreamAnalysis as a number; Detailed (1) when left out.
// Output: u32 rows, i32 firstKey, i32 lastKey, then rows*84 level bytes and rows*84 balance bytes.
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <vector>

extern "C" {
std::uintptr_t ar_analyze_mode(const std::int16_t*, std::uint32_t, std::uint32_t, std::int32_t);
std::uint32_t ar_rows(std::uintptr_t);
std::int32_t ar_first_key(std::uintptr_t);
std::int32_t ar_last_key(std::uintptr_t);
std::int32_t ar_keys();
const std::uint8_t* ar_level(std::uintptr_t);
const std::uint8_t* ar_balance(std::uintptr_t);
void ar_free(std::uintptr_t);
}

int main(int argc, char** argv) {
    if (argc != 4 && argc != 5) return 2;
    const std::int32_t mode = argc == 5 ? std::atoi(argv[4]) : 1;
    std::FILE* in = std::fopen(argv[1], "rb");
    if (!in) return 1;
    std::vector<std::int16_t> pcm;
    std::int16_t buf[4096];
    for (std::size_t n; (n = std::fread(buf, 2, 4096, in)) > 0;) pcm.insert(pcm.end(), buf, buf + n);
    std::fclose(in);
    const auto h = ar_analyze_mode(pcm.data(), std::uint32_t(pcm.size() / 2), std::uint32_t(std::atoi(argv[2])), mode);
    if (!h) return 3;
    const std::uint32_t rows = ar_rows(h);
    const std::int32_t first = ar_first_key(h), last = ar_last_key(h);
    const std::size_t cells = std::size_t(rows) * std::size_t(ar_keys());
    std::FILE* out = std::fopen(argv[3], "wb");
    std::fwrite(&rows, 4, 1, out);
    std::fwrite(&first, 4, 1, out);
    std::fwrite(&last, 4, 1, out);
    std::fwrite(ar_level(h), 1, cells, out);
    std::fwrite(ar_balance(h), 1, cells, out);
    std::fclose(out);
    ar_free(h);
    return 0;
}
