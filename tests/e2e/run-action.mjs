#!/usr/bin/env node
/**
 * End-to-end check of the shipped bundle.
 *
 * It starts a fake Notploy server, runs `dist/index.cjs` exactly as the GitHub
 * runner would (environment inputs, `GITHUB_OUTPUT`, `GITHUB_STEP_SUMMARY`) and
 * asserts the observable contract: exit code, outputs, summary, logs and the
 * requests the server received.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const bundle = join(root, "dist/index.cjs");

const API_KEY = "e2e-secret-key";
const SHA = "abcdef1234567890";
const DEPLOYMENT_ID = "dep_e2e";

function send(response, status, body) {
  const payload = body === undefined ? "" : JSON.stringify(body);
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

async function startServer(behaviour) {
  const state = {
    deployRequests: [],
    statusCalls: 0,
    legacyListCalls: 0,
    apiKeys: [],
    headers: [],
  };

  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) {
      chunks.push(chunk);
    }
    const raw = Buffer.concat(chunks).toString("utf8");
    const body = raw ? JSON.parse(raw) : undefined;
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    state.apiKeys.push(request.headers["x-api-key"]);
    state.headers.push(request.headers);

    if (request.method === "POST" && url.pathname === "/api/cicd/deploy") {
      state.deployRequests.push(body);
      if (behaviour.cicdUnavailable) {
        send(response, 404, { message: "Not found" });
        return;
      }
      send(response, 201, {
        deploymentId: DEPLOYMENT_ID,
        status: "queued",
        serviceName: "api",
        serviceType: "application",
        environmentName: "production",
        environmentUrl: "https://app.example.com",
        deploymentUrl: `https://notploy.example.com/apps/${DEPLOYMENT_ID}`,
        revision: "rev_e2e",
      });
      return;
    }

    if (request.method === "GET" && url.pathname === `/api/cicd/deployments/${DEPLOYMENT_ID}`) {
      state.statusCalls += 1;
      if (behaviour.status === "error") {
        send(response, 200, {
          deploymentId: DEPLOYMENT_ID,
          status: "error",
          errorMessage: "e2e build failure",
        });
        return;
      }
      send(response, 200, {
        deploymentId: DEPLOYMENT_ID,
        status: behaviour.status ?? "done",
        environmentUrl: "https://app.example.com",
      });
      return;
    }

    if (
      request.method === "GET" &&
      url.pathname === `/api/cicd/deployments/${DEPLOYMENT_ID}/logs`
    ) {
      send(response, 200, {
        deploymentId: DEPLOYMENT_ID,
        status: "error",
        logs: behaviour.logs ?? "e2e failure detail",
      });
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/deployment.all") {
      state.legacyListCalls += 1;
      send(
        response,
        200,
        state.legacyListCalls === 1
          ? []
          : [
              {
                deploymentId: "legacy_e2e",
                title: "e2e",
                description: "run",
                status: "running",
              },
            ],
      );
      return;
    }

    if (request.method === "POST" && url.pathname === "/api/application.deploy") {
      send(response, 200, undefined);
      return;
    }

    if (request.method === "GET" && url.pathname === "/api/application.one") {
      send(response, 200, {
        name: "App",
        domains: [{ host: "legacy.example.com", https: true }],
      });
      return;
    }

    send(response, 404, { message: "Not found" });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  return {
    state,
    endpoint: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function runAction(server, environment) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [bundle], {
      cwd: environment.cwd,
      env: {
        PATH: process.env.PATH ?? "",
        ...environment.env,
        INPUT_ENDPOINT: server.endpoint,
        "INPUT_API-KEY": API_KEY,
        GITHUB_OUTPUT: environment.output,
        GITHUB_STEP_SUMMARY: environment.summary,
        GITHUB_REPOSITORY: "owner/repo",
        GITHUB_SHA: SHA,
        GITHUB_REF: "refs/heads/main",
        GITHUB_ACTOR: "octocat",
        GITHUB_EVENT_NAME: "push",
        GITHUB_RUN_ID: "999",
        GITHUB_RUN_NUMBER: "3",
        GITHUB_RUN_ATTEMPT: "1",
        GITHUB_SERVER_URL: "https://github.com",
        GITHUB_WORKFLOW: "E2E",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

async function withHarness(behaviour, env, assertions) {
  const server = await startServer(behaviour);
  const directory = await mkdtemp(join(tmpdir(), "notploy-e2e-"));
  const output = join(directory, "output");
  const summary = join(directory, "summary");
  try {
    const result = await runAction(server, { cwd: directory, env, output, summary });
    const outputs = await readText(output);
    const summaryText = await readText(summary);
    await assertions({
      ...result,
      outputs,
      summary: summaryText,
      state: server.state,
    });
  } finally {
    await server.close();
    await rm(directory, { recursive: true, force: true });
  }
}

async function readText(path) {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

const defaultEnv = { INPUT_SERVICE: "api", "INPUT_SERVICE-TYPE": "application" };

async function main() {
  await withHarness({ status: "done" }, defaultEnv, (result) => {
    assert.equal(result.code, 0, result.stderr || result.stdout);
    assert.match(result.outputs, /^deployment-id=dep_e2e$/m);
    assert.match(result.outputs, /^deployment-status=done$/m);
    assert.match(result.outputs, /^deployment-mode=cicd$/m);
    assert.match(result.outputs, /^deployment-idempotent=false$/m);
    assert.match(result.outputs, /^deployment-revision=rev_e2e$/m);
    assert.match(result.summary, /✅ success/);
    assert.match(result.stdout, /::add-mask::e2e-secret-key/);
    assert.equal(result.state.apiKeys[0], API_KEY);
    const request = result.state.deployRequests[0];
    assert.equal(request.source.provider, "github");
    assert.equal(request.source.commitSha, SHA);
    assert.equal(request.idempotencyKey, "gha-999-1-api-deploy");
    console.log("✓ CI/CD success: outputs, summary, metadata and idempotency key");
  });

  await withHarness({ status: "error", logs: "e2e failure detail" }, defaultEnv, (result) => {
    assert.equal(result.code, 1, result.stderr || result.stdout);
    assert.match(result.outputs, /^deployment-status=error$/m);
    assert.match(result.summary, /❌ failed/);
    assert.match(result.stdout, /e2e failure detail/);
    assert.match(result.stdout, /Notploy deployment failed/);
    console.log("✓ CI/CD failure: non-zero exit, log tail and summary");
  });

  await withHarness({ status: "queued" }, { ...defaultEnv, INPUT_WAIT: "false" }, (result) => {
    assert.equal(result.code, 0, result.stderr || result.stdout);
    assert.match(result.outputs, /^deployment-status=queued$/m);
    assert.match(result.outputs, /^deployment-accepted=true$/m);
    assert.equal(result.state.statusCalls, 0);
    console.log("✓ wait: false: accepted without polling");
  });

  await withHarness(
    { cicdUnavailable: true },
    {
      "INPUT_APPLICATION-ID": "app_1",
      INPUT_WAIT: "false",
      INPUT_TITLE: "e2e",
      INPUT_DESCRIPTION: "run",
    },
    (result) => {
      assert.equal(result.code, 0, result.stderr || result.stdout);
      assert.match(result.outputs, /^deployment-id=legacy_e2e$/m);
      assert.match(result.outputs, /^deployment-mode=legacy$/m);
      assert.match(result.outputs, /^deployment-url=https:\/\/legacy\.example\.com$/m);
      assert.match(result.stdout, /Falling back to the classic endpoints/);
      console.log("✓ legacy fallback: strict unavailable signal only");
    },
  );

  console.log("e2e: all scenarios passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
