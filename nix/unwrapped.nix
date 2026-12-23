{
  command,
  lib,
  stdenv,
  nodejs_26,
  pnpm,
  pnpmConfigHook,
  fetchPnpmDeps,
  gitMinimal,
  libxcb,
  patchelf,
}:
let
  pkg = lib.importJSON ../package.json;
  inherit (stdenv.hostPlatform) node;
  clipboard = "node_modules/@earendil-works/pi-tui/native/linux/prebuilds/linux-${node.arch}/linux-platform-x11.node";
in
stdenv.mkDerivation (finalAttrs: {
  pname = "${command}-unwrapped";
  inherit (pkg) version;

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../LICENSE
      ../agents
      ../prompts
      ../skills
      ../cli.ts
      ../extensions
      ../nix/extension-options.json
      ../scripts/update-options.ts
      (lib.fileset.difference ../lib (lib.fileset.maybeMissing ../lib/node_modules))
      ../telemetry/package.json
      ../telemetry/src
      ../package.json
      ../pnpm-lock.yaml
      ../pnpm-workspace.yaml
      ../tsconfig.json
      ../vite.config.ts
    ];
  };

  pnpmDeps = fetchPnpmDeps {
    pname = command;
    inherit (finalAttrs) version src;
    inherit pnpm;
    fetcherVersion = 5;
    hash = "sha256-ppSIjPKRrZRW4DTd4FKDp0sH5mIUBqtzPLDo23jTAzE=";
  };

  env.pnpm_config_node_linker = "hoisted";
  # Avoid running strip on every file in node_modules. Native helpers are prebuilt.
  dontStrip = true;

  nativeBuildInputs = [
    gitMinimal
    nodejs_26
    pnpm
    pnpmConfigHook
  ]
  ++ lib.optionals stdenv.hostPlatform.isLinux [ patchelf ];

  buildPhase = ''
    runHook preBuild
    node scripts/update-options.ts --check
    pnpm exec vp pack
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall

    pnpm prune --prod --ignore-scripts
    rm -f node_modules/@devastion/lib node_modules/@devastion/telemetry
    find node_modules/@earendil-works/pi-tui/native -type f -name '*.node' \
      ! -path '*/prebuilds/${node.platform}-${node.arch}/*' -delete
    ${lib.optionalString stdenv.hostPlatform.isLinux ''
      patchelf --add-rpath "${lib.getLib libxcb}/lib" "${clipboard}"
    ''}

    # Keep Pi's asset layout and the worker's adjacent WASM, sharing identical files.
    # dist/pi/package.json belongs to agent and supplies Pi's runtime configuration.
    shareAsset() {
      cmp "$1" "$2"
      ln -srf "$1" "$2"
    }
    while IFS= read -r -d "" asset; do
      shareAsset "node_modules/@earendil-works/pi-coding-agent/''${asset#dist/pi/}" "$asset"
    done < <(find dist/pi -type f ! -path dist/pi/package.json -print0)
    shareAsset node_modules/@silvia-odwyer/photon-node/photon_rs_bg.wasm dist/photon_rs_bg.wasm

    mkdir -p "$out/lib/${command}"
    cp -a dist node_modules package.json LICENSE "$out/lib/${command}/"
    runHook postInstall
  '';

  doInstallCheck = true;
  installCheckPhase = ''
    runHook preInstallCheck
    root="$out/lib/${command}"
    ${lib.optionalString stdenv.hostPlatform.isLinux ''
      node -e 'require(process.argv[1])' "$root/${clipboard}"
    ''}
    ${lib.getExe nodejs_26} "$root/dist/sandbox-worker.mjs" --probe
    test -s "$root/dist/photon_rs_bg.wasm"
    test -s "$root/dist/prompts/plan.md"
    test -s "$root/dist/prompts/audit.md"
    test -s "$root/dist/prompts/explore.md"
    test -s "$root/dist/roles/planner.md"
    test -s "$root/dist/roles/verifier.md"
    test -s "$root/dist/skills/technical-writing/assets/decision.md"
    test -s "$root/dist/skills/agent-evaluation/scripts/compare.mjs"
    test -s "$root/dist/skills/testing/references/test-doubles.md"
    for doc in providers models extensions; do
      test -s "$root/dist/pi/docs/$doc.md"
    done
    runHook postInstallCheck
  '';
})
