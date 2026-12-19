{
  lib,
  stdenv,
  fetchurl,
  nodejs-slim_26,
}:
let
  version = "13.0.0-alpha.0";

  targets = {
    aarch64-darwin = {
      name = "darwin-arm64";
      hash = "sha256-ft1ALoGRSPH1ievYwB4FGvJdYdIH0aejgBhzZhuBOnw=";
    };
    aarch64-linux = {
      name = "linux-arm64";
      hash = "sha256-iXK8V3oO9QvftoHSovYoAr3QvHUfA4Slpqm+e7KqlaM=";
    };
    x86_64-linux = {
      name = "linux-x64";
      hash = "sha256-4I0GmkSItqt/LNAD9t3GRuKIBMcBpca1eFdPbuFZzBg=";
    };
  };
  target =
    targets.${stdenv.hostPlatform.system}
      or (throw "pnpm ${version} has no native binary for ${stdenv.hostPlatform.system}");
in
stdenv.mkDerivation {
  pname = "pnpm";
  inherit version;

  src = fetchurl {
    url = "https://registry.npmjs.org/@pnpm/exe.${target.name}/-/exe.${target.name}-${version}.tgz";
    inherit (target) hash;
  };

  sourceRoot = "package";

  dontBuild = true;

  installPhase = ''
    runHook preInstall
    install -Dm755 pnpm $out/bin/pnpm
    for bin in pn pnpx pnx; do
      ln -s pnpm $out/bin/$bin
    done
    runHook postInstall
  '';

  passthru.nodejs-slim = nodejs-slim_26;

  meta = {
    description = "Fast, disk space efficient package manager (native build of pnpm 13 alpha)";
    homepage = "https://pnpm.io";
    license = lib.licenses.mit;
    mainProgram = "pnpm";
    platforms = lib.attrNames targets;
  };
}
