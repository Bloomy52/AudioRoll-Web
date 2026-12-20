# Decode-only, audio-only FFmpeg: no external libraries, no threads, LGPL. Sourced by build-ffmpeg.sh.
# Everything the demo accepts is decoded by FFmpeg's own decoders (mp3, mp2, aac, alac, flac, vorbis, opus, pcm, wma,
# ac3, eac3, dts). Video files are opened by their container's demuxer and only their audio stream is decoded, as in the app.
FFMPEG_TAG=n9.1
FLAGS=(
  --disable-gpl --disable-nonfree --disable-everything --disable-autodetect
  --disable-doc --disable-network --disable-programs --disable-debug
  --disable-avdevice --disable-avfilter --disable-swscale
  --disable-pthreads --disable-runtime-cpudetect
  --enable-avutil --enable-avcodec --enable-avformat --enable-swresample
  --enable-protocol=file
  --enable-demuxer=wav,aiff,flac,mp3,ogg,matroska,mov,aac,ac3,asf,caf,w64,dts,avi,mpegts,mpegps,flv
  # Never opened as files: MPEG-PS probes its unlabelled video streams against the enabled demuxers, and without these
  # the mp3 probe claims MPEG video as a phantom audio track, ahead of the real one in the app's track order.
  --enable-demuxer=mpegvideo,h264,hevc
  --enable-parser=aac,ac3,dca,flac,mpegaudio,opus,vorbis
  --enable-decoder=pcm_s8,pcm_u8,pcm_s16le,pcm_s16be,pcm_s24le,pcm_s24be,pcm_s32le,pcm_s32be,pcm_f32le,pcm_f32be,pcm_f64le,pcm_f64be
  --enable-decoder=adpcm_ima_wav,adpcm_ms,adpcm_yamaha
  --enable-decoder=flac,mp3,mp3float,mp2,mp2float,vorbis,opus,aac,alac,ac3,eac3,dca,wmav1,wmav2
)
