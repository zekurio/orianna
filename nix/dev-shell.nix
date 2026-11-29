{
  lib,
  mkShell,
  stdenv,
  bun,
  sqlite,
  imagemagick,
  ffmpeg-headless,
}:

mkShell {
  # The bot processes emoji and sticker images with ImageMagick's `magick`,
  # and makes sounds with ffmpeg.
  packages = [
    bun
    sqlite
    imagemagick
    ffmpeg-headless
  ];

  ORIANNA_CONFIG = "./config.json";
  # Bun reads the bot token and client secret from .env, not the shell.

  # LiveKit's library, which the soundboard plays through, links libstdc++,
  # and NixOS has none where the library looks for it.
  LD_LIBRARY_PATH = lib.makeLibraryPath [ stdenv.cc.cc.lib ];
}
