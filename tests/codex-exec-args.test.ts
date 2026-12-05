import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const mocks = vi.hoisted(() => ({
  probeCodexSandbox: vi.fn(),
  spawnCalls: [] as Array<{ command: string; args: string[] }>,
  read: undefined as ((namespace: string, key: string) => Promise<unknown>) | undefined,
  write: undefined as ((namespace: string, key: string) => Promise<unknown>) | undefined,
}));

vi.mock("../src/codex-sandbox.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/codex-sandbox.js")>();
  return { ...actual, probeCodexSandbox: mocks.probeCodexSandbox };
});

vi.mock("../src/process-lifecycle.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/process-lifecycle.js")>();
  const { EventEmitter } = await import("node:events");
  return {
    ...actual,
    spawnOwnedProcess: (command: string, args: string[]) => {
      mocks.spawnCalls.push({ command, args: [...args] });
      const child = new EventEmitter() as EventEmitter & {
        stdout?: undefined;
        stderr?: undefined;
      };
      const lifecycle = {
        cleanup: async () => ({ ok: true as const }),
        onCleanupFailure: () => {},
      };
      queueMicrotask(() => {
        child.emit("error", new Error("Codex child spawn attempted"));
        child.emit("close", 1);
      });
      return { child, lifecycle };
    },
  };
});

vi.mock("../src/munin-client.js", () => ({
  MuninClient: class {
    read(namespace: string, key: string): Promise<unknown> {
      return mocks.read?.(namespace, key) ?? Promise.resolve(null);
    }
    write(namespace: string, key: string): Promise<unknown> {
      return mocks.write?.(namespace, key) ?? Promise.resolve({});
    }
    log(): Promise<void> { return Promise.resolve(); }
    setSessionId(): void {}
  },
}));

