{
  lib,
  stdenv,
  nodejs_26,
  pnpm,
  pnpmConfigHook,
  fetchPnpmDeps,
  makeWrapper,
  ripgrep,
  gitMinimal,
  fd,
  extensions ? { },
}:
let
  pkg = lib.importJSON ../package.json;
  inherit (stdenv.hostPlatform) node;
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
    followup.enable = cfg.followup.enable;
    guard.enable = cfg.guard.enable;
    header.enable = cfg.header.enable;
    interviewer.enable = cfg.interviewer.enable;
    inherit (cfg)
      memory
      tasks
      verify
      usage
      checkpoints
      doctor
      prompts
      skills
      ;
    statusline.enable = cfg.statusline.enable;
    subagents = {
      inherit (cfg.subagents)
        enable
        taskLimit
        parallelLimit
        routing
        ;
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
    fileset = lib.fileset.unions (
      [
        ../LICENSE
        ../agents
        ../prompts
        ../skills
        ../cli.ts
        ../extensions
        ../lib/package.json
        ../lib/src
        ../telemetry/package.json
        ../telemetry/src
        ../package.json
        ../pnpm-lock.yaml
        ../pnpm-workspace.yaml
        ../tsconfig.json
        ../vite.config.ts
      ]
      ++ lib.optionals finalAttrs.doCheck [
        ../tests
        ../lib/tests
        ../telemetry/tests
      ]
    );
  };

  pnpmDeps = fetchPnpmDeps {
    inherit (finalAttrs) pname version src;
    inherit pnpm;
    fetcherVersion = 5;
    hash = "sha256-08mvxMsdRWBMmnIgw9/2W3ZTxvAHjBGwfoGMzQVZKZ0=";
  };

  env.pnpm_config_node_linker = "hoisted";

  nativeBuildInputs = [
    gitMinimal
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

  # The distribution contains scripts and prebuilt dependencies.
  dontStrip = true;

  # The full test suite runs through the flake's tests check.
  doCheck = false;
  checkPhase = ''
    runHook preCheck
    HOME=$(mktemp -d) pnpm exec vp test run --maxWorkers=2 --exclude 'tests/sandbox/macos-*.test.ts'
    runHook postCheck
  '';

  installPhase = ''
    runHook preInstall

    pnpm prune --prod --ignore-scripts
    rm -f node_modules/@devastion/lib node_modules/@devastion/telemetry
    # Pi includes native helpers for all platforms. Keep only the host build.
    find node_modules/@earendil-works/pi-tui/native -type f -name '*.node' \
      ! -path '*/prebuilds/${node.platform}-${node.arch}/*' -delete
    mkdir -p $out/lib/agent
    for cache in node_modules/.vitest-cache node_modules/.vite node_modules/.vite-temp; do
      if [ -d "$cache" ]; then
        rm -r -- "$cache"
      fi
    done
    cp -a dist node_modules package.json LICENSE $out/lib/agent/
    makeWrapper ${lib.getExe nodejs_26} $out/bin/agent \
      --add-flags $out/lib/agent/dist/cli.mjs \
      --prefix PATH : ${
        lib.makeBinPath [
          ripgrep
          fd
        ]
      } \
      --suffix PATH : ${lib.makeBinPath [ gitMinimal ]} \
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

  doInstallCheck = true;
  installCheckPhase = ''
    runHook preInstallCheck
    HOME=$(mktemp -d) PI_OFFLINE=1 "$out/bin/agent" --help > help.txt
    grep -F 'agent [options]' help.txt
    ${lib.getExe nodejs_26} "$out/lib/agent/dist/sandbox-worker.mjs" --probe
    test -s "$out/lib/agent/dist/photon_rs_bg.wasm"
    test -s "$out/lib/agent/dist/prompts/plan.md"
    test -s "$out/lib/agent/dist/prompts/audit.md"
    test -s "$out/lib/agent/dist/prompts/explore.md"
    test -s "$out/lib/agent/dist/roles/planner.md"
    test -s "$out/lib/agent/dist/roles/verifier.md"
    test -s "$out/lib/agent/dist/skills/technical-writing/assets/decision.md"
    test -s "$out/lib/agent/dist/skills/agent-evaluation/scripts/compare.mjs"
    test -s "$out/lib/agent/dist/skills/testing/references/test-doubles.md"
    for doc in providers models extensions; do
      test -s "$out/lib/agent/dist/pi/docs/$doc.md"
    done
    runHook postInstallCheck
  '';

  meta = {
    inherit (pkg) description;
    mainProgram = "agent";
    license = lib.licenses.mit;
    platforms = lib.platforms.unix;
  };
})
