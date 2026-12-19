# Decode-only, audio-only FFmpeg: no external libraries, no threads, LGPL. Sourced by build-ffmpeg.sh.
# Everything the demo accepts is decoded by FFmpeg's own decoders (mp3, aac, alac, flac, vorbis, opus, pcm, wma, ac3).
FFMPEG_TAG=n9.1
FLAGS=(
  --disable-gpl --disable-nonfree --disable-everything --disable-autodetect
  --disable-doc --disable-network --disable-programs --disable-debug
  --disable-avdevice --disable-avfilter --disable-swscale
  --disable-pthreads --disable-runtime-cpudetect
  --enable-avutil --enable-avcodec --enable-avformat --enable-swresample
  --enable-protocol=file
  --enable-demuxer=wav,aiff,flac,mp3,ogg,matroska,mov,aac,ac3,asf,caf,w64
  --enable-parser=aac,ac3,flac,mpegaudio,opus,vorbis
  --enable-decoder=pcm_s8,pcm_u8,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f32be,pcm_f64le,pcm_f64be
  --enable-decoder=adpcm_ima_wav,adpcm_ms,adpcm_yamaha
  --enable-decoder=flac,mp3,mp3float,vorbis,opus,aac,alac,ac3,wmav1,wmav2
)
