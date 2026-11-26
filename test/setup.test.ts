import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AbError } from "../src/ab.js";
import {
  getSkillContent,
  installJcodeHooks,
  JCODE_SESSION_START_HOOK,
  resolveJcodeHome,
  upsertJcodeSessionStartHook,
} from "../src/setup.js";

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "agent-browser-axi-setup-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("resolveJcodeHome", () => {
  it("defaults to ~/.jcode when JCODE_HOME is unset", () => {
    expect(resolveJcodeHome({}, "/home/tester")).toBe(path.join("/home/tester", ".jcode"));
  });

  it("defaults to ~/.jcode when JCODE_HOME is blank", () => {
    expect(resolveJcodeHome({ JCODE_HOME: "   " }, "/home/tester")).toBe(
      path.join("/home/tester", ".jcode"),
    );
  });

  it("uses JCODE_HOME when set", () => {
    expect(resolveJcodeHome({ JCODE_HOME: "/tmp/custom-jcode" }, "/home/tester")).toBe(
      path.resolve("/tmp/custom-jcode"),
    );
  });

  it("expands leading ~/ in JCODE_HOME", () => {
    expect(resolveJcodeHome({ JCODE_HOME: "~/.custom-jcode" }, "/home/tester")).toBe(
      path.join("/home/tester", ".custom-jcode"),
    );
  });
});

