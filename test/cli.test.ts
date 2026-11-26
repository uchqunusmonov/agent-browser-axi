import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { JCODE_SESSION_START_HOOK } from "../src/setup.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "agent-browser-axi-cli-"));
  tempDirs.push(dir);
  return dir;
}

async function runCli(argv: string[], envOverrides: Record<string, string> = {}) {
  const prevEnv: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(envOverrides)) {
    prevEnv[k] = process.env[k];
    process.env[k] = v;
  }

  let stdout = "";
  const writeSpy = vi.spyOn(process.stdout, "write").mockImplementation(((chunk: string | Uint8Array) => {
    stdout += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    return true;
  }) as typeof process.stdout.write);

  const prevExitCode = process.exitCode;
  process.exitCode = undefined;

  try {
    await main(argv);
    return { stdout, exitCode: process.exitCode ?? 0 };
  } finally {
    writeSpy.mockRestore();
    process.exitCode = prevExitCode;
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("CLI Jcode support", () => {
  it("lists setup hooks and --skill in --help output", async () => {
    const res = await runCli(["--help"]);
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("setup hooks");
    expect(res.stdout).toContain("--skill");
  });

  it("shows dedicated setup help for setup --help and setup hooks --help", async () => {
    const res1 = await runCli(["setup", "--help"]);
    expect(res1.exitCode).toBe(0);
    expect(res1.stdout).toContain("usage: agent-browser-axi setup <subcommand>");
    expect(res1.stdout).toContain("$JCODE_HOME/config.toml");

    const res2 = await runCli(["setup", "hooks", "--help"]);
    expect(res2.exitCode).toBe(0);
    expect(res2.stdout).toBe(res1.stdout);
  });

  it("prints skill instructions with --skill", async () => {
    const res = await runCli(["--skill"]);
    expect(res.exitCode).toBe(0);
    expect(res.stdout).toContain("name: agent-browser-axi");
    expect(res.stdout).toContain("agent-browser-axi open <url>");
  });

  it("installs Jcode session_start hook via setup hooks and reports idempotency", async () => {
    const jcodeHome = createTempDir();
    const configPath = path.join(jcodeHome, "config.toml");

    const first = await runCli(["setup", "hooks"], { JCODE_HOME: jcodeHome });
    expect(first.exitCode).toBe(0);
    expect(first.stdout).toContain("target: jcode");
    expect(first.stdout).toContain("status: installed");
    expect(first.stdout).toContain(`config: ${configPath}`);
    expect(first.stdout).toContain("hook: session_start");
    expect(first.stdout).toContain(`command: ${JCODE_SESSION_START_HOOK}`);
    expect(first.stdout).toContain("help[2]:");
    expect(first.stdout).toContain("agent-browser-axi --skill");
    expect(readFileSync(configPath, "utf8")).toBe(
      `[hooks]\nsession_start = "${JCODE_SESSION_START_HOOK}"\n`,
    );

    const second = await runCli(["setup", "hooks"], { JCODE_HOME: jcodeHome });
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toContain("status: already_installed");
    expect(readFileSync(configPath, "utf8")).toBe(
      `[hooks]\nsession_start = "${JCODE_SESSION_START_HOOK}"\n`,
    );
  });

  it("returns VALIDATION_ERROR for missing or unknown setup subcommands", async () => {
    const missing = await runCli(["setup"]);
    expect(missing.exitCode).toBe(1);
    expect(missing.stdout).toContain("VALIDATION_ERROR");
    expect(missing.stdout).toContain("agent-browser-axi setup hooks");

    const unknown = await runCli(["setup", "bogus"]);
    expect(unknown.exitCode).toBe(1);
    expect(unknown.stdout).toContain("VALIDATION_ERROR");
    expect(unknown.stdout).toContain("Unknown setup subcommand: bogus");

    const extra = await runCli(["setup", "hooks", "--unknown"]);
    expect(extra.exitCode).toBe(1);
    expect(extra.stdout).toContain("VALIDATION_ERROR");
  });
});
