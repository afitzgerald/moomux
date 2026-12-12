// Run the same built UI in both engines. Each runner owns its browser and
// closes it before the next starts. Keep going if the first suite fails.
import { spawnSync } from "node:child_process";

const args = process.argv.slice(2);
if (!args.length) args.push("--suite");
for (const engine of ["chromium", "webkit"]) {
  console.log(`\nUI tests in ${engine}`);
  const result = spawnSync(process.execPath, ["tests/run-ui.mjs", ...args], {
    stdio: "inherit",
    env: { ...process.env, MOOMUX_TEST_ENGINE: engine },
  });
  if (result.error) throw result.error;
  if (result.signal) process.exit(1);
  if (result.status) process.exitCode = 1;
}