describe("upsertJcodeSessionStartHook", () => {
  it("creates [hooks] section for a fresh empty file", () => {
    const result = upsertJcodeSessionStartHook("");
    expect(result.changed).toBe(true);
    expect(result.content).toBe(
      `[hooks]\nsession_start = "${JCODE_SESSION_START_HOOK}"\n`,
    );
  });

  it("appends [hooks] section while preserving unrelated sections and comments", () => {
    const input = `# User config
[provider]
default = "claude"

[display]
compact = true
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(true);
    expect(result.content).toBe(`${input}\n[hooks]\nsession_start = "${JCODE_SESSION_START_HOOK}"\n`);
  });

  it("inserts session_start inside existing [hooks] without clobbering sibling keys or following sections", () => {
    const input = `[provider]
default = "claude"

[hooks]
turn_end = "~/bin/jcode-turn-notify"
pre_tool = "~/bin/jcode-tool-policy"

[display]
compact = true
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(true);
    expect(result.content).toBe(`[provider]
default = "claude"

[hooks]
turn_end = "~/bin/jcode-turn-notify"
pre_tool = "~/bin/jcode-tool-policy"
session_start = "${JCODE_SESSION_START_HOOK}"

[display]
compact = true
`);
  });

  it("replaces an empty string session_start while preserving inline comments", () => {
    const input = `[hooks]
session_start = "" # observer
turn_end = "~/bin/jcode-turn-notify"
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(true);
    expect(result.content).toBe(`[hooks]
session_start = "${JCODE_SESSION_START_HOOK}" # observer
turn_end = "~/bin/jcode-turn-notify"
`);
  });

  it("promotes an existing string hook into an array without clobbering it", () => {
    const input = `[hooks]
session_start = "~/bin/jcode-event-log" # observer
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(true);
    expect(result.content).toBe(`[hooks]
session_start = ["~/bin/jcode-event-log", "${JCODE_SESSION_START_HOOK}"] # observer
`);
  });

  it("promotes an existing single-quoted literal string hook into an array", () => {
    const input = `[hooks]
session_start = '~/bin/jcode-event-log'
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(true);
    expect(result.content).toBe(`[hooks]
session_start = ["~/bin/jcode-event-log", "${JCODE_SESSION_START_HOOK}"]
`);
  });

  it("is idempotent when existing string hook already matches", () => {
    const input = `[hooks]
session_start = "${JCODE_SESSION_START_HOOK}"
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(false);
    expect(result.content).toBe(input);
  });

  it("appends to an existing single-line array hook", () => {
    const input = `[hooks]
session_start = ["~/bin/one", "~/bin/two"] # observers
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(true);
    expect(result.content).toBe(`[hooks]
session_start = ["~/bin/one", "~/bin/two", "${JCODE_SESSION_START_HOOK}"] # observers
`);
  });

  it("populates an existing empty array hook", () => {
    const input = `[hooks]
session_start = []
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(true);
    expect(result.content).toBe(`[hooks]
session_start = ["${JCODE_SESSION_START_HOOK}"]
`);
  });

  it("appends cleanly to an existing multi-line array hook with comments", () => {
    const input = `[hooks]
session_start = [
  "~/bin/one",
  "~/bin/two" # existing hook
]

[tools]
enabled = ["bash"]
`;
    const first = upsertJcodeSessionStartHook(input);
    expect(first.changed).toBe(true);
    expect(first.content).toBe(`[hooks]
session_start = [
  "~/bin/one",
  "~/bin/two", # existing hook
  "${JCODE_SESSION_START_HOOK}",
]

[tools]
enabled = ["bash"]
`);

    const second = upsertJcodeSessionStartHook(first.content);
    expect(second.changed).toBe(false);
    expect(second.content).toBe(first.content);
  });

  it("is idempotent when existing array hook already contains the command", () => {
    const input = `[hooks]
session_start = ["~/bin/one", "${JCODE_SESSION_START_HOOK}"]
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(false);
    expect(result.content).toBe(input);
  });

  it("ignores commented [hooks] headers and commented session_start keys", () => {
    const input = `# [hooks]
# session_start = "~/bin/old"

[provider]
default = "openai"

[hooks.custom]
enabled = true
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(true);
    expect(result.content).toBe(`${input}\n[hooks]\nsession_start = "${JCODE_SESSION_START_HOOK}"\n`);
  });

  it("preserves [hooks.subtable] sections after [hooks]", () => {
    const input = `[hooks]
turn_end = "~/bin/notify"

[hooks.extra]
foo = "bar"
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(true);
    expect(result.content).toBe(`[hooks]
turn_end = "~/bin/notify"
session_start = "${JCODE_SESSION_START_HOOK}"

[hooks.extra]
foo = "bar"
`);
  });

  it("preserves escaped quotes inside existing string hook", () => {
    const input = `[hooks]
session_start = "~/bin/log --msg \\"hi\\""
`;
    const result = upsertJcodeSessionStartHook(input);
    expect(result.changed).toBe(true);
    expect(result.content).toBe(`[hooks]
session_start = ["~/bin/log --msg \\"hi\\"", "${JCODE_SESSION_START_HOOK}"]
`);
  });

  it("throws VALIDATION_ERROR on invalid session_start value without corrupting config", () => {
    const input = `[hooks]
session_start = 123
`;
    expect(() => upsertJcodeSessionStartHook(input)).toThrow(AbError);
    try {
      upsertJcodeSessionStartHook(input);
    } catch (err) {
      expect((err as AbError).code).toBe("VALIDATION_ERROR");
    }
  });
});

describe("installJcodeHooks", () => {
  it("creates config.toml in a fresh JCODE_HOME and is idempotent on repeat runs", () => {
    const dir = path.join(createTempDir(), "nested-jcode-home");

    const first = installJcodeHooks({ jcodeHome: dir });
    expect(first).toEqual({
      target: "jcode",
      status: "installed",
      configPath: path.join(dir, "config.toml"),
      skillPath: path.join(dir, "skills", "agent-browser-axi", "SKILL.md"),
      hook: "session_start",
      command: JCODE_SESSION_START_HOOK,
    });
    expect(readFileSync(first.configPath, "utf8")).toBe(
      `[hooks]\nsession_start = "${JCODE_SESSION_START_HOOK}"\n`,
    );

    const second = installJcodeHooks({ jcodeHome: dir });
    expect(second.status).toBe("already_installed");
    expect(readFileSync(second.configPath, "utf8")).toBe(
      `[hooks]\nsession_start = "${JCODE_SESSION_START_HOOK}"\n`,
    );
  });

  it("preserves unrelated sections and existing hooks on disk", () => {
    const dir = createTempDir();
    const configPath = path.join(dir, "config.toml");
    writeFileSync(
      configPath,
      `[provider]
default = "claude"

[hooks]
session_start = "~/bin/existing"
turn_end = "~/bin/notify"

[display]
compact = true
`,
      "utf8",
    );

    const res = installJcodeHooks({ jcodeHome: dir });
    expect(res.status).toBe("installed");
    expect(readFileSync(configPath, "utf8")).toBe(`[provider]
default = "claude"

[hooks]
session_start = ["~/bin/existing", "${JCODE_SESSION_START_HOOK}"]
turn_end = "~/bin/notify"

[display]
compact = true
`);
  });
});

describe("getSkillContent", () => {
  it("matches skills/agent-browser-axi/SKILL.md and contains frontmatter", () => {
    const content = getSkillContent();
    const repoSkillPath = path.resolve(
      process.cwd(),
      "skills",
      "agent-browser-axi",
      "SKILL.md",
    );
    expect(content).toContain("name: agent-browser-axi");
    expect(content).toContain("description:");
    expect(content).toContain("agent-browser-axi --help");
    expect(content).toBe(readFileSync(repoSkillPath, "utf8"));
  });
});
