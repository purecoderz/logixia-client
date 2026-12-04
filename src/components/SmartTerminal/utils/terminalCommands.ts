import { FileManagement, type FsNode } from "@/features/workspace/utils/File";
import type { TerminalLine } from "../TerminalView";
import { tryParsePipCommand, type ParsedPipCommand } from "./pipCommand";
import { tryHandleVenvCommand, type VenvState } from "./venv";

export type CommandAction =
  | { type: "lines"; lines: TerminalLine[] }
  | { type: "clear" }
  | { type: "run"; path: string }
  | { type: "venv"; nextState: VenvState; lines: TerminalLine[] }
  | { type: "pip"; command: Extract<ParsedPipCommand, { kind: "worker" }> }
  | { type: "touch"; path: string; lines: TerminalLine[] };

export const COMMAND_NAMES = [
  "help",
  "clear",
  "pwd",
  "ls",
  "cat",
  "touch",
  "python",
  "python3",
  "pip",
  "pip3",
  "source",
  "deactivate",
  "which",
] as const;

const out = (text: string): TerminalLine => ({ kind: "stdout", text });
const err = (text: string): TerminalLine => ({ kind: "stderr", text });

const SAFE_TOUCH_PATH =
  /^(?:[A-Za-z0-9_-]+\/)*(?:[A-Za-z0-9][A-Za-z0-9._-]*|\.[A-Za-z0-9][A-Za-z0-9._-]*)$/;

export function dispatchTerminalCommand(
  rawInput: string,
  nodes: FsNode[],
  venv: VenvState,
): CommandAction {
  const tokens = rawInput.trim().split(/\s+/).filter(Boolean);
  const [name, ...args] = tokens;

  const venvResult = tryHandleVenvCommand(tokens, venv);
  if (venvResult) {
    return {
      type: "venv",
      nextState: venvResult.nextState,
      lines: venvResult.lines,
    };
  }

  const pipResult = tryParsePipCommand(rawInput, tokens, nodes);
  if (pipResult) {
    if (pipResult.kind === "lines") {
      return { type: "lines", lines: pipResult.lines };
    }
    return { type: "pip", command: pipResult };
  }

  switch (name) {
    case "help":
      return {
        type: "lines",
        lines: [
          out("Available commands:"),
          out("  python <file>                  Run a Python script"),
          out("  python -m venv <name>          Create a virtual environment"),
          out("  source <name>/bin/activate     Activate a virtual environment"),
          out("  deactivate                     Exit active virtual environment"),
          out("  pip install <pkg>              Install package(s) from PyPI"),
          out("  pip install -r requirements.txt"),
          out("  pip list | pip freeze [> file] List installed packages"),
          out("  pip uninstall <pkg>            Remove a package"),
          out("  ls [path], cat <file>, touch <file>, pwd, which, clear"),
        ],
      };

    case "clear":
      return { type: "clear" };

    case "pwd":
      return { type: "lines", lines: [out("/project")] };

    case "ls": {
      const [path] = args;
      let parentId: string | null = null;
      if (path) {
        const folder = FileManagement.findByPath(nodes, path);
        if (!folder) {
          return {
            type: "lines",
            lines: [err(`ls: ${path}: No such file or directory`)],
          };
        }
        if (folder.type === "file") {
          return { type: "lines", lines: [out(folder.name)] };
        }
        parentId = folder.id;
      }
      const entries = nodes
        .filter((n) => n.parentId === parentId)
        .map((n) => (n.type === "folder" ? `${n.name}/` : n.name));
      if (parentId === null) {
        for (const envName of venv.environments) {
          const label = `${envName}/`;
          if (!entries.includes(label)) entries.push(label);
        }
      }
      if (entries.length === 0) return { type: "lines", lines: [] };
      return { type: "lines", lines: [out(entries.join("  "))] };
    }

    case "cat": {
      const [path] = args;
      if (!path) {
        return { type: "lines", lines: [err("cat: missing file name")] };
      }
      const file = FileManagement.findByPath(nodes, path);
      if (!file) {
        return {
          type: "lines",
          lines: [err(`cat: ${path}: No such file or directory`)],
        };
      }
      if (file.type === "folder") {
        return {
          type: "lines",
          lines: [err(`cat: ${path}: Is a directory`)],
        };
      }
      return {
        type: "lines",
        lines: (file.content ?? "").split("\n").map(out),
      };
    }

    case "touch": {
      const [rawPath] = args;
      if (!rawPath) {
        return { type: "lines", lines: [err("touch: missing file operand")] };
      }
      const clean = rawPath.replace(/^\/+|\/+$/g, "");
      if (!SAFE_TOUCH_PATH.test(clean) || clean.includes("..")) {
        return {
          type: "lines",
          lines: [err(`touch: invalid file path '${rawPath}'`)],
        };
      }
      const existing = FileManagement.findByPath(nodes, clean);
      if (existing?.type === "folder") {
        return {
          type: "lines",
          lines: [err(`touch: ${clean}: Is a directory`)],
        };
      }
      if (existing) return { type: "lines", lines: [] };
      return { type: "touch", path: clean, lines: [] };
    }

    case "python":
    case "python3": {
      const [path] = args;
      if (!path) {
        return { type: "lines", lines: [err(`${name}: missing file name`)] };
      }
      const file = FileManagement.findByPath(nodes, path);
      if (!file) {
        return {
          type: "lines",
          lines: [err(`${name}: can't open file '${path}': No such file`)],
        };
      }
      if (file.type === "folder") {
        return {
          type: "lines",
          lines: [err(`${name}: '${path}' is a directory`)],
        };
      }
      return { type: "run", path };
    }

    default:
      return {
        type: "lines",
        lines: [err(`${name}: command not found`)],
      };
  }
}
