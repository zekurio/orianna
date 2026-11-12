{
  mkShell,
  bun,
  sqlite,
  imagemagick,
}:

mkShell {
  packages = [
    bun
    sqlite
    imagemagick
  ];

  ORIANNA_CONFIG = "./config.json";
  # Bun reads the bot token and client secret from .env, not the shell.
}
