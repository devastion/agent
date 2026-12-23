# Evaluates the Home Manager module with stub options and a stub package, so
# the check needs no Home Manager input and does not rebuild the CLI.
{ module, pkgs }:
let
  lib = pkgs.lib.extend (_: _: { hm.strings.isPathLike = builtins.isPath; });
  inherit (lib) mkOption types;

  stubOptions.options = {
    assertions = mkOption { type = types.listOf types.attrs; };
    home = {
      homeDirectory = mkOption {
        type = types.str;
        default = "/home/test";
      };
      packages = mkOption { type = types.listOf types.package; };
      sessionVariables = mkOption { type = types.attrsOf types.str; };
      file = mkOption { type = types.attrsOf types.attrs; };
      activation = mkOption { type = types.attrsOf types.raw; };
    };
  };
  package = lib.makeOverridable (
    {
      extensions ? null,
    }:
    pkgs.writeShellScriptBin "agent" ''
      echo ${lib.escapeShellArg (builtins.toJSON extensions)}
      cat "''${AGENT_SANDBOX_POLICY:-/dev/null}"
    ''
  ) { };
  evaluate =
    settings:
    (lib.evalModules {
      specialArgs = {
        inherit pkgs;
        modulesPath = "";
      };
      modules = [
        module
        stubOptions
        { programs.agent = lib.recursiveUpdate { inherit package; } (settings // { enable = true; }); }
      ];
    }).config;

  default = evaluate { };
  switchable = evaluate {
    sandbox.allowModeSwitch = true;
  };
  custom = evaluate {
    configDir = "/home/test/profile";
    settings.theme = "dark";
    context = "Test instructions";
    extensions.memory.autoRecall = false;
    sandbox = {
      enable = true;
      allowModeSwitch = true;
      network = "deny";
    };
  };
in
assert default.home.packages == [ package ];
assert default.home.file == { };
assert builtins.head switchable.home.packages != package;
assert custom.home.sessionVariables.AGENT_CODING_AGENT_DIR == "/home/test/profile";
assert custom.home.file."/home/test/profile/AGENTS.md".text == "Test instructions";
pkgs.runCommand "agent-module-check" { nativeBuildInputs = [ pkgs.jq ]; } ''
  ${lib.getExe' (builtins.head custom.home.packages) "agent"} > output
  jq -es '.[0].memory.autoRecall == false and .[1].network == "deny" and .[1].switchableDefault == "on"' output
  jq -e '.theme == "dark"' ${custom.home.file."/home/test/profile/settings.json".source}
  # The CLI must know every policy field that the module writes.
  for field in $(jq -rs '.[1] | keys[]' output); do
    grep -q "'$field'" ${../extensions/sandbox/policy.ts} || {
      echo "The sandbox policy field $field is unknown to policy.ts" >&2
      exit 1
    }
  done
  ${lib.getExe' (builtins.head switchable.home.packages) "agent"} > switchable
  jq -es '.[1].switchableDefault == "off"' switchable
  touch $out
''
