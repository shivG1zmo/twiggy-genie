import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = mkdtempSync(join(tmpdir(), "twiggy-commerce-tests-"));
const typescriptCompiler = join(
  repositoryRoot,
  "node_modules",
  "typescript",
  "bin",
  "tsc",
);
const testFile = join(repositoryRoot, "tests", "commerce.test.ts");
const sourceFiles = [
  testFile,
  join(repositoryRoot, "src", "lib", "commerce.ts"),
  join(repositoryRoot, "src", "lib", "catalog.ts"),
  join(repositoryRoot, "src", "types", "catalog.ts"),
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
      "--esModuleInterop",
      "--strict",
      "--skipLibCheck",
      "--types",
      "node",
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
    const compiledTest = join(outputDirectory, "tests", "commerce.test.js");
    const runTests = spawnSync(
      process.execPath,
      ["--conditions=react-server", "--test", compiledTest],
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
