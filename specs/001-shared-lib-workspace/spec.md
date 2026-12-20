# Feature Specification: Shared library workspace package

**Feature Branch**: `spec/001-shared-lib-workspace`

**Created**: 2026-12-20

**Status**: Draft

**Input**: User description: "Create `<root>/lib/` workspace that contain shared logic such as ui (`pi-tui`) components and helper functions that will be shared through the extensions." Refined by the assessment in `.specify/assessments/shared-lib-workspace/` (verdict: go, Option A): a private workspace package at `lib/`, used by `@devastion/agent`, seeded with the existing path helpers.

## User Scenarios & Testing _(mandatory)_

The only user is the repository maintainer, who writes extensions for the agent CLI (shipped) and for working on this repository (project-local).

### User Story 1 - One home for shared code (Priority: P1)

The maintainer has one shared package in the repository for code used by more than one extension. The path helpers that three project-local extensions use today move into it. Those extensions import the helpers from the package, and the old project-local helper folder is gone.

**Why this priority**: It establishes the shared package with code that already has consumers, so the package is never empty or unused. Every later story builds on it.

**Independent Test**: Run the project's check, unused-code and test commands. All pass, the three extensions behave as before, and the old helper folder no longer exists.

**Acceptance Scenarios**:

1. **Given** the shared package exists with the path helpers, **When** the maintainer runs the check, unused-code and test commands, **Then** all three pass with no new findings.
2. **Given** the guard, comment-reporting and Spec Kit status extensions import the helpers from the shared package, **When** their existing tests run, **Then** every test passes unchanged in what it asserts.
3. **Given** the move is complete, **When** the maintainer searches the repository, **Then** no file imports the old project-local helper path and the old folder does not exist.

---

### User Story 2 - Shipped CLI stays self-contained (Priority: P2)

The maintainer builds and publishes the agent CLI. The shared package is private and is never published on its own, so the published CLI must not need it at install or run time.

**Why this priority**: A shipped CLI that references an unpublished package would fail for every user who installs it. This is the main risk found in the assessment.

**Independent Test**: Build the CLI, pack the npm tarball, and install and run it in an empty directory without the repository present. Separately, build the Nix package.

**Acceptance Scenarios**:

1. **Given** the CLI is built, **When** the built output is inspected, **Then** it contains no runtime reference to the shared package by name.
2. **Given** the packed npm tarball, **When** it is installed in a clean location and `agent --help` is run, **Then** it starts without a missing-module error.
3. **Given** the shared package is part of the repository, **When** the Nix package is built, **Then** the build and its test phase succeed.

---

### User Story 3 - Shared code is reachable from both kinds of extension (Priority: P3)

When the maintainer later writes a shipped extension that needs a shared helper, it imports from the same package the project-local extensions use. No code is copied, and shipped code does not import from the project-local folder.

**Why this priority**: This is the reason for the package, but no shipped extension exists yet. It is verified by a check, not by a new feature.

**Independent Test**: The project's type check covers both the shipped extension folder and the project-local extension folder resolving imports from the shared package.

**Acceptance Scenarios**:

1. **Given** the shared package, **When** the type check runs over the shipped and project-local extension folders, **Then** imports from the package resolve in both.

---

### Edge Cases

- A shared module is imported only by project-local extensions. It must not reach the shipped CLI output.
- A shared module is added but nothing imports it yet. The unused-code check must flag it, as it does for any unused code.
- The dependency lockfile changes because the package is added. The Nix package's dependency hash must be updated in the same change, or the Nix build fails.
- The project-local extensions are loaded by pi at runtime, not compiled. They must still load in a trusted session after the move.
- The shared package must follow the same constitution rules as the rest of the code: no comments, strict TypeScript and tested behavior.

## Requirements _(mandatory)_

### Functional Requirements

- **FR-001**: The repository MUST contain one private workspace package at `lib/` for code shared between `@devastion/agent` and its extensions.
- **FR-002**: `@devastion/agent` MUST declare the shared package as a dependency through the workspace.
- **FR-003**: The path helpers currently in `.pi/lib/project-path.ts` MUST move into the shared package with unchanged behavior.
- **FR-004**: The guard, comment-reporting and Spec Kit status extensions MUST import the path helpers from the shared package.
- **FR-005**: The `.pi/lib/` folder MUST be removed once nothing imports it.
- **FR-006**: The shared package MUST NOT be published to the npm registry.
- **FR-007**: The published CLI MUST run without the shared package installed.
- **FR-008**: The shared package's code MUST be covered by tests, and those tests MUST run as part of the project's test command.
- **FR-009**: The project's check, unused-code and test commands MUST pass after the change.
- **FR-010**: The Nix package MUST build and pass its test phase, with its source set and dependency hash updated.
- **FR-011**: Project documentation that names `.pi/lib/` as the home for shared helpers (README and the extension-authoring skill) MUST point to the shared package instead.
- **FR-012**: The shared package MUST NOT contain UI components or helpers that no extension uses.

### Key Entities

- **Shared package**: the private workspace package at `lib/`. It holds modules that more than one extension imports. Its modules are the path helpers and the file-read helper `readTextIfExists`.
- **Consumer**: a shipped extension, a project-local extension or the CLI entry point that imports from the shared package.

## Success Criteria _(mandatory)_

### Measurable Outcomes

- **SC-001**: 2 shared modules, each with at least 3 importers, exist in the shared package (baseline: 0 shared workspace modules).
- **SC-002**: 0 files import from `.pi/lib/` after the change (baseline: 3).
- **SC-003**: The check, unused-code and test commands all pass on the first run after the change, with 0 new findings.
- **SC-004**: The packed CLI installs and starts in a clean directory with 0 missing-module errors.
- **SC-005**: The Nix package builds successfully on the first attempt after the hash update.

## Assumptions

- The package is private and versioned with the repository. It is not published on its own (decided during assessment).
- The directory is `lib/` at the repository root, as in the original request. The package name follows the `@devastion/` scope used elsewhere by the maintainer, for example `@devastion/lib`; the exact name is a planning detail.
- `pi-tui` components are out of scope until a shipped extension needs them. FR-012 enforces this.
- Porting code from `~/Projects/ai` is out of scope.
- No behavior of any existing extension changes. Only import paths and documentation change.
- How the shipped build keeps the shared package out of the published dependencies (bundling versus dependency type) is decided in planning. FR-007 and SC-004 define the required outcome.
- Whether pi's runtime `pi-tui` alias applies to modules loaded through the shared package is relevant only once UI components are added. It is not verified here.
