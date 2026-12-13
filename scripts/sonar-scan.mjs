import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { generateCoverage } from "./coverage.mjs";
import { dockerAvailability, dockerExecutable, sonarEnvironment, sonarRequest } from "./security-tools.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const resultDir = path.join(root, "security-results", "sonar");

async function scan() {
  mkdirSync(resultDir, { recursive: true });
  const result = { state: "running", startedAt: new Date().toISOString() };
  const save = () => writeFileSync(path.join(resultDir, "summary.json"), JSON.stringify(result, null, 2));
  save();
  let credentials;
  let temporaryToken;
  try {
    const docker = await dockerAvailability();
    if (!docker.available) throw new Error(docker.reason);
    console.log("Generating unit, API and E2E test coverage for SonarQube...");
    await generateCoverage(root);
    const env = sonarEnvironment(root);
    let token = process.env.SONAR_TOKEN?.trim();
    if (token) credentials = `${token}:`;
    else {
      const file = path.join(root, ".daymark-control", "sonar-admin-password");
      let password = existsSync(file) ? readFileSync(file, "utf8").trim() : null;
      if (!password) {
        if (!(await sonarRequest("/api/authentication/validate", { credentials: "admin:admin" })).valid) {
          throw new Error("Set SONAR_TOKEN to a project analysis token; this SonarQube instance has no saved local admin credentials.");
        }
        password = `${randomBytes(32).toString("hex")}Aa1!`;
        writeFileSync(file, password, { flag: "wx", mode: 0o600 });
        await sonarRequest("/api/users/change_password", {
          credentials: "admin:admin", data: { login: "admin", previousPassword: "admin", password },
        });
        console.log("Initialized local SonarQube credentials (saved in the gitignored control directory).");
      }
      credentials = `admin:${password}`;
      const projects = await sonarRequest("/api/projects/search?projects=task-timeline-app", { credentials });
      if (projects.paging.total === 0) {
        await sonarRequest("/api/projects/create", { credentials, data: { project: "task-timeline-app", name: "Task Timeline App" } });
      }
      const tokenName = `dashboard-${randomBytes(8).toString("hex")}`;
      const generated = await sonarRequest("/api/user_tokens/generate", {
        credentials, data: { name: tokenName, type: "PROJECT_ANALYSIS_TOKEN", projectKey: "task-timeline-app" },
      });
      if (!generated.token) throw new Error("SonarQube did not return an analysis token.");
      temporaryToken = tokenName;
      token = generated.token;
    }
    const taskId = await new Promise((resolve, reject) => {
      let output = "";
      let id;
      const child = spawn(dockerExecutable(), [
        "compose", "-f", "compose.sonar.yml", "run", "--rm", "--no-deps", "scanner",
      ], { cwd: root, stdio: ["ignore", "pipe", "inherit"], env: { ...env, SONAR_TOKEN: token } });
      child.stdout.on("data", (data) => {
        process.stdout.write(data);
        output = (output + data.toString()).slice(-4000);
        id ||= /\/api\/ce\/task\?id=([a-f0-9-]{36})(?:\s|$)/.exec(output)?.[1];
      });
      child.once("error", reject);
      child.once("close", (code) => {
        if (code !== 0) reject(new Error(`SonarQube scanner exited ${code}`));
        else if (!id) reject(new Error("SonarQube scanner did not return an analysis task ID."));
        else resolve(id);
      });
    });
    const deadline = Date.now() + 120_000;
    while (true) {
      const { task } = await sonarRequest(`/api/ce/task?id=${taskId}`, { credentials });
      if (task.status === "SUCCESS") {
        result.analysisId = task.analysisId;
        break;
      }
      if (["FAILED", "CANCELED"].includes(task.status)) throw new Error(`SonarQube analysis processing ${task.status.toLowerCase()}.`);
      if (Date.now() >= deadline) throw new Error("SonarQube analysis processing timed out.");
      await delay(500);
    }
    const gate = await sonarRequest(`/api/qualitygates/project_status?analysisId=${result.analysisId}`, { credentials });
    result.qualityGate = gate.projectStatus.status;
    result.state = "passed";
    console.log(`SonarQube analysis processed. Quality gate: ${result.qualityGate}`);
  } catch (error) {
    result.state = "failed";
    result.error = error.message;
    throw error;
  } finally {
    try {
      if (temporaryToken) await sonarRequest("/api/user_tokens/revoke", { credentials, data: { name: temporaryToken } });
    } catch (error) {
      result.state = "failed";
      result.error = `Unable to revoke temporary SonarQube token: ${error.message}`;
      throw error;
    } finally {
      result.finishedAt = new Date().toISOString();
      save();
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  scan().catch((error) => {
    console.error(`SonarQube scan failed: ${error.message}`);
    process.exitCode = 1;
  });
}