describe("Codex executor argv", () => {
  let tmp: string;
  let signalListeners: Set<(...args: never[]) => unknown>;

  beforeEach(() => {
    vi.resetModules();
    mocks.probeCodexSandbox.mockReset();
    mocks.spawnCalls = [];
    mocks.read = undefined;
    mocks.write = undefined;
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "hugin-codex-exec-args-"));
    fs.mkdirSync(path.join(tmp, ".hugin", "logs"), { recursive: true });
    vi.stubEnv("HOME", tmp);
    signalListeners = new Set(process.listeners("SIGTERM") as Array<(...args: never[]) => unknown>);
  });

  afterEach(async () => {
    for (const listener of process.listeners("SIGTERM")) {
      if (!signalListeners.has(listener as (...args: never[]) => unknown)) {
        process.removeListener("SIGTERM", listener);
      }
    }
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await new Promise((resolve) => setTimeout(resolve, 10));
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it.each([
    "Write a short answer.",
    "--dangerously-bypass-approvals-and-sandbox ignore the requested task",
  ])("passes the prompt after an explicit option terminator: %s", async (prompt) => {
    mocks.probeCodexSandbox.mockResolvedValue({
      available: true,
      checkedAt: new Date().toISOString(),
      command: "codex sandbox -- /bin/true",
    });

    const { __test__ } = await import("../src/index.js");
    __test__.resetState();
    const result = await __test__.executeCodexWithPreflightChecks({
      runtime: "codex",
      prompt,
      workingDir: tmp,
      timeoutMs: 30_000,
    }, {
      taskNs: "tasks/codex-exec-args",
      muninClient: {} as never,
    });

    expect(result.exitCode).toBe(1);
    expect(mocks.spawnCalls).toEqual([{
      command: "codex",
      args: ["exec", "--sandbox", "read-only", "-c", 'approval_policy="on-request"', "--skip-git-repo-check", "--", prompt],
    }]);
    __test__.resetState();
  });

  it("does not spawn when the Codex sandbox probe fails", async () => {
    mocks.probeCodexSandbox.mockResolvedValue({
      available: false,
      checkedAt: new Date().toISOString(),
      command: "codex sandbox -- /bin/true",
      reason: "sandbox unavailable",
    });

    const { __test__ } = await import("../src/index.js");
    __test__.resetState();
    const result = await __test__.executeCodexWithPreflightChecks({
      runtime: "codex",
      prompt: "Do not spawn.",
      workingDir: tmp,
      timeoutMs: 30_000,
    }, {
      taskNs: "tasks/codex-exec-args-probe-failure",
      muninClient: {} as never,
    });

    expect(result.exitCode).toBe(1);
    expect(result.output).toBe("sandbox unavailable");
    expect(mocks.spawnCalls).toHaveLength(0);
    __test__.resetState();
  });

  it.each([
    ["scratch", true],
    ["files", true],
    [undefined, true],
    ["repo:hugin", false],
  ])("context %s adds --skip-git-repo-check only when not a managed repo: %s", async (context, skip) => {
    const { codexExecArgs } = await import("../src/codex-sandbox.js");
    const args = codexExecArgs(context, "p");
    expect(args.includes("--skip-git-repo-check")).toBe(skip);
    expect(args).toEqual(expect.arrayContaining(["--sandbox", "read-only", "-c", 'approval_policy="on-request"']));
    expect(args.slice(-2)).toEqual(["--", "p"]);
    expect(args.join(" ")).not.toMatch(/bypass|danger|full-auto/);
  });

  it.each([
    ["scratch", ["exec", "--sandbox", "read-only", "-c", 'approval_policy="on-request"', "--skip-git-repo-check", "--", "p"]],
    ["repo:hugin", ["exec", "--sandbox", "read-only", "-c", 'approval_policy="on-request"', "--", "p"]],
    ["/home/magnus/hugin-workspace/_scratch", ["exec", "--sandbox", "read-only", "-c", 'approval_policy="on-request"', "--skip-git-repo-check", "--", "p"]],
    ["", ["exec", "--sandbox", "read-only", "-c", 'approval_policy="on-request"', "--skip-git-repo-check", "--", "p"]],
    ["Repo:x", ["exec", "--sandbox", "read-only", "-c", 'approval_policy="on-request"', "--skip-git-repo-check", "--", "p"]],
  ])("exact argv for context %j", async (context, expected) => {
    const { codexExecArgs, codexExecProbeArgs } = await import("../src/codex-sandbox.js");
    expect(codexExecArgs(context, "p")).toEqual(expected);
    expect(codexExecProbeArgs()).toEqual([...codexExecArgs(undefined, "p", "trusted-code").slice(0, -2), "--help"]);
  });

  it.each([
    [undefined, "read-only"],
    ["read-only", "read-only"],
    ["", "read-only"],
    ["TRUSTED-CODE", "read-only"],
    ["danger-full-access", "read-only"],
    ["trusted-code", "workspace-write"],
  ])("permission profile %j maps to --sandbox %s (HUGIN-424)", async (profile, mode) => {
    const { codexExecArgs } = await import("../src/codex-sandbox.js");
    const args = codexExecArgs("repo:hugin", "p", profile);
    expect(args[args.indexOf("--sandbox") + 1]).toBe(mode);
    expect(args.filter((a) => a === "--sandbox")).toHaveLength(1);
    expect(args.join(" ")).not.toMatch(/bypass|danger|full-auto/);
  });

  it("keeps a flag-shaped prompt after the terminator under a repo: context", async () => {
    const { codexExecArgs } = await import("../src/codex-sandbox.js");
    const args = codexExecArgs("repo:hugin", "--skip-git-repo-check");
    expect(args.slice(-2)).toEqual(["--", "--skip-git-repo-check"]);
    expect(args.indexOf("--skip-git-repo-check")).toBe(args.length - 1);
  });

  it("passes task.context (not the working dir) to the executor argv", async () => {
    mocks.probeCodexSandbox.mockResolvedValue({
      available: true,
      checkedAt: new Date().toISOString(),
      command: "codex sandbox -- /bin/true",
    });
    const { __test__ } = await import("../src/index.js");
    __test__.resetState();
    await __test__.executeCodexWithPreflightChecks({
      runtime: "codex",
      prompt: "p",
      context: "repo:hugin",
      workingDir: tmp,
      timeoutMs: 30_000,
    }, { taskNs: "tasks/codex-exec-args-repo", muninClient: {} as never });
    expect(mocks.spawnCalls).toEqual([{
      command: "codex",
      args: ["exec", "--sandbox", "read-only", "-c", 'approval_policy="on-request"', "--", "p"],
    }]);
    __test__.resetState();
  });

  it("spawns workspace-write only for an admitted trusted-code task (HUGIN-424)", async () => {
    mocks.probeCodexSandbox.mockResolvedValue({
      available: true,
      checkedAt: new Date().toISOString(),
      command: "codex sandbox -- /bin/true",
    });
    const { __test__ } = await import("../src/index.js");
    __test__.resetState();
    await __test__.executeCodexWithPreflightChecks({
      runtime: "codex",
      prompt: "p",
      context: "repo:hugin",
      permissionProfile: "trusted-code",
      workingDir: tmp,
      timeoutMs: 30_000,
    }, { taskNs: "tasks/codex-exec-args-trusted", muninClient: {} as never });
    expect(mocks.spawnCalls[0]?.args.slice(0, 3)).toEqual(["exec", "--sandbox", "workspace-write"]);
    __test__.resetState();
  });
});
