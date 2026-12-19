// Minimal audio decoder on libavformat/libavcodec/libswresample. Reads a file path (WORKERFS or MEMFS), returns
// interleaved stereo s16 at the file's own sample rate (as the app does), at most max_seconds long.
#include <libavcodec/avcodec.h>
#include <libavformat/avformat.h>
#include <libavutil/channel_layout.h>
#include <libavutil/log.h>
#include <libavutil/mem.h>
#include <libavutil/opt.h>
#include <libswresample/swresample.h>
#include <emscripten.h>
#include <stdint.h>
#include <stdlib.h>

// Anything above this is resampled down: the analysis cost grows with the rate and nothing above 24 kHz matters to it.
#define ARD_MAX_RATE 48000

typedef struct { int16_t* pcm; uint32_t frames; uint32_t rate; uint32_t channels; int error; } Decoded;
enum { ARD_OK = 0, ARD_OPEN = 1, ARD_NO_AUDIO = 2, ARD_DECODE = 3, ARD_MEMORY = 4 };

static int append(Decoded* d, size_t* cap, const int16_t* src, int frames, uint32_t limit) {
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
  for (int i = 0; i < frames * 2; i++) d->pcm[(size_t)d->frames * 2 + i] = src[i];
  d->frames += (uint32_t)frames;
  return frames;
}

static int convert(Decoded* d, size_t* cap, SwrContext* swr, const AVFrame* in, uint32_t limit) {
  int out_n = swr_get_out_samples(swr, in ? in->nb_samples : 0) + 32;
  int16_t* tmp = av_malloc((size_t)out_n * 4);
  if (!tmp) return -1;
  uint8_t* out[1] = { (uint8_t*)tmp };
  int got = swr_convert(swr, out, out_n, in ? (const uint8_t**)in->extended_data : NULL, in ? in->nb_samples : 0);
  int r = got > 0 ? append(d, cap, tmp, got, limit) : 0;
  av_free(tmp);
  return r;
}

EMSCRIPTEN_KEEPALIVE Decoded* ard_decode(const char* path, double max_seconds) {
  av_log_set_level(AV_LOG_QUIET); // Timestamp nags on mp3 padding are not errors.
  Decoded* d = calloc(1, sizeof *d);
  AVFormatContext* fmt = NULL; AVCodecContext* ctx = NULL; SwrContext* swr = NULL;
  AVPacket* pkt = av_packet_alloc(); AVFrame* frame = av_frame_alloc();
  size_t cap = 0; uint32_t limit = 0;
  if (!d || !pkt || !frame) { if (d) d->error = ARD_MEMORY; goto done; }
  if (avformat_open_input(&fmt, path, NULL, NULL) < 0 || avformat_find_stream_info(fmt, NULL) < 0) { d->error = ARD_OPEN; goto done; }
  const AVCodec* codec = NULL;
  int index = av_find_best_stream(fmt, AVMEDIA_TYPE_AUDIO, -1, -1, &codec, 0);
  if (index < 0 || !codec) { d->error = ARD_NO_AUDIO; goto done; }
  ctx = avcodec_alloc_context3(codec);
  if (!ctx || avcodec_parameters_to_context(ctx, fmt->streams[index]->codecpar) < 0 || avcodec_open2(ctx, codec, NULL) < 0) { d->error = ARD_DECODE; goto done; }
  if (ctx->sample_rate < 8000) { d->rate = (uint32_t)ctx->sample_rate; goto done; }
  d->rate = (uint32_t)(ctx->sample_rate > ARD_MAX_RATE ? ARD_MAX_RATE : ctx->sample_rate);
  limit = (uint32_t)(max_seconds * d->rate);
  AVChannelLayout stereo = AV_CHANNEL_LAYOUT_STEREO;
  AVChannelLayout in_layout = ctx->ch_layout;
  d->channels = (uint32_t)in_layout.nb_channels; // The source's own count, for the facts line; output is always stereo.
  if (in_layout.nb_channels == 0) av_channel_layout_default(&in_layout, 2);
  if (swr_alloc_set_opts2(&swr, &stereo, AV_SAMPLE_FMT_S16, (int)d->rate, &in_layout, ctx->sample_fmt, ctx->sample_rate, 0, NULL) < 0 || swr_init(swr) < 0) { d->error = ARD_DECODE; goto done; }

  while (d->frames < limit && av_read_frame(fmt, pkt) >= 0) {
    if (pkt->stream_index == index && avcodec_send_packet(ctx, pkt) >= 0) {
      while (avcodec_receive_frame(ctx, frame) >= 0) {
        int r = convert(d, &cap, swr, frame, limit);
        av_frame_unref(frame);
        if (r < 0) { d->error = ARD_MEMORY; goto done; }
      }
    }
    av_packet_unref(pkt);
  }
  if (d->frames < limit) { // Drain the decoder, then the resampler.
    avcodec_send_packet(ctx, NULL);
    while (avcodec_receive_frame(ctx, frame) >= 0) { convert(d, &cap, swr, frame, limit); av_frame_unref(frame); }
    convert(d, &cap, swr, NULL, limit);
  }
  if (!d->frames) d->error = ARD_DECODE;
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
EMSCRIPTEN_KEEPALIVE void ard_free(Decoded* d) { if (d) { free(d->pcm); free(d); } }
