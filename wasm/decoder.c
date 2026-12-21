// Minimal audio decoder on libavformat/libavcodec/libswresample. Reads a file path (WORKERFS or MEMFS), returns
// interleaved stereo s16 at the file's own sample rate (as the app does), at most max_seconds long.
// As in the app (src/ffmpeg_audio.cpp, gui/jobs.cpp): `track` is the n-th audio stream, as ffmpeg's 0:a:n, and the
// first by default; its channels are never mixed down. `pair` picks two of them (channels 2p and 2p + 1, or 2p alone,
// doubled, when it is the last of an odd count), played as they are. Every audio stream is described, for the picker.
// The file's loop is found as the app finds it (src/ffmpeg_audio.cpp): a WAV or AIFF loop chunk (loops.cpp), else
// LOOPSTART with LOOPEND or LOOPLENGTH tags.
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/log.h>
#include <libavutil/mem.h>
#include <libavutil/opt.h>
#include <libswresample/swresample.h>
#include <ctype.h>
#include <emscripten.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

// Anything above this is resampled down: the analysis cost grows with the rate and nothing above 24 kHz matters to it.
#define ARD_MAX_RATE 48000

#define ARD_MAX_TRACKS 32
typedef struct { uint32_t channels; const char* codec; char* language; char* title; } Track;
typedef struct {
  int16_t* pcm; uint32_t frames; uint32_t rate; uint32_t channels; int error;
  uint32_t track_count; Track tracks[ARD_MAX_TRACKS];
  uint32_t loop_start, loop_end; // Frames of the decoded audio, end exclusive; equal when it has no loop.
} Decoded;
enum { ARD_OK = 0, ARD_OPEN = 1, ARD_NO_AUDIO = 2, ARD_DECODE = 3, ARD_MEMORY = 4 };

static char* copy_tag(AVDictionary* meta, const char* key) {
  const AVDictionaryEntry* e = av_dict_get(meta, key, NULL, 0);
  return e && e->value[0] ? strdup(e->value) : NULL;
}

int ard_chunk_loop(const char* path, uint32_t* start, uint64_t* end); // loops.cpp

// A tag's whole value as a count of frames, as the app reads one (whitespace around digits only).
static int tag_frames(AVDictionary* const* metas, const char* const* keys, uint64_t* out) {
  for (int m = 1; m >= 0; m--) { // The stream's tags win over the file's.
    for (const char* const* key = keys; *key; key++) {
      const AVDictionaryEntry* e = metas[m] ? av_dict_get(metas[m], *key, NULL, 0) : NULL; // Any case, as the app.
      if (!e) continue;
      const char* p = e->value;
      while (isspace((unsigned char)*p)) p++;
      if (!isdigit((unsigned char)*p)) continue;
      char* rest;
      const unsigned long long value = strtoull(p, &rest, 10);
      while (isspace((unsigned char)*rest)) rest++;
      if (*rest) continue;
      *out = value;
      return 1;
    }
  }
  return 0;
}

// The loop in the decoded audio. Read at the file's rate `source_rate` and moved to the decoded rate. As the app
// (fitLoop in src/audio.hpp), an end past the audio is clamped to it, and a start with no end or length loops to the
// end; but when only the first part of the file was decoded (`whole` is 0), a loop must end inside that part, since a
// loop running past it cannot be heard here.
static void find_loop(Decoded* d, const char* path, AVFormatContext* fmt, int index, int source_rate, int whole) {
  uint32_t chunk_start = 0; uint64_t start = 0, end = 0;
  int found = ard_chunk_loop(path, &chunk_start, &end);
  start = chunk_start;
  if (!found) {
    static const char* const starts[] = { "loopstart", "loop_start", NULL };
    static const char* const ends[] = { "loopend", "loop_end", NULL };
    static const char* const lengths[] = { "looplength", "loop_length", NULL };
    AVDictionary* metas[2] = { fmt->metadata, fmt->streams[index]->metadata };
    if (!tag_frames(metas, starts, &start)) return;
    uint64_t length;
    if (tag_frames(metas, ends, &end)) found = 1;
    else if (tag_frames(metas, lengths, &length)) { end = start + length; found = 1; }
    else if (!whole) return; // To the end of the file, which was not decoded.
    else end = UINT64_MAX;
  }
  const double scale = source_rate > 0 ? (double)d->rate / source_rate : 1;
  double from = (double)start * scale, to = end == UINT64_MAX ? d->frames : (double)end * scale;
  if (to > d->frames) { if (!whole) return; to = d->frames; }
  const uint32_t s = (uint32_t)(from + 0.5), e = (uint32_t)(to + 0.5);
  if (s < e) { d->loop_start = s; d->loop_end = e; }
}

