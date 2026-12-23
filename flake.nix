{
  description = "devastion agent: personal coding agent CLI built on pi";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = builtins.attrNames (import ./nix/pnpm-targets.nix);
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      pnpmFor = pkgs: pkgs.callPackage ./nix/pnpm.nix { };
    in
    {
      packages = forAllSystems (pkgs: rec {
        agent = pkgs.callPackage ./nix/package.nix { pnpm = pnpmFor pkgs; };
        default = agent;
      });

      overlays.default = final: _prev: {
        agent = final.callPackage ./nix/package.nix { pnpm = pnpmFor final; };
      };

      homeManagerModules.default = import ./nix/hm-module.nix self;

      checks = forAllSystems (pkgs: {
        package = self.packages.${pkgs.stdenv.hostPlatform.system}.agent;
        home-manager = import ./nix/check-module.nix { inherit self pkgs; };
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = with pkgs; [
            nodejs_26
            (pnpmFor pkgs)
            ripgrep
            fd
            nixfmt
            (python3.withPackages (ps: [ ps.pyyaml ]))
          ];
          shellHook = ''
            root=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
            export PATH="$root/node_modules/.bin:$PATH"
            if [ ! -x "$root/node_modules/.bin/vp" ]; then
              echo "hint: node_modules is missing; run 'pnpm install' in $root" >&2
            fi
          '';
        };
      });

      formatter = forAllSystems (pkgs: pkgs.nixfmt);
    };
}
