# Quickstart: Validate the shared library workspace package

**Feature**: [spec.md](./spec.md) | Design: [research.md](./research.md), [data-model.md](./data-model.md), [contracts/agent-lib.md](./contracts/agent-lib.md)

## Prerequisites

- `nix develop` or direnv shell (Node.js 26, pnpm, `vp`).
- `vp install` run after the change.

## Scenarios

### 1. Project checks pass (US1, FR-009, SC-003)

```bash
vp run check
vp run knip
vp run test
```

Expected: all three exit 0 with no new findings. `vp run test` includes `lib/tests/path.test.ts` and the three extensions' tests in `.pi/tests/`.

### 2. Old helper path is gone (FR-005, SC-002)

```bash
test ! -e .pi/lib && echo ok
rg -n "lib/project-path" .pi extensions cli.ts tests lib
```

Expected: `ok`, and the `rg` search prints nothing because no file imports `lib/project-path`. Then `rg -n "from '@devastion/lib'" .pi` lists the imports (positive check).

### 3. pi loads the project extensions (US1 scenario 2, R3)

```bash
vp test run .pi/tests/extension-wiring.test.ts
```

Expected: passes, so pi's loader resolved the package from `.pi/extensions` with no errors. For a manual check, `/reload` in a trusted pi session and try a `write` to `dist/x`: `generated-guard` must still block it.

### 4. knip guards unused package code (FR-012, R4)

Temporarily add `export const unused = 1;` to `lib/src/path.ts`, run `vp run knip`, and confirm it reports `unused`. Remove the line again.

### 5. Shipped CLI does not need the package (US2, FR-007, SC-004)

```bash
vp run build
rg -n "@devastion/lib" dist/ && echo FAIL || echo ok
vp pm pack --pack-destination /tmp
D=$(mktemp -d) && cd "$D" && vp pm init && vp add /tmp/devastion-agent-*.tgz && vpx agent --help
```

Expected: `ok`. The tarball installs, and `agent --help` prints usage with no `ERR_MODULE_NOT_FOUND`. Delete `$D` and the tarball afterwards. If `vp pm pack` or `vp pm init` are not available, use the matching `vp` command from `vp help`.

### 6. Nix package builds (US2, FR-010, SC-005)

```bash
nix build .#agent -L
```

Expected: build and test phase succeed. On `hash mismatch`, update `pnpmDeps.hash` as in `.pi/skills/nix-package-hash/SKILL.md` and rebuild.

### 7. Shared package resolves for both consumer kinds (US3)

`vp run check` type-checks `extensions/` and `.pi/extensions/` under the same `tsconfig.json`, which includes `lib`. No bundled extension imports the package yet, so this scenario is covered by the root type check resolving `@devastion/lib`. A bundled import is exercised when the first shipped consumer arrives.
