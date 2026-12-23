# Exercise the module's package selection without adding Home Manager as a flake input.
{ self, pkgs }:
let
  inherit (pkgs) lib;
  package = self.packages.${pkgs.stdenv.hostPlatform.system}.agent;
  installed =
    extensions:
    let
      evaluated = lib.evalModules {
        specialArgs = {
          inherit pkgs;
          modulesPath = "";
        };
        modules = [
          self.homeManagerModules.default
          {
            options.assertions = lib.mkOption { type = lib.types.listOf lib.types.anything; };
            options.home = lib.mkOption { type = lib.types.lazyAttrsOf lib.types.raw; };
            config.home.homeDirectory = "/home/example";
            config.programs.agent = {
              enable = true;
              inherit extensions;
            };
          }
        ];
      };
    in
    lib.head evaluated.config.home.packages;

  extensions.checkpoints.enable = false;
  changed = installed extensions;
in
assert (installed { }).drvPath == package.drvPath;
assert changed.drvPath == (package.override { inherit extensions; }).drvPath;
assert changed.drvPath != package.drvPath;
assert changed.unwrapped.drvPath == package.unwrapped.drvPath;
changed
