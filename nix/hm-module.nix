self:
{
  config,
  lib,
  pkgs,
  modulesPath,
  ...
}:
let
  cfg = config.programs.agent;
  extensionOptions = import ./extension-options.nix { inherit lib; };
  defaults = lib.mapAttrsRecursiveCond (value: !lib.isOption value) (
    _: option: option.default
  ) extensionOptions;

  package =
    if cfg.package == null || cfg.extensions == defaults then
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
  absolutePath = types.strMatching "/.*";

  policy = pkgs.writeText "agent-sandbox-policy.json" (
    builtins.toJSON (
      builtins.removeAttrs sandbox [
        "enable"
        "allowModeSwitch"
      ]
      // lib.optionalAttrs sandbox.allowModeSwitch {
        switchableDefault = if sandbox.enable then "on" else "off";
      }
    )
  );

  profile = "${(lib.importJSON ../package.json).piConfig.configDir}/agent";
  defaultConfigDir = "${config.home.homeDirectory}/${profile}";
  jsonFormat = pkgs.formats.json { };
  jsonOption =
    description:
    mkOption {
      inherit (jsonFormat) type;
      inherit description;
      default = { };
    };
  instructionOption =
    filename:
    mkOption {
      type = types.either types.lines types.path;
      default = "";
      description = "Inline instructions or a file to install as ${filename} in the Agent configuration directory.";
    };
  instructionFile =
    filename: value:
    lib.mkIf (value != "") {
      "${cfg.configDir}/${filename}" =
        if lib.hm.strings.isPathLike value then { source = value; } else { text = value; };
    };

  wrapperArgs =
    lib.optionals (sandbox.enable || sandbox.allowModeSwitch) [
      "--set"
      "AGENT_SANDBOX_POLICY"
      (toString policy)
    ]
    ++ lib.optionals (cfg.extraPackages != [ ]) [
      "--suffix"
      "PATH"
      ":"
      (lib.makeBinPath cfg.extraPackages)
    ];
  installedPackage =
    if wrapperArgs == [ ] then
      package
    else
      pkgs.symlinkJoin {
        name = "agent-wrapped";
        paths = [ package ];
        nativeBuildInputs = [ pkgs.makeWrapper ];
        postBuild = ''
          wrapProgram "$out/bin/agent" ${lib.escapeShellArgs wrapperArgs}
        '';
      };
in
{
  options.programs.agent = {
    enable = lib.mkEnableOption "agent, the personal coding agent CLI";

    package = lib.mkOption {
      type = types.nullOr types.package;
      default = self.packages.${pkgs.stdenv.hostPlatform.system}.agent;
      defaultText = lib.literalExpression "self.packages.\${system}.agent";
      description = "The Agent package to install, or null to manage configuration only.";
    };

    configDir = mkOption {
      type = types.str;
      default = defaultConfigDir;
      defaultText = lib.literalExpression ''"''${config.home.homeDirectory}/${profile}"'';
      description = "Agent profile directory. A custom value sets AGENT_CODING_AGENT_DIR for the session.";
    };
    settings = jsonOption "Settings written to settings.json.";
    mutableSettings = lib.mkEnableOption "merging declared settings into a writable settings.json at activation";
    keybindings = jsonOption "Keybindings written to keybindings.json.";
    models = jsonOption "Model providers written to models.json.";
    context = instructionOption "AGENTS.md";
    appendSystem = instructionOption "APPEND_SYSTEM.md";
    extraPackages = mkOption {
      type = types.listOf types.package;
      default = [ ];
      description = "Tools added to the Agent executable's PATH.";
    };

    extensions = extensionOptions;

    sandbox = {
      enable = lib.mkEnableOption "the macOS sandbox for Agent tools";
      allowModeSwitch = lib.mkEnableOption "interactive sandbox mode changes requiring restart";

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
        type = types.listOf absolutePath;
        default = [ ];
        description = "Additional absolute paths that the sandbox can read.";
      };

      deniedPaths = mkOption {
        type = types.listOf absolutePath;
        default = [ ];
        description = "Additional absolute paths that the sandbox cannot read or write.";
      };

      protectRepository = mkOption {
        type = types.bool;
        default = true;
        description = "Keep the workspace's Git config, Git hooks, .agents and .pi read-only, because programs outside the sandbox load them.";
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
        type = types.nullOr absolutePath;
        default = null;
        description = "Absolute runtime path to a private JSON file with an array of secret strings.";
      };
    };
  };

  config = lib.mkMerge [
    (lib.mkIf (sandbox.enable || sandbox.allowModeSwitch) {
      assertions = [
        {
          assertion = pkgs.stdenv.hostPlatform.isDarwin;
          message = "programs.agent.sandbox.enable and allowModeSwitch require macOS.";
        }
      ];
    })
    (lib.mkIf cfg.enable {
      home.packages = lib.optional (cfg.package != null) installedPackage;
      home.sessionVariables = lib.mkIf (cfg.configDir != defaultConfigDir) {
        AGENT_CODING_AGENT_DIR = cfg.configDir;
      };
      home.file = lib.mkMerge [
        (lib.mkIf (!cfg.mutableSettings && cfg.settings != { }) {
          "${cfg.configDir}/settings.json".source = jsonFormat.generate "agent-settings.json" cfg.settings;
        })
        (lib.mkIf (cfg.keybindings != { }) {
          "${cfg.configDir}/keybindings.json".source =
            jsonFormat.generate "agent-keybindings.json" cfg.keybindings;
        })
        (lib.mkIf (cfg.models != { }) {
          "${cfg.configDir}/models.json".source = jsonFormat.generate "agent-models.json" cfg.models;
        })
        (instructionFile "AGENTS.md" cfg.context)
        (instructionFile "APPEND_SYSTEM.md" cfg.appendSystem)
      ];
      home.activation.agentMutableSettings = lib.mkIf (cfg.mutableSettings && cfg.settings != { }) (
        lib.hm.dag.entryAfter [ "linkGeneration" ] (
          lib.hm.generators.mkImpureConfigMerger {
            inherit pkgs;
            format = "json";
            empty = "{}";
            mode = "600";
            path = "${cfg.configDir}/settings.json";
            staticSettings = jsonFormat.generate "agent-settings.json" cfg.settings;
            # Use the same package identity and precedence rules as Home Manager's Pi module.
            jqOperation = ''
              ${builtins.toJSON config.home.homeDirectory} as $homeDirectory
              | ${builtins.toJSON cfg.configDir} as $configDir
              | ${builtins.readFile (modulesPath + "/programs/pi-coding-agent-settings-filter.jq")}
            '';
          }
        )
      );
    })
  ];
}
