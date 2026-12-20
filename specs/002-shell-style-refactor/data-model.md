# Data Model: Shell Style Refactor

This feature has no entities. The spec's Key Entities section is omitted for the same reason.

The script's state is limited to two things it reads or writes:

| Item                 | Read or written                                                  | Lifetime                   |
| -------------------- | ---------------------------------------------------------------- | -------------------------- |
| `nix/package.nix`    | one `hash = "sha256-..."` attribute, read and rewritten in place | permanent (Git-tracked)    |
| build log (`mktemp`) | `nix build` output, scanned for hash mismatch lines              | removed on every exit path |

The `pnpmDeps` hash is the only value that changes. Its current value is read with `nix eval`, and the replacement comes from the `got:` line of the build log.
