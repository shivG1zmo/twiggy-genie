import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = mkdtempSync(join(tmpdir(), "twiggy-discovery-tests-"));
const typescriptCompiler = join(
  repositoryRoot,
  "node_modules",
  "typescript",
  "bin",
  "tsc",
);
const sourceFiles = [
  join(repositoryRoot, "tests", "discovery.test.ts"),
  join(repositoryRoot, "src", "app", "restaurant-search-results.tsx"),
  join(repositoryRoot, "src", "lib", "restaurant-search-request.ts"),
  join(repositoryRoot, "src", "types", "catalog.ts"),
  join(repositoryRoot, "src", "types", "restaurant-search.ts"),
];

try {
  const compile = spawnSync(
    process.execPath,
    [
      typescriptCompiler,
      "--target",
      "ES2022",
      "--module",
      "commonjs",
      "--moduleResolution",
      "node",
      "--jsx",
      "react-jsx",
      "--esModuleInterop",
      "--strict",
      "--skipLibCheck",
      "--types",
      "node,react,react-dom",
      "--rootDir",
      repositoryRoot,
      "--outDir",
      outputDirectory,
      ...sourceFiles,
    ],
    { cwd: repositoryRoot, stdio: "inherit" },
  );
  if (compile.status !== 0) {
    process.exitCode = compile.status ?? 1;
  } else {
    const compiledTest = join(outputDirectory, "tests", "discovery.test.js");
    const runTests = spawnSync(
      process.execPath,
      ["--test", compiledTest],
      {
        cwd: repositoryRoot,
        env: {
          ...process.env,
          NODE_PATH: join(repositoryRoot, "node_modules"),
        },
        stdio: "inherit",
      },
    );
    process.exitCode = runTests.status ?? 1;
  }
} finally {
  rmSync(outputDirectory, { recursive: true, force: true });
}
