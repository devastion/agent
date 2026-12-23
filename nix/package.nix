{
  lib,
  stdenv,
  nodejs_26,
  pnpm,
  callPackage,
  makeWrapper,
  ripgrep,
  gitMinimal,
  fd,
  extensions ? { },
}:
let
  pkg = lib.importJSON ../package.json;
  command = lib.head (lib.attrNames pkg.bin);
  entry = lib.removePrefix "./" pkg.bin.${command};
  unwrapped = callPackage ./unwrapped.nix {
    inherit
      pnpm
      nodejs_26
      gitMinimal
      command
      ;
  };
  cfg =
    (lib.evalModules {
      modules = [
        { options = import ./extension-options.nix { inherit lib; }; }
        { config = extensions; }
      ];
    }).config;

  # Options reach the CLI unchanged, except where Nix names or types them differently.
  extensionConfig = builtins.toJSON (
    cfg
    // {
      editor = removeAttrs cfg.editor [ "neovimPackage" ] // {
        neovimExecutable =
          if cfg.editor.neovimPackage == null then null else lib.getExe' cfg.editor.neovimPackage "nvim";
      };
      subagents = cfg.subagents // {
        rolesDir = if cfg.subagents.rolesDir == null then null else "${cfg.subagents.rolesDir}";
      };
      telemetry = { inherit (cfg.telemetry) enable; };
    }
  );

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
stdenv.mkDerivation {
  pname = command;
  inherit (pkg) version;
  dontUnpack = true;
  dontBuild = true;
  dontStrip = true;
  nativeBuildInputs = [ makeWrapper ];

  installPhase = ''
    runHook preInstall
    mkdir -p "$out"
    ln -s ${unwrapped}/lib "$out/lib"
    makeWrapper ${lib.getExe nodejs_26} $out/bin/${command} \
      --add-flags ${unwrapped}/lib/${command}/${entry} \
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
    HOME=$(mktemp -d) PI_OFFLINE=1 "$out/bin/${command}" --help > help.txt
    grep -F '${command} [options]' help.txt
    runHook postInstallCheck
  '';

  passthru = {
    inherit unwrapped;
    inherit (unwrapped) pnpmDeps;
  };

  meta = {
    inherit (pkg) description;
    mainProgram = command;
    license = lib.licenses.mit;
    platforms = pnpm.meta.platforms;
  };
}
