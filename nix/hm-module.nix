self:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.programs.agent;
  extensionOptions = import ./extension-options.nix { inherit lib; };
  defaults = lib.mapAttrsRecursiveCond (value: !lib.isOption value) (
    _: option: option.default
  ) extensionOptions;

  package =
    if cfg.extensions == defaults then
      cfg.package
    else if cfg.package ? override && lib.isFunction cfg.package.override then
      cfg.package.override { inherit (cfg) extensions; }
    else
      throw "programs.agent.package must support override { extensions = …; } when programs.agent.extensions differs from its defaults";
  sandbox = cfg.sandbox;
  inherit (lib) mkOption types;
  decision = types.enum [
    "ask"
    "deny"
    "allow"
  ];
  strings = types.listOf types.str;

  policy = pkgs.writeText "agent-sandbox-policy.json" (
    builtins.toJSON (builtins.removeAttrs sandbox [ "enable" ])
  );

  sandboxedPackage = pkgs.symlinkJoin {
    name = "agent-sandboxed";
    paths = [ package ];
    nativeBuildInputs = [ pkgs.makeWrapper ];
    postBuild = ''
      wrapProgram "$out/bin/agent" --set AGENT_SANDBOX_POLICY ${lib.escapeShellArg (toString policy)}
    '';
  };
in
{
  options.programs.agent = {
    enable = lib.mkEnableOption "agent, the personal coding agent CLI";

    package = lib.mkOption {
      type = lib.types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.agent;
      defaultText = lib.literalExpression "self.packages.\${system}.agent";
      description = "The agent package to install.";
    };

    extensions = extensionOptions;

    sandbox = {
      enable = lib.mkEnableOption "the macOS sandbox for Agent tools";

      network = mkOption {
        type = decision;
        default = "ask";
        description = "Approval policy for bash calls that request network access.";
      };

      destructiveCommands = mkOption {
        type = decision;
        default = "ask";
        description = "Approval policy for recognized destructive commands and write tool overwrites.";
      };

      extraReadPaths = mkOption {
        type = strings;
        default = [ ];
        description = "Additional absolute paths that the sandbox can read.";
      };

      deniedPaths = mkOption {
        type = strings;
        default = [ ];
        description = "Additional absolute paths that the sandbox cannot read or write.";
      };

      allowedEnvironmentVariables = mkOption {
        type = strings;
        default = [ ];
        description = "Additional environment variable names to pass to tools. Credential exclusions take precedence.";
      };

      redactEnvironmentVariables = mkOption {
        type = strings;
        default = [ ];
        description = "Additional environment variable names to mask in output and exclude from tools.";
      };

      redactionFile = mkOption {
        type = types.nullOr types.str;
        default = null;
        description = "Absolute runtime path to a private JSON file with an array of secret strings.";
      };
    };
  };

  config = lib.mkMerge [
    (lib.mkIf sandbox.enable {
      assertions = [
        {
          assertion = pkgs.stdenv.hostPlatform.isDarwin;
          message = "programs.agent.sandbox.enable requires macOS.";
        }
      ];
    })
    (lib.mkIf cfg.enable {
      home.packages = [ (if sandbox.enable then sandboxedPackage else package) ];
    })
  ];
}
