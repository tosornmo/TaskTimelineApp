import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

// Commands are started by absolute path from fixed install locations rather than looked up through PATH, so a
// writable directory early in PATH cannot substitute another program (Sonar javascript:S4036).
// DAYMARK_DOCKER may name a Docker CLI in a non-standard location.
export function dockerExecutable({ platform = process.platform, env = process.env, exists = existsSync } = {}) {
  if (env.DAYMARK_DOCKER) return env.DAYMARK_DOCKER;
  const candidates = platform === "win32"
    ? [path.win32.join(env.ProgramFiles || "C:\\Program Files", "Docker", "Docker", "resources", "bin", "docker.exe")]
    : platform === "darwin"
      ? ["/usr/local/bin/docker", "/opt/homebrew/bin/docker", "/Applications/Docker.app/Contents/Resources/bin/docker"]
      : ["/usr/bin/docker", "/usr/local/bin/docker"];
  return candidates.find((candidate) => exists(candidate)) ?? candidates[0];
}

export function windowsSystemExecutable(name, env = process.env) {
  return path.win32.join(env.SystemRoot || "C:\\Windows", "System32", `${name}.exe`);
}

export async function dockerAvailability(platform = process.platform) {
  return new Promise((resolve) => {
    const child = spawn(dockerExecutable({ platform }), ["info", "--format", "{{.OSType}}"], { timeout: 3000, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (data) => { output += data; });
    child.once("error", (error) => resolve({
      available: false, platform,
      reason: error.code === "ENOENT" ? "Docker is not installed. Install and start Docker Desktop to enable security scans." : `Docker is unavailable: ${error.message}`,
    }));
    child.once("close", (code) => resolve({
      available: code === 0 && output.trim() === "linux", platform,
      reason: code === 0 && output.trim() === "linux" ? null : "Docker's Linux engine is not running. Start Docker Desktop to enable security scans.",
    }));
  });
}

export function sonarEnvironment(root, { create = false } = {}) {
  const directory = path.join(root, ".daymark-control");
  const file = path.join(directory, "sonar-db-password");
  if (!process.env.SONAR_DB_PASSWORD && !existsSync(file) && create) {
    mkdirSync(directory, { recursive: true });
    writeFileSync(file, randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 });
  }
  const password = process.env.SONAR_DB_PASSWORD || (existsSync(file) ? readFileSync(file, "utf8").trim() : null);
  if (!password) throw new Error("Set SONAR_DB_PASSWORD or start SonarQube from the dashboard first.");
  return { ...process.env, SONAR_DB_PASSWORD: password };
}

export async function sonarRequest(endpoint, { credentials, data } = {}) {
  const response = await fetch(`http://127.0.0.1:9000${endpoint}`, {
    method: data ? "POST" : "GET",
    headers: {
      ...(credentials ? { Authorization: `Basic ${Buffer.from(credentials).toString("base64")}` } : {}),
      ...(data ? { "Content-Type": "application/x-www-form-urlencoded" } : {}),
    },
    body: data ? new URLSearchParams(data) : undefined,
    signal: AbortSignal.timeout(3000),
  });
  if (!response.ok) throw new Error(`SonarQube ${endpoint.split("?")[0]} returned HTTP ${response.status}`);
  return response.status === 204 ? null : response.json();
}
