{
  description = "devastion agent: personal coding agent CLI built on pi";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "aarch64-darwin"
        "aarch64-linux"
        "x86_64-linux"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (pkgs: rec {
        agent = pkgs.callPackage ./nix/package.nix { pnpm = pkgs.callPackage ./nix/pnpm-13.nix { }; };
        default = agent;
      });

      overlays.default = final: _prev: {
        agent = final.callPackage ./nix/package.nix { pnpm = final.callPackage ./nix/pnpm-13.nix { }; };
      };

      homeManagerModules.default = import ./nix/hm-module.nix self;

      checks = forAllSystems (pkgs: {
        package = self.packages.${pkgs.stdenv.hostPlatform.system}.agent;

        tests = self.packages.${pkgs.stdenv.hostPlatform.system}.agent.overrideAttrs {
          doCheck = true;
        };

        module = import ./nix/module-check.nix {
          inherit pkgs;
          module = self.homeManagerModules.default;
        };
      });

      devShells = forAllSystems (pkgs: {
        default = pkgs.mkShell {
          packages = with pkgs; [
            nodejs_26
            (pkgs.callPackage ./nix/pnpm-13.nix { })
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