// `src` holds `width` channels a frame; `left` and `right` are the two that are kept.
static int append(Decoded* d, size_t* cap, const int16_t* src, int frames, int width, int left, int right, uint32_t limit) {
  if (d->frames + (uint32_t)frames > limit) frames = (int)(limit - d->frames);
  if (frames <= 0) return 0;
  if (d->frames + (size_t)frames > *cap) {
    size_t next = *cap ? *cap * 2 : 1 << 18;
    while (next < d->frames + (size_t)frames) next *= 2;
    if (next > limit) next = limit;
    int16_t* grown = realloc(d->pcm, next * 4);
    if (!grown) return -1;
    d->pcm = grown; *cap = next;
  }
  int16_t* out = d->pcm + (size_t)d->frames * 2;
  for (int i = 0; i < frames; i++) { out[2 * i] = src[i * width + left]; out[2 * i + 1] = src[i * width + right]; }
  d->frames += (uint32_t)frames;
  return frames;
}

static int convert(Decoded* d, size_t* cap, SwrContext* swr, const AVFrame* in, int width, int left, int right, uint32_t limit) {
  int out_n = swr_get_out_samples(swr, in ? in->nb_samples : 0) + 32;
  int16_t* tmp = av_malloc((size_t)out_n * width * 2);
  if (!tmp) return -1;
  uint8_t* out[1] = { (uint8_t*)tmp };
  int got = swr_convert(swr, out, out_n, in ? (const uint8_t**)in->extended_data : NULL, in ? in->nb_samples : 0);
  int r = got > 0 ? append(d, cap, tmp, got, width, left, right, limit) : 0;
  av_free(tmp);
  return r;
}

EMSCRIPTEN_KEEPALIVE Decoded* ard_decode(const char* path, double max_seconds, int track, int pair) {
  av_log_set_level(AV_LOG_QUIET); // Timestamp nags on mp3 padding are not errors.
  Decoded* d = calloc(1, sizeof *d);
  AVFormatContext* fmt = NULL; AVCodecContext* ctx = NULL; SwrContext* swr = NULL;
  AVPacket* pkt = av_packet_alloc(); AVFrame* frame = av_frame_alloc();
  size_t cap = 0; uint32_t limit = 0;
  if (!d || !pkt || !frame) { if (d) d->error = ARD_MEMORY; goto done; }
  if (avformat_open_input(&fmt, path, NULL, NULL) < 0 || avformat_find_stream_info(fmt, NULL) < 0) { d->error = ARD_OPEN; goto done; }
  int index = -1;
  for (unsigned i = 0; i < fmt->nb_streams; i++) {
    const AVStream* st = fmt->streams[i];
    if (st->codecpar->codec_type != AVMEDIA_TYPE_AUDIO) continue;
    if ((int)d->track_count == track) index = (int)i;
    if (d->track_count == ARD_MAX_TRACKS) continue;
    Track* t = &d->tracks[d->track_count++];
    t->channels = (uint32_t)st->codecpar->ch_layout.nb_channels;
    t->codec = avcodec_get_name(st->codecpar->codec_id);
    t->language = copy_tag(st->metadata, "language");
    t->title = copy_tag(st->metadata, "title");
    if (!t->title) t->title = copy_tag(st->metadata, "handler_name");
  }
  if (index < 0) { d->error = ARD_NO_AUDIO; goto done; }
  const AVCodec* codec = avcodec_find_decoder(fmt->streams[index]->codecpar->codec_id);
  if (!codec) { d->error = ARD_DECODE; goto done; }
  ctx = avcodec_alloc_context3(codec);
  if (!ctx || avcodec_parameters_to_context(ctx, fmt->streams[index]->codecpar) < 0 || avcodec_open2(ctx, codec, NULL) < 0) { d->error = ARD_DECODE; goto done; }
  if (ctx->sample_rate < 8000) { d->rate = (uint32_t)ctx->sample_rate; goto done; }
  d->rate = (uint32_t)(ctx->sample_rate > ARD_MAX_RATE ? ARD_MAX_RATE : ctx->sample_rate);
  // A limit past what a frame count can hold (or not a number, such as Infinity) means the whole stream.
  const double wanted = max_seconds * d->rate;
  limit = wanted >= 0 && wanted < (double)UINT32_MAX ? (uint32_t)wanted : UINT32_MAX;
  // Every channel comes out as it went in (only the sample format and rate change), in the stream's own order, as
  // ffmpeg writes them to the app's WAV pipe. The pair is then taken from them.
  AVChannelLayout layout = { 0 };
  int width = ctx->ch_layout.nb_channels > 0 ? ctx->ch_layout.nb_channels : 2;
  if (ctx->ch_layout.order == AV_CHANNEL_ORDER_NATIVE || ctx->ch_layout.order == AV_CHANNEL_ORDER_CUSTOM) av_channel_layout_copy(&layout, &ctx->ch_layout);
  else av_channel_layout_default(&layout, width);
  d->channels = (uint32_t)width; // The source's own count, for the facts line and the channel picker.
  int left = pair * 2, right = left + 1 < width ? left + 1 : left;
  if (pair < 0 || left >= width) { av_channel_layout_uninit(&layout); d->error = ARD_NO_AUDIO; goto done; }
  int set = swr_alloc_set_opts2(&swr, &layout, AV_SAMPLE_FMT_S16, (int)d->rate, &layout, ctx->sample_fmt, ctx->sample_rate, 0, NULL);
  av_channel_layout_uninit(&layout);
  if (set < 0 || swr_init(swr) < 0) { d->error = ARD_DECODE; goto done; }

  while (d->frames < limit && av_read_frame(fmt, pkt) >= 0) {
    if (pkt->stream_index == index && avcodec_send_packet(ctx, pkt) >= 0) {
      while (avcodec_receive_frame(ctx, frame) >= 0) {
        int r = convert(d, &cap, swr, frame, width, left, right, limit);
        av_frame_unref(frame);
        if (r < 0) { d->error = ARD_MEMORY; goto done; }
      }
    }
    av_packet_unref(pkt);
  }
  if (d->frames < limit) { // Drain the decoder, then the resampler.
    avcodec_send_packet(ctx, NULL);
    while (avcodec_receive_frame(ctx, frame) >= 0) { convert(d, &cap, swr, frame, width, left, right, limit); av_frame_unref(frame); }
    convert(d, &cap, swr, NULL, width, left, right, limit);
  }
  if (!d->frames) d->error = ARD_DECODE;
  else find_loop(d, path, fmt, index, ctx->sample_rate, d->frames < limit);
done:
  av_frame_free(&frame); av_packet_free(&pkt);
  swr_free(&swr); avcodec_free_context(&ctx); avformat_close_input(&fmt);
  return d;
}

