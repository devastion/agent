{
  lib,
  stdenv,
  nodejs_26,
  pnpm,
  pnpmConfigHook,
  fetchPnpmDeps,
  makeWrapper,
  ripgrep,
  fd,
  extensions ? { },
}:
let
  pkg = lib.importJSON ../package.json;
  cfg =
    (lib.evalModules {
      modules = [
        { options = import ./extension-options.nix { inherit lib; }; }
        { config = extensions; }
      ];
    }).config;

  extensionConfig = builtins.toJSON {
    editor = {
      inherit (cfg.editor) enable;
      neovimExecutable =
        if cfg.editor.neovimPackage == null then null else lib.getExe' cfg.editor.neovimPackage "nvim";
    };
    header.enable = cfg.header.enable;
    statusline.enable = cfg.statusline.enable;
    subagents = {
      inherit (cfg.subagents) enable taskLimit parallelLimit;
      rolesDir = if cfg.subagents.rolesDir == null then null else "${cfg.subagents.rolesDir}";
    };
    telemetry.enable = cfg.telemetry.enable;
  };

  envDefault =
    name: value:
    lib.optionals (value != null) [
      "--set-default"
      name
      (toString value)
    ];
  otlpDefaults =
    prefix: otlp:
    envDefault "${prefix}_ENDPOINT" otlp.endpoint
    ++ envDefault "${prefix}_PROTOCOL" otlp.protocol
    ++ envDefault "${prefix}_TIMEOUT" otlp.timeoutMs;
  telemetryDefaults =
    envDefault "OTEL_SERVICE_NAME" cfg.telemetry.serviceName
    ++ otlpDefaults "OTEL_EXPORTER_OTLP" cfg.telemetry.otlp
    ++ otlpDefaults "OTEL_EXPORTER_OTLP_TRACES" cfg.telemetry.otlp.traces
    ++ otlpDefaults "OTEL_EXPORTER_OTLP_METRICS" cfg.telemetry.otlp.metrics;
in
stdenv.mkDerivation (finalAttrs: {
  pname = "agent";
  inherit (pkg) version;

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      (lib.fileset.maybeMissing ../.pi)
      ../cli.ts
      ../extensions
      ../lib
      ../telemetry
      ../tests
      ../package.json
      ../pnpm-lock.yaml
      ../pnpm-workspace.yaml
      ../tsconfig.json
      ../vite.config.ts
    ];
  };

  pnpmDeps = fetchPnpmDeps {
    inherit (finalAttrs) pname version src;
    inherit pnpm;
    fetcherVersion = 5;
    hash = "sha256-eMeCTG4Sc3mTOxfTj1LKablMHnf1FcTy+vQ2RipwNXE=";
  };

  env.pnpm_config_node_linker = "hoisted";

  nativeBuildInputs = [
    nodejs_26
    pnpm
    pnpmConfigHook
    makeWrapper
  ];

  buildPhase = ''
    runHook preBuild
    pnpm exec vp pack
    runHook postBuild
  '';

  doCheck = true;
  checkPhase = ''
    runHook preCheck
    HOME=$(mktemp -d) pnpm exec vp test run --maxWorkers=2 --exclude tests/sandbox/macos.test.ts
    runHook postCheck
  '';

  installPhase = ''
    runHook preInstall

    pnpm prune --prod --ignore-scripts
    rm -f node_modules/@devastion/lib node_modules/@devastion/telemetry
    mkdir -p $out/lib/agent
    cp -a dist node_modules package.json $out/lib/agent/
    makeWrapper ${lib.getExe nodejs_26} $out/bin/agent \
      --add-flags $out/lib/agent/dist/cli.mjs \
      --prefix PATH : ${
        lib.makeBinPath [
          ripgrep
          fd
        ]
      } \
      ${lib.escapeShellArgs (
        [
          "--set"
          "AGENT_BUNDLED_EXTENSIONS"
          extensionConfig
        ]
        ++ telemetryDefaults
      )}

    runHook postInstall
  '';

  meta = {
    inherit (pkg) description;
    mainProgram = "agent";
    license = lib.licenses.mit;
    platforms = lib.platforms.unix;
  };
})
