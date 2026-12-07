import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Prefer the project virtual environment so commands work without activating it first.
export function pythonExecutable() {
  if (process.env.E2E_PYTHON) return process.env.E2E_PYTHON;
  const venvPython = process.platform === "win32"
    ? path.join(".venv", "Scripts", "python.exe")
    : path.join(".venv", "bin", "python");
  const candidates = [
    ...(existsSync(venvPython) ? [venvPython] : []),
    ...(process.platform === "win32" ? ["python", "python3"] : ["python3", "python"]),
  ];
  const executable = candidates.find((candidate) =>
    spawnSync(candidate, ["--version"], { stdio: "ignore" }).status === 0
  );
  if (!executable) {
    throw new Error("Python was not found. Install Python 3.9-3.13 or create a project .venv.");
  }
  return executable;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const child = spawn(pythonExecutable(), process.argv.slice(2), { stdio: "inherit" });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => child.kill(signal));
  }
  child.on("error", (error) => {
    console.error(`Unable to start Python: ${error.message}`);
    process.exitCode = 1;
  });
  child.on("exit", (code, signal) => {
    process.exitCode = code ?? (signal ? 1 : 0);
  });
}
