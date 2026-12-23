{
  lib,
  stdenv,
  fetchurl,
  autoPatchelfHook,
  makeWrapper,
  nodejs-slim_26,
}:
let
  version = (lib.importJSON ../package.json).devEngines.packageManager.version;
  targets = {
    aarch64-darwin = {
      name = "darwin-arm64";
      hash = "sha256-7Q1e84gyK2qYWonKSR4l4hWUL9wsMToA9fjeFWgPgnQ=";
    };
    aarch64-linux = {
      name = "linux-arm64";
      hash = "sha256-l3eOtzfHQl7ko2N9noOrmxYxz9Rx79aN69P+9ob6wgA=";
    };
    x86_64-linux = {
      name = "linux-x64";
      hash = "sha256-o4DBLLcND0Cx5jLKHRnZwb5rlb+ohd8oThGz4Eye7u8=";
    };
  };
  target = targets.${stdenv.hostPlatform.system};
in
stdenv.mkDerivation {
  pname = "pnpm";
  inherit version;

  src = fetchurl {
    url = "https://registry.npmjs.org/@pnpm/exe.${target.name}/-/exe.${target.name}-${version}.tgz";
    inherit (target) hash;
  };

  sourceRoot = "package";
  nativeBuildInputs = [ makeWrapper ] ++ lib.optionals stdenv.hostPlatform.isLinux [ autoPatchelfHook ];
  dontBuild = true;
  dontStrip = true;

  installPhase = ''
    runHook preInstall
    install -Dm755 pnpm "$out/bin/pnpm"
    makeWrapper "$out/bin/pnpm" "$out/bin/pnpx" --add-flag dlx
    ln -s pnpm "$out/bin/pn"
    ln -s pnpx "$out/bin/pnx"
    runHook postInstall
  '';

  passthru.nodejs-slim = nodejs-slim_26;

  meta = {
    description = "Fast, disk space efficient package manager";
    homepage = "https://pnpm.io";
    license = lib.licenses.mit;
    mainProgram = "pnpm";
    platforms = lib.attrNames targets;
  };
}
