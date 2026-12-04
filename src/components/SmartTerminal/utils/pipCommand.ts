import { FileManagement, type FsNode } from "@/features/workspace/utils/File";
import type {
  PipPackageInfo,
  PipWorkerRequest,
} from "@/features/workspace/engine/pythonEngine";
import type { TerminalLine } from "../TerminalView";

export type ParsedPipCommand =
  | { kind: "lines"; lines: TerminalLine[] }
  | {
      kind: "worker";
      request: PipWorkerRequest;
      format?: "table" | "freeze";
      redirectPath?: string;
    };

const out = (text: string): TerminalLine => ({ kind: "stdout", text });
const err = (text: string): TerminalLine => ({ kind: "stderr", text });

const VALID_PKG_SPEC =
  /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\[[A-Za-z0-9,._-]+\])?(?:(?:==|>=|<=|~=|!=|>|<)[A-Za-z0-9.*+_!-]+)?$/;

const HIDDEN_RUNTIME_PKGS = new Set(["micropip"]);

function parseRequirementsContent(content: string): {
  packages: string[];
  invalid?: string;
} {
  const packages: string[] = [];
  for (const rawLine of content.split(/\r?\n/)) {
    const stripped = rawLine.replace(/#.*$/, "").trim();
    if (!stripped || stripped.startsWith("-")) continue;
    if (!VALID_PKG_SPEC.test(stripped)) {
      return { packages: [], invalid: stripped };
    }
    packages.push(stripped);
  }
  return { packages };
}

export function tryParsePipCommand(
  rawInput: string,
  tokens: string[],
  nodes: FsNode[],
): ParsedPipCommand | null {
  let args: string[] | null = null;
  if (tokens[0] === "pip" || tokens[0] === "pip3") {
    args = tokens.slice(1);
  } else if (
    (tokens[0] === "python" || tokens[0] === "python3") &&
    tokens[1] === "-m" &&
    tokens[2] === "pip"
  ) {
    args = tokens.slice(3);
  }

  if (!args) return null;

  // Handle optional shell redirection like: pip freeze > requirements.txt
  let redirectPath: string | undefined;
  const redirectIdx = args.indexOf(">");
  if (redirectIdx !== -1) {
    const target = args[redirectIdx + 1];
    if (!target || args.length > redirectIdx + 2) {
      return {
        kind: "lines",
        lines: [err("syntax error near unexpected token '>'")],
      };
    }
    redirectPath = target.replace(/^\/+/, "");
    args = args.slice(0, redirectIdx);
  } else if (rawInput.includes(">")) {
    const [left, right] = rawInput.split(">", 2);
    const target = right?.trim();
    if (target && !target.includes(" ")) {
      redirectPath = target.replace(/^\/+/, "");
      const leftTokens = left.trim().split(/\s+/);
      args =
        leftTokens[0] === "pip" || leftTokens[0] === "pip3"
          ? leftTokens.slice(1)
          : leftTokens.slice(3);
    }
  }

  const sub = args[0];
  if (!sub || sub === "help" || sub === "--help" || sub === "-h") {
    return {
      kind: "lines",
      lines: [
        out("Usage:"),
        out("  pip install <package> [...]"),
        out("  pip install -r requirements.txt"),
        out("  pip uninstall <package>"),
        out("  pip list"),
        out("  pip freeze [> requirements.txt]"),
      ],
    };
  }

  if (sub === "--version" || sub === "-V") {
    return {
      kind: "lines",
      lines: [out("pip 25.0 (micropip 0.11.1 / Python 3.14 wasm32)")],
    };
  }

  if (sub === "list") {
    return {
      kind: "worker",
      request: { action: "list" },
      format: "table",
      redirectPath,
    };
  }

  if (sub === "freeze") {
    return {
      kind: "worker",
      request: { action: "list" },
      format: "freeze",
      redirectPath,
    };
  }

  if (sub === "install") {
    const rest = args.slice(1);
    let upgrade = false;
    const packages: string[] = [];

    for (let i = 0; i < rest.length; i++) {
      const token = rest[i];
      if (token === "-U" || token === "--upgrade") {
        upgrade = true;
        continue;
      }
      if (token === "-q" || token === "--quiet") continue;
      if (token === "-r" || token === "--requirement") {
        const reqPath = rest[++i];
        if (!reqPath) {
          return {
            kind: "lines",
            lines: [err("ERROR: -r option requires 1 argument")],
          };
        }
        const file = FileManagement.findFileByPath(nodes, reqPath);
        if (!file) {
          return {
            kind: "lines",
            lines: [
              err(
                `ERROR: Could not open requirements file: [Errno 2] No such file or directory: '${reqPath}'`,
              ),
            ],
          };
        }
        const parsed = parseRequirementsContent(file.content ?? "");
        if (parsed.invalid) {
          return {
            kind: "lines",
            lines: [
              err(
                `ERROR: Invalid requirement: '${parsed.invalid}' (from ${reqPath})`,
              ),
            ],
          };
        }
        packages.push(...parsed.packages);
        continue;
      }
      if (token.startsWith("-")) {
        return {
          kind: "lines",
          lines: [err(`ERROR: Unsupported pip option: ${token}`)],
        };
      }
      if (!VALID_PKG_SPEC.test(token)) {
        return {
          kind: "lines",
          lines: [err(`ERROR: Invalid requirement: '${token}'`)],
        };
      }
      packages.push(token);
    }

    if (packages.length === 0) {
      return {
        kind: "lines",
        lines: [
          err("ERROR: You must give at least one requirement to install"),
        ],
      };
    }

    return {
      kind: "worker",
      request: { action: "install", packages, upgrade },
    };
  }

  if (sub === "uninstall") {
    const packages = args
      .slice(1)
      .filter((t) => t !== "-y" && t !== "--yes");
    if (packages.length === 0) {
      return {
        kind: "lines",
        lines: [
          err("ERROR: You must give at least one requirement to uninstall"),
        ],
      };
    }
    return {
      kind: "worker",
      request: { action: "uninstall", packages },
    };
  }

  return {
    kind: "lines",
    lines: [err(`ERROR: unknown command "${sub}"`)],
  };
}

export function formatPipTable(packages: PipPackageInfo[]): TerminalLine[] {
  const visible = packages.filter(
    (p) => !HIDDEN_RUNTIME_PKGS.has(p.name.toLowerCase()),
  );
  const nameWidth = Math.max(
    "Package".length,
    ...visible.map((p) => p.name.length),
  );
  const verWidth = Math.max(
    "Version".length,
    ...visible.map((p) => p.version.length),
  );
  const header = `${"Package".padEnd(nameWidth)}  Version`;
  const divider = `${"-".repeat(nameWidth)}  ${"-".repeat(verWidth)}`;
  const rows = visible.map((p) => `${p.name.padEnd(nameWidth)}  ${p.version}`);
  return [out(header), out(divider), ...rows.map(out)];
}

export function formatPipFreeze(packages: PipPackageInfo[]): string[] {
  return packages
    .filter((p) => !HIDDEN_RUNTIME_PKGS.has(p.name.toLowerCase()))
    .map((p) => `${p.name}==${p.version}`);
}
