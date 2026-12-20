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
}:
let
  pkg = lib.importJSON ../package.json;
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
    HOME=$(mktemp -d) pnpm exec vp test run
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
      }

    runHook postInstall
  '';

  meta = {
    inherit (pkg) description;
    mainProgram = "agent";
    license = lib.licenses.mit;
    platforms = lib.platforms.unix;
  };
})
