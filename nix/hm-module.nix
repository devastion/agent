self:
{ config, lib, pkgs, ... }:
let
  cfg = config.programs.agent;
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
  };

  config = lib.mkIf cfg.enable {
    home.packages = [ cfg.package ];
  };
}
