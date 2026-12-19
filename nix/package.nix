{
  lib,
  stdenv,
  stdenvNoCC,
  bun,
  ffmpeg-headless,
  imagemagick,
  makeWrapper,
  patchelf,
}:

let
  fs = lib.fileset;
  version = (lib.importJSON ../package.json).version;

  # LiveKit's library for the other Linux, which nodeModules has too.
  otherLivekit = if stdenvNoCC.hostPlatform.isAarch64 then "linux-x64-gnu" else "linux-arm64-gnu";

  # Production dependencies from bun.lock. Update `outputHash` whenever the
  # lockfile changes: set it to lib.fakeHash, build, and copy the hash from the error.
  nodeModules = stdenvNoCC.mkDerivation {
    pname = "orianna-node-modules";
    inherit version;

    src = fs.toSource {
      root = ../.;
      fileset = fs.unions [
        ../package.json
        ../bun.lock
        # Fixes to dependencies, which `bun install` applies.
        ../patches
        # Keeps bun-plugin-tailwind's `bun` peer, every platform's Bun, out.
        ../bunfig.toml
      ];
    };

    nativeBuildInputs = [ bun ];

    dontConfigure = true;
    buildPhase = ''
      runHook preBuild
      export HOME=$TMPDIR BUN_INSTALL_CACHE_DIR=$TMPDIR/bun-cache
      # Every Linux's optional packages, like LiveKit's library, so the hash
      # is the same on each system.
      bun install --frozen-lockfile --production --ignore-scripts --no-progress --os=linux --cpu='*'
      runHook postBuild
    '';
    # Bun resolves a package's imports from its real path, past the symlink
    # into the package. The output has to end in node_modules, or packages
    # can't find each other and Bun tries to install them at runtime.
    installPhase = ''
      runHook preInstall
      mkdir $out
      cp -r node_modules $out/node_modules
      runHook postInstall
    '';
    dontFixup = true;

    impureEnvVars = lib.fetchers.proxyImpureEnvVars;
    outputHashMode = "recursive";
    outputHashAlgo = "sha256";
    outputHash = "sha256-vbDLscxMdZJzYTh+Hq5X/tW9SQHUNax9y+BNNn+Z4Xg=";
  };
in
stdenvNoCC.mkDerivation {
  pname = "orianna";
  inherit version;

  src = fs.toSource {
    root = ../.;
    fileset = fs.unions [
      ../package.json
      ../bunfig.toml
      ../tsconfig.json
      ../scripts
      ../src
      ../drizzle
    ];
  };

  nativeBuildInputs = [
    bun
    makeWrapper
    patchelf
  ];

  # `bun run build` compiles the bot, the web interface and the migrations into
  # one executable, with the Bun runtime inside. scripts/build.ts runs Tailwind
  # over the web interface's styles on the way.
  dontConfigure = true;
  buildPhase = ''
    runHook preBuild
    # A copy, not a symlink: the sourcemap in the executable names each package
    # by where Bun found it, and a store path there would keep node_modules
    # in the closure.
    cp -r ${nodeModules}/node_modules node_modules
    chmod -R u+w node_modules
    # The executable carries LiveKit's library for this machine only, and
    # the library finds libstdc++ in the store, where NixOS keeps it.
    rm -rf node_modules/@livekit/rtc-ffi-bindings-${otherLivekit}
    patchelf --add-rpath ${lib.getLib stdenv.cc.cc}/lib node_modules/@livekit/rtc-ffi-bindings-*/*.node
    export HOME=$TMPDIR
    bun run build
    runHook postBuild
  '';
  installPhase = ''
    runHook preInstall
    # Emoji and sticker images are processed with ImageMagick's `magick`,
    # and sounds with ffmpeg. A smaller heap growth factor makes JSC collect
    # before the heap balloons under load, which costs a little throughput;
    # set BUN_JSC_smallHeapGrowthFactor in the environment to change it.
    install -Dm755 dist/orianna $out/bin/orianna
    wrapProgram $out/bin/orianna \
      --prefix PATH : ${
        lib.makeBinPath [
          imagemagick
          ffmpeg-headless
        ]
      } \
      --set-default BUN_JSC_smallHeapGrowthFactor 1.35
    runHook postInstall
  '';
  # Bun keeps the program in the executable's `.bun` section. Stripping drops
  # it, and what's left is the plain Bun CLI.
  dontStrip = true;

  passthru = { inherit nodeModules; };

  meta = {
    description = "A bot for a self-hosted Fluxer instance";
    mainProgram = "orianna";
    platforms = lib.platforms.linux;
  };
}
