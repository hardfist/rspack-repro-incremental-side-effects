import assert from "node:assert/strict";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { rspack } from "@rspack/core";

const root = path.dirname(fileURLToPath(import.meta.url));
const workDir = path.join(root, ".repro-work");
const sourceDir = path.join(workDir, "src");
const packageDir = path.join(sourceDir, "pkg");
const packageJson = path.join(packageDir, "package.json");
const incrementalOutput = path.join(workDir, "dist-incremental");
const coldOutput = path.join(workDir, "dist-cold");
const marker = "__rspack_incremental_side_effect_ran__";

const makeOnlyIncremental = {
  silent: true,
  buildModuleGraph: true,
  finishModules: false,
  optimizeDependencies: false,
  buildChunkGraph: false,
  optimizeChunkModules: false,
  moduleIds: false,
  chunkIds: false,
  modulesHashes: false,
  modulesCodegen: false,
  modulesRuntimeRequirements: false,
  chunksRuntimeRequirements: false,
  chunksHashes: false,
  chunkAsset: false,
  emitAssets: false,
};

function config(outputPath, incremental) {
  return {
    mode: "production",
    context: sourceDir,
    entry: "./index.js",
    cache: true,
    incremental,
    optimization: { minimize: false },
    output: {
      path: outputPath,
      filename: "main.js",
      clean: true,
    },
  };
}

function run(compiler, changes = {}) {
  return new Promise((resolve, reject) => {
    compiler.run((error, stats) => {
      if (error) return reject(error);
      const json = stats.toJson({ all: false, errors: true });
      if (json.errors?.length) {
        return reject(new Error(json.errors.map((item) => item.message).join("\n")));
      }
      resolve(stats);
    }, changes);
  });
}

function close(compiler) {
  return new Promise((resolve, reject) => {
    compiler.close((error) => (error ? reject(error) : resolve()));
  });
}

async function bundleContains(outputPath) {
  const bundle = await readFile(path.join(outputPath, "main.js"), "utf8");
  return bundle.includes(marker);
}

async function setSideEffects(value) {
  await writeFile(packageJson, `${JSON.stringify({ sideEffects: value }, null, 2)}\n`);
}

await rm(workDir, { recursive: true, force: true });
await mkdir(packageDir, { recursive: true });
await writeFile(path.join(sourceDir, "index.js"), 'import "./pkg/side.js";\n');
await writeFile(
  path.join(packageDir, "side.js"),
  `globalThis.${marker} = "present";\n`,
);
await setSideEffects(true);

const incrementalCompiler = rspack(
  config(incrementalOutput, makeOnlyIncremental),
);

let initialHasMarker;
let disabledHasMarker;
let reenabledHasMarker;
try {
  await run(incrementalCompiler);
  initialHasMarker = await bundleContains(incrementalOutput);

  await setSideEffects(false);
  await run(incrementalCompiler, { modifiedFiles: new Set([packageJson]) });
  disabledHasMarker = await bundleContains(incrementalOutput);

  await setSideEffects(true);
  await run(incrementalCompiler, { modifiedFiles: new Set([packageJson]) });
  reenabledHasMarker = await bundleContains(incrementalOutput);
} finally {
  await close(incrementalCompiler);
}

const coldCompiler = rspack(config(coldOutput, false));
let coldHasMarker;
try {
  await run(coldCompiler);
  coldHasMarker = await bundleContains(coldOutput);
} finally {
  await close(coldCompiler);
}

console.table({
  "incremental: initial sideEffects=true": { marker: initialHasMarker },
  "incremental: sideEffects=false": { marker: disabledHasMarker },
  "incremental: sideEffects=true again": { marker: reenabledHasMarker },
  "cold: final sideEffects=true": { marker: coldHasMarker },
});

assert.equal(initialHasMarker, true, "the initial bundle should retain the side effect");
assert.equal(disabledHasMarker, false, "sideEffects=false should remove the module");
assert.equal(coldHasMarker, true, "a cold build should restore the side effect");

if (reenabledHasMarker === false && coldHasMarker === true) {
  console.log("\nBUG REPRODUCED: the incremental bundle stays stale after re-enabling side effects.");
  process.exitCode = 0;
} else {
  console.error("\nBug not reproduced; the incremental result now agrees with the cold build.");
  process.exitCode = 1;
}
