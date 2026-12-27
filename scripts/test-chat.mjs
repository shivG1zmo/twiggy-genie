import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outputDirectory = mkdtempSync(join(tmpdir(), "twiggy-chat-"));
const typescriptCompiler = join(
  repositoryRoot,
  "node_modules",
  "typescript",
  "bin",
  "tsc",
);
const sourceFiles = [
  join(repositoryRoot, "tests", "chat-agent.test.ts"),
  join(repositoryRoot, "tests", "chat-ordering.test.ts"),
  join(repositoryRoot, "src", "lib", "chat-agent.ts"),
  join(repositoryRoot, "src", "lib", "chat-ordering.ts"),
  join(repositoryRoot, "src", "lib", "user-commerce.ts"),
  join(repositoryRoot, "src", "lib", "commerce.ts"),
  join(repositoryRoot, "src", "lib", "catalog.ts"),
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
      "NodeNext",
      "--moduleResolution",
      "NodeNext",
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
    const compiledTests = [
      join(
        outputDirectory,
        "tests",
        "chat-agent.test.js",
      ),
      join(
        outputDirectory,
        "tests",
        "chat-ordering.test.js",
      ),
    ];
    const runTests = spawnSync(
      process.execPath,
      ["--conditions=react-server", "--test", ...compiledTests],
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
