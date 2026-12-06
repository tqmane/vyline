import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const project = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const development = process.argv.includes("--development");
const isCi = process.env.CI === "true" || process.env.CI === "1";

function resolveMaxAttempts() {
  const configured = Number.parseInt(process.env.VYLINE_GRADLE_RETRIES ?? "", 10);
  if (Number.isInteger(configured) && configured >= 1) return configured;
  return isCi && !development ? 3 : 1;
}

if (!process.argv.includes("--copy-only")) {
  const task = development
    ? "wasmJsBrowserDevelopmentExecutableDistribution"
    : "wasmJsBrowserDistribution";
  const noDaemon = isCi && !development;
  const maxAttempts = resolveMaxAttempts();
  let exitStatus = 1;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (attempt > 1) {
      const delayMs = (attempt - 1) * 5_000;
      console.warn(
        `Compose Gradle build failed (attempt ${attempt - 1}/${maxAttempts}, status=${exitStatus}). Retrying with --refresh-dependencies --stacktrace in ${delayMs / 1000}s...`,
      );
      await sleep(delayMs);
    }
    const gradleArgs = [task, "--console=plain"];
    if (noDaemon) gradleArgs.push("--no-daemon");
    if (attempt > 1) gradleArgs.push("--refresh-dependencies", "--stacktrace");
    const command = process.platform === "win32" ? "gradlew.bat" : "sh";
    const args = process.platform === "win32" ? gradleArgs : ["./gradlew", ...gradleArgs];
    const result = spawnSync(command, args, {
      cwd: project,
      stdio: "inherit",
      shell: process.platform === "win32",
    });
    if (result.error) throw result.error;
    exitStatus = result.status ?? 1;
    if (exitStatus === 0) break;
  }
  if (exitStatus !== 0) process.exit(exitStatus);
}
const distribution = join(
  project,
  "dist",
  "gradle",
  "dist",
  "wasmJs",
  development ? "developmentExecutable" : "productionExecutable",
);
if (!existsSync(join(distribution, "index.html")))
  throw new Error(`No Compose distribution at ${distribution}`);
const publicRoot = resolve(project, "../desktop/public");
const destination = resolve(publicRoot, "dist/ui-compose");
if (!destination.startsWith(publicRoot + sep))
  throw new Error("Compose output must remain within desktop/public");
if (!development) rmSync(destination, { recursive: true, force: true });
mkdirSync(destination, { recursive: true });
// Keep previous hashed assets during development so an already-open iframe can finish loading.
cpSync(distribution, destination, { recursive: true });
let bytes = 0;
const count = (directory) => {
  for (const name of readdirSync(directory)) {
    const path = join(directory, name);
    if (statSync(path).isDirectory()) count(path);
    else bytes += statSync(path).size;
  }
};
count(distribution);
console.log(
  `Compose ${development ? "development" : "production"}: ${(bytes / 1024 / 1024).toFixed(1)} MiB -> ${destination}`,
);