EMSCRIPTEN_KEEPALIVE const int16_t* ard_pcm(const Decoded* d) { return d->pcm; }
EMSCRIPTEN_KEEPALIVE uint32_t ard_frames(const Decoded* d) { return d->frames; }
EMSCRIPTEN_KEEPALIVE uint32_t ard_rate(const Decoded* d) { return d->rate; }
EMSCRIPTEN_KEEPALIVE uint32_t ard_channels(const Decoded* d) { return d->channels; }
EMSCRIPTEN_KEEPALIVE int ard_error(const Decoded* d) { return d->error; }
// The loop's frames, end exclusive; both 0 when there is none.
EMSCRIPTEN_KEEPALIVE uint32_t ard_loop_start(const Decoded* d) { return d->loop_start; }
EMSCRIPTEN_KEEPALIVE uint32_t ard_loop_end(const Decoded* d) { return d->loop_end; }
EMSCRIPTEN_KEEPALIVE uint32_t ard_track_count(const Decoded* d) { return d->track_count; }
EMSCRIPTEN_KEEPALIVE uint32_t ard_track_channels(const Decoded* d, uint32_t i) { return i < d->track_count ? d->tracks[i].channels : 0; }
EMSCRIPTEN_KEEPALIVE const char* ard_track_codec(const Decoded* d, uint32_t i) { return i < d->track_count ? d->tracks[i].codec : NULL; }
EMSCRIPTEN_KEEPALIVE const char* ard_track_language(const Decoded* d, uint32_t i) { return i < d->track_count ? d->tracks[i].language : NULL; }
EMSCRIPTEN_KEEPALIVE const char* ard_track_title(const Decoded* d, uint32_t i) { return i < d->track_count ? d->tracks[i].title : NULL; }
EMSCRIPTEN_KEEPALIVE void ard_free(Decoded* d) {
  if (!d) return;
  for (uint32_t i = 0; i < d->track_count; i++) { free(d->tracks[i].language); free(d->tracks[i].title); }
  free(d->pcm); free(d);
}
