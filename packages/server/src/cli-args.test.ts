
import { describe, it, expect } from "vitest";
import { parseArgs, KNOWN_FLAGS, HELP } from "./cli-args.js";

describe("parseArgs", () => {
  it("defaults to serve when no command is given", () => {
    expect(parseArgs([]).command).toBe("serve");
    expect(parseArgs(["--port", "1234"]).command).toBe("serve");
  });

  it("reads the command from the first positional argument", () => {
    expect(parseArgs(["doctor"]).command).toBe("doctor");
    expect(parseArgs(["token"]).command).toBe("token");
  });

  it("parses a flag with a value", () => {
    const { flags } = parseArgs(["serve", "--port", "4800"]);
    expect(flags["port"]).toBe("4800");
  });

  it("treats a valueless flag as boolean true", () => {
    const { flags } = parseArgs(["serve", "--quiet"]);
    expect(flags["quiet"]).toBe(true);
  });

  it("does not let a flag swallow the next flag as its value", () => {
    const { flags } = parseArgs(["serve", "--quiet", "--port", "4800"]);
    expect(flags["quiet"]).toBe(true);
    expect(flags["port"]).toBe("4800");
  });

  it("parses several flags at once", () => {
    const { flags } = parseArgs([
      "serve",
      "--port", "4800",
      "--workspace", "/tmp/repo",
      "--agent", "none",
      "--no-verify",
    ]);
    expect(flags).toMatchObject({
      port: "4800",
      workspace: "/tmp/repo",
      agent: "none",
      "no-verify": true,
    });
  });
});

describe("unknown flags", () => {
  it("reports an unrecognised flag instead of ignoring it", () => {
    const { unknown } = parseArgs(["serve", "--bogus"]);
    expect(unknown).toEqual(["bogus"]);
  });

  it("reports every unrecognised flag, not just the first", () => {
    const { unknown } = parseArgs(["serve", "--one", "--two", "--three"]);
    expect(unknown).toEqual(["one", "two", "three"]);
  });

  it("reports an unknown flag even when it is given a value", () => {
    const { unknown, flags } = parseArgs(["serve", "--tokenn", "abc"]);
    expect(unknown).toEqual(["tokenn"]);
    expect(flags["tokenn"]).toBe("abc");
  });

  it("accepts every documented flag", () => {
    for (const flag of KNOWN_FLAGS) {
      const { unknown } = parseArgs(["serve", `--${flag}`, "x"]);
      expect(unknown, `--${flag} should be known`).toEqual([]);
    }
  });

  it("specifically accepts --token, which is the one that was silently dropped", () => {
    expect(KNOWN_FLAGS.has("token")).toBe(true);
    const { unknown, flags } = parseArgs(["serve", "--token", "hunter2"]);
    expect(unknown).toEqual([]);
    expect(flags["token"]).toBe("hunter2");
  });
});

describe("help text", () => {
  it("documents every flag the parser accepts", () => {
    for (const flag of KNOWN_FLAGS) {
      expect(HELP, `help should mention --${flag}`).toContain(`--${flag}`);
    }
  });

  it("says that unknown flags are refused", () => {
    expect(HELP).toMatch(/[Uu]nknown flags are an error/);
  });
});
