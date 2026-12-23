# The CLI's own schema in extensions/config.ts supplies the options, through the
# generated extension-options.json. Only options with a Nix type or a wrapper
# variable are written here.
{ lib }:
let
  inherit (lib) mkOption types;

  typeOf =
    schema:
    if schema ? anyOf then
      types.nullOr (typeOf (lib.findFirst (item: item.type != "null") null schema.anyOf))
    else if schema ? enum then
      types.enum schema.enum
    else if schema ? pattern then
      types.strMatching schema.pattern
    else
      {
        array = types.listOf (typeOf schema.items);
        boolean = types.bool;
        integer = types.ints.between schema.minimum schema.maximum;
        number = types.numbers.positive;
        string = types.str;
      }
      .${schema.type};

  toOptions =
    schema:
    if schema ? properties then
      lib.mapAttrs (_: toOptions) schema.properties
    else
      mkOption {
        type = typeOf schema;
        inherit (schema) default description;
      };

  options = toOptions (lib.importJSON ./extension-options.json);

  optional =
    type: description:
    mkOption {
      type = types.nullOr type;
      default = null;
      inherit description;
    };

  skillGroups = lib.importJSON ../skills/groups.json;
  groupNames = types.listOf (types.enum (builtins.attrNames skillGroups));
  skillNames = types.listOf (types.enum (lib.concatLists (builtins.attrValues skillGroups)));

  otlpOptions = {
    endpoint = optional types.str "Default OTLP endpoint.";
    protocol = optional types.str "Default OTLP protocol. The exporter supports http/protobuf.";
    timeoutMs = optional (types.ints.between 1 5000) "OTLP export timeout in milliseconds (default 2000, maximum 5000).";
  };
in
options
// {
  editor = removeAttrs options.editor [ "neovimExecutable" ] // {
    neovimPackage = optional types.package "Package that provides bin/nvim. The editor uses nvim from PATH by default.";
  };
  memory = options.memory // {
    databasePath = options.memory.databasePath // {
      type = types.nullOr (types.strMatching "/.*");
    };
  };
  skills = options.skills // {
    groups = options.skills.groups // {
      type = groupNames;
    };
    include = options.skills.include // {
      type = skillNames;
    };
    exclude = options.skills.exclude // {
      type = skillNames;
    };
  };
  subagents = options.subagents // {
    rolesDir = options.subagents.rolesDir // {
      type = types.nullOr types.path;
    };
  };
  telemetry = options.telemetry // {
    serviceName = optional types.str "Default OpenTelemetry service name.";
    otlp = otlpOptions // {
      traces = otlpOptions;
      metrics = otlpOptions;
    };
  };
}
