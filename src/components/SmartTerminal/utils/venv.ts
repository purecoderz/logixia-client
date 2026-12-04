import type { TerminalLine } from "../TerminalView";

export interface VenvState {
  environments: string[];
  active: string | null;
}

export const INITIAL_VENV_STATE: VenvState = {
  environments: [],
  active: null,
};

export interface VenvCommandResult {
  nextState: VenvState;
  lines: TerminalLine[];
}

const VALID_VENV_NAME = /^\.?[A-Za-z0-9][A-Za-z0-9_-]*$/;

const out = (text: string): TerminalLine => ({ kind: "stdout", text });
const err = (text: string): TerminalLine => ({ kind: "stderr", text });
const sys = (text: string): TerminalLine => ({ kind: "system", text });

function extractActivateTarget(rawPath: string): string | null {
  const normalized = rawPath.replace(/\\/g, "/").replace(/^\.\//, "");
  const unixMatch = normalized.match(/^([^/]+)\/bin\/activate$/);
  if (unixMatch) return unixMatch[1];
  const winMatch = normalized.match(/^([^/]+)\/Scripts\/activate(?:\.bat|\.ps1)?$/i);
  if (winMatch) return winMatch[1];
  return null;
}

export function formatPromptPrefix(venv: VenvState): string | null {
  return venv.active ? `(${venv.active})` : null;
}

export function tryHandleVenvCommand(
  tokens: string[],
  state: VenvState,
): VenvCommandResult | null {
  if (tokens.length === 0) return null;
  const [cmd, ...rest] = tokens;

  // 1. python -m venv <name> / python3 -m venv <name>
  if ((cmd === "python" || cmd === "python3") && rest[0] === "-m" && rest[1] === "venv") {
    const target = rest[2];
    if (!target) {
      return {
        nextState: state,
        lines: [err("usage: python -m venv <env_name>")],
      };
    }
    if (!VALID_VENV_NAME.test(target) || target === "." || target === "..") {
      return {
        nextState: state,
        lines: [
          err(
            `venv: invalid environment name '${target}'. Try 'venv' or '.venv'.`,
          ),
        ],
      };
    }
    const exists = state.environments.includes(target);
    const nextState: VenvState = exists
      ? state
      : { ...state, environments: [...state.environments, target] };
    return {
      nextState,
      lines: [
        out(`Created virtual environment '${target}'.`),
        sys(`Activate it with: source ${target}/bin/activate`),
      ],
    };
  }

  // 2. source <env>/bin/activate OR . <env>/bin/activate
  if (cmd === "source" || cmd === ".") {
    const pathArg = rest[0];
    if (!pathArg) {
      return {
        nextState: state,
        lines: [err(`${cmd}: filename argument required`)],
      };
    }
    const envName = extractActivateTarget(pathArg);
    if (!envName) {
      return {
        nextState: state,
        lines: [err(`${cmd}: ${pathArg}: No such file or directory`)],
      };
    }
    if (!state.environments.includes(envName)) {
      return {
        nextState: state,
        lines: [
          err(
            `${cmd}: ${pathArg}: No such file or directory (create it first with: python -m venv ${envName})`,
          ),
        ],
      };
    }
    return {
      nextState: { ...state, active: envName },
      lines: [],
    };
  }

  // 3. Direct Windows/Unix activation path: .venv\Scripts\activate or ./venv/bin/activate
  const directEnv = extractActivateTarget(cmd);
  if (directEnv) {
    if (!state.environments.includes(directEnv)) {
      return {
        nextState: state,
        lines: [
          err(
            `${cmd}: No such virtual environment (create it first with: python -m venv ${directEnv})`,
          ),
        ],
      };
    }
    return {
      nextState: { ...state, active: directEnv },
      lines: [],
    };
  }

  // 4. deactivate
  if (cmd === "deactivate") {
    if (!state.active) {
      return {
        nextState: state,
        lines: [err("deactivate: no virtual environment is active")],
      };
    }
    return {
      nextState: { ...state, active: null },
      lines: [],
    };
  }

  // 5. which python / which pip
  if (cmd === "which") {
    const bin = rest[0];
    if (!bin) {
      return { nextState: state, lines: [err("usage: which <program>")] };
    }
    if (["python", "python3", "pip", "pip3"].includes(bin)) {
      const location = state.active
        ? `/project/${state.active}/bin/${bin}`
        : `/usr/local/bin/${bin}`;
      return { nextState: state, lines: [out(location)] };
    }
    return { nextState: state, lines: [err(`${bin} not found`)] };
  }

  return null;
}
