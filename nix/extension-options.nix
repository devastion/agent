{ lib }:
let
  inherit (lib) mkOption types;

  enabled =
    description:
    mkOption {
      type = types.bool;
      default = true;
      inherit description;
    };

  optional =
    type: description:
    mkOption {
      type = types.nullOr type;
      default = null;
      inherit description;
    };

  skillGroups = lib.importJSON ../skills/groups.json;
  skillNames = lib.concatLists (builtins.attrValues skillGroups);
  selection =
    choices: description:
    mkOption {
      type = types.listOf (types.enum choices);
      default = [ ];
      inherit description;
    };

  positiveSafeInteger = types.ints.between 1 9007199254740991;
  routingRole = types.nullOr (types.strMatching "[A-Za-z0-9_-]+");

  otlpOptions = {
    endpoint = optional types.str "Default OTLP endpoint.";
    protocol = optional types.str "Default OTLP protocol. The exporter supports http/protobuf.";
    timeoutMs = optional (types.ints.between 1 5000) "OTLP export timeout in milliseconds (default 2000, maximum 5000).";
  };
in
{
  tasks.enable = enabled "Whether to load the tasks extension.";
  verify = {
    enable = enabled "Whether to load the verify extension.";
    beforeFinish = selection [
      "build"
      "check"
      "lint"
      "typecheck"
      "test"
      "knip"
    ] "Project checks to run when a run edited files. Failures go back to the model, at most twice.";
  };
  usage = {
    enable = enabled "Whether to load the usage extension.";
    costLimit = optional types.numbers.positive "Session cost in USD at which a run stops. Agent warns at 80%.";
  };
  doctor.enable = enabled "Whether to load the doctor extension.";
  prompts.enable = enabled "Whether to load the prompts extension.";
  checkpoints = {
    enable = enabled "Enable file checkpoints.";
    automatic = enabled "Capture files before direct edits and writes.";
    retention = mkOption {
      type = positiveSafeInteger;
      default = 20;
      description = "Automatic checkpoints retained per workspace. The first checkpoint of each file stays for a day.";
    };
  };
  editor = {
    enable = enabled "Whether to load the Vim prompt and transcript editor.";
    neovimPackage = optional types.package "Package that provides bin/nvim. The editor uses nvim from PATH by default.";
  };

  followup.enable = enabled "Whether to register the /followup command.";
  guard.enable = enabled "Whether to ask before destructive commands and private file access when the sandbox is off.";
  header.enable = enabled "Whether to show the custom startup header.";
  interviewer.enable = enabled "Whether to register the ask_user tool for interactive terminal sessions.";
  memory = {
    enable = enabled "Whether to register the /memory command.";
    autoRecall = enabled "Recall relevant memories in trusted projects.";
    maxRecallTokens = mkOption {
      type = positiveSafeInteger;
      default = 1500;
      description = "Token budget for memories added per prompt.";
    };
    databasePath = optional (types.strMatching "/.*") "Absolute runtime path to the memory database. Defaults to agent/memory.db under XDG_DATA_HOME or ~/.local/share.";
  };
  skills = {
    enable = enabled "Whether to register the /skill installer.";
    groups = selection (builtins.attrNames skillGroups) "Bundled skill groups to load.";
    include = selection skillNames "Additional bundled skills to load.";
    exclude = selection skillNames "Bundled skills to omit after group and individual selection.";
  };
  statusline.enable = enabled "Whether to show the custom status line.";

  subagents = {
    enable = enabled "Whether to register the subagent tool.";
    rolesDir = optional types.path "Directory of Markdown roles to use in place of the shipped roles.";
    taskLimit = mkOption {
      type = positiveSafeInteger;
      default = 8;
      description = "Maximum number of tasks per subagent batch.";
    };
    parallelLimit = mkOption {
      type = positiveSafeInteger;
      default = 4;
      description = "Maximum number of concurrent tasks in a read-only subagent batch.";
    };
    routing = {
      enable = mkOption {
        type = types.bool;
        default = false;
        description = "Enable automatic subagent routing.";
      };
      trace = mkOption {
        type = routingRole;
        default = "scout";
        description = "Role for symbol investigation, or null to disable.";
      };
      review = mkOption {
        type = routingRole;
        default = "reviewer";
        description = "Role for file reviews, or null to disable.";
      };
      timeoutMs = mkOption {
        type = types.ints.between 1000 300000;
        default = 60000;
        description = "Automatic child cancellation deadline in milliseconds.";
      };
    };
  };

  telemetry = {
    enable = enabled "Whether to load the telemetry extension. Export requires an OTLP endpoint.";
    serviceName = optional types.str "Default OpenTelemetry service name.";
    otlp = otlpOptions // {
      traces = otlpOptions;
      metrics = otlpOptions;
    };
  };
}
