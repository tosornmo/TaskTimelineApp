import { existsSync } from "node:fs";
import path from "node:path";

// Prefer the project virtual environment so test commands work without activating it first.
export function pythonExecutable() {
  if (process.env.E2E_PYTHON) return process.env.E2E_PYTHON;
  const venvPython = process.platform === "win32"
    ? path.join(".venv", "Scripts", "python.exe")
    : path.join(".venv", "bin", "python");
  return existsSync(venvPython) ? venvPython : "python";
}
