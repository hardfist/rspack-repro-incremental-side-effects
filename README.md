# Rspack incremental `sideEffects` re-enable repro

This repository reproduces an incremental make-stage bug in `@rspack/core@2.1.4`.
When a package's `sideEffects` metadata changes from `true` to `false` and back to
`true`, the incremental bundle can keep the side-effect-only import omitted even
though a cold build correctly includes it.

## Run

```bash
pnpm install
pnpm repro
```

The script performs three builds with one compiler instance and then a cold
control build:

1. `sideEffects: true` — the marker is present.
2. `sideEffects: false` — the marker is absent.
3. `sideEffects: true` again — the marker incorrectly remains absent.
4. Cold build with `sideEffects: true` — the marker is present.

Expected output on the affected version ends with:

```text
BUG REPRODUCED: the incremental bundle stays stale after re-enabling side effects.
```

The script exits with status 0 when the bug is reproduced and status 1 once the
incremental result agrees with the cold build.

## Suspected cause

The incremental factorization path marks the dependency as lazy when package
metadata says the target is side-effect-free. On a later non-skip path, the stale
lazy state is not cleared before the dependency is added back to the graph.
