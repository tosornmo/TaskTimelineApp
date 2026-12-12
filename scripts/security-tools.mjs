import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

export async function dockerAvailability(platform = process.platform) {
  return new Promise((resolve) => {
    const child = spawn("docker", ["info", "--format", "{{.OSType}}"], { timeout: 3000, stdio: ["ignore", "pipe", "pipe"] });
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
