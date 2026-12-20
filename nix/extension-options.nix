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

  positiveSafeInteger = types.ints.between 1 9007199254740991;

  otlpOptions = {
    endpoint = optional types.str "Default OTLP endpoint.";
    protocol = optional types.str "Default OTLP protocol. The exporter supports http/protobuf.";
    timeoutMs = optional positiveSafeInteger "Default OTLP export timeout in milliseconds.";
  };
in
{
  editor = {
    enable = enabled "Whether to load the Vim prompt and transcript editor.";
    neovimPackage = optional types.package "Package that provides bin/nvim. The editor uses nvim from PATH by default.";
  };

  header.enable = enabled "Whether to show the custom startup header.";
  statusline.enable = enabled "Whether to show the custom status line.";

  subagents = {
    enable = enabled "Whether to register the subagent tool.";
    rolesDir = optional types.path "Directory of Markdown roles shipped with the package.";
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
