import { useEffect, useRef, useState } from "react";
import type { TerminalLine } from "../TerminalView";
import { dispatchTerminalCommand } from "../utils/terminalCommands";
import { completeInput } from "../utils/autoTerminalComplete";
import {
  formatPipFreeze,
  formatPipTable,
  type ParsedPipCommand,
} from "../utils/pipCommand";
import {
  formatPromptPrefix,
  INITIAL_VENV_STATE,
  type VenvState,
} from "../utils/venv";
import { FileManagement, type FsNode } from "@/features/workspace/utils/File";
import { createPythonEngine } from "@/features/workspace/engine/pythonEngine";
import {
  PYTHON_EXECUTION_LIMITS,
  pythonLimitMessage,
} from "@/features/workspace/engine/executionLimits";
import {
  collectFiles,
  collectFolders,
} from "@/features/workspace/utils/exportProject";

export function useTerminal(
  nodes: FsNode[],
  setNodes: React.Dispatch<React.SetStateAction<FsNode[]>>,
  onFsChanges?: (
    changes?: { path: string; content: string }[],
    deleted?: string[],
    addedFolders?: string[],
    deletedFolders?: string[],
  ) => void,
) {
  const onFsChangesRef = useRef(onFsChanges);
  onFsChangesRef.current = onFsChanges;
  const [lines, setLines] = useState<TerminalLine[]>([
    { kind: "system", text: "Python 3.12 ready" },
  ]);
  const [input, setInput] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const [pointer, setPointer] = useState(0);

  const [isRunning, setIsRunning] = useState(false);
  const [ready, setReady] = useState(false);
  const [venv, setVenv] = useState<VenvState>(INITIAL_VENV_STATE);
  const engineRef = useRef<ReturnType<typeof createPythonEngine> | null>(null);
  const pendingRef = useRef<string | null>(null);
  const pendingPipRef = useRef<
    Extract<ParsedPipCommand, { kind: "worker" }> | null
  >(null);
  const installedPipSpecsRef = useRef<Set<string>>(new Set());
  const reloadingRef = useRef(false);
  const runTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const outputBytesRef = useRef(0);
  const [prompt, setPrompt] = useState<string | null>(null);
  const nodesRef = useRef(nodes);

  nodesRef.current = nodes;
  const promptPrefix = formatPromptPrefix(venv);
  const formatEcho = (cmdText: string): TerminalLine => ({
    kind: "command",
    text: promptPrefix ? `${promptPrefix} $ ${cmdText}` : cmdText,
  });

  const push = (line: TerminalLine) => setLines((prev) => [...prev, line]);

  const clearRunTimer = () => {
    if (runTimerRef.current === null) return;
    clearTimeout(runTimerRef.current);
    runTimerRef.current = null;
  };

  const armRunTimer = (ms: number = PYTHON_EXECUTION_LIMITS.timeoutMs) => {
    clearRunTimer();
    runTimerRef.current = setTimeout(() => {
      terminateExecution(pythonLimitMessage.timeout, "stderr");
    }, ms);
  };

  const beginExecution = () => {
    outputBytesRef.current = 0;
    armRunTimer();
  };

  // apply files and folders created, modified, or deleted by Python back into the Explorer tree
  const applyChanges = (
    changes?: { path: string; content: string }[],
    deleted?: string[],
    addedFolders?: string[],
    deletedFolders?: string[],
  ) => {
    if (
      !changes?.length &&
      !deleted?.length &&
      !addedFolders?.length &&
      !deletedFolders?.length
    )
      return;

    const sortedFolders = [...(addedFolders ?? [])].sort(
      (a, b) => a.split("/").length - b.split("/").length,
    );

    setNodes((prev) => {
      let next = sortedFolders.reduce(
        (acc, folder) => FileManagement.ensureFolderPath(acc, folder),
        prev,
      );
      next = (changes ?? []).reduce(
        (acc, f) => FileManagement.upsertByPath(acc, f.path, f.content),
        next,
      );
      next = (deleted ?? []).reduce(
        (acc, p) => FileManagement.removeByPath(acc, p),
        next,
      );
      next = (deletedFolders ?? []).reduce(
        (acc, p) => FileManagement.removeByPath(acc, p),
        next,
      );
      return next;
    });
    onFsChangesRef.current?.(changes, deleted, sortedFolders, deletedFolders);
  };

  const submit = () => {
    if (prompt !== null) {
      push({ kind: "stdout", text: prompt + input });
      engineRef.current?.sendInput(input);
      armRunTimer();
      setPrompt(null);
      setInput("");
      return;
    }

    const text = input.trim();
    setInput("");
    if (!text) return;

    setHistory((prev) =>
      prev[prev.length - 1] === text ? prev : [...prev, text],
    );
    setPointer(history.length + 1);

    const echo = formatEcho(text);
    const action = dispatchTerminalCommand(text, nodes, venv);

    switch (action.type) {
      case "clear":
        setLines([]);
        return;

      case "venv":
        setVenv(action.nextState);
        setLines((prev) => [...prev, echo, ...action.lines]);
        return;

      case "touch":
        setLines((prev) => [...prev, echo, ...action.lines]);
        applyChanges([{ path: action.path, content: "" }]);
        return;

      case "run":
        setLines((prev) => [...prev, echo]);
        runCode(action.path);
        return;

      case "pip":
        setLines((prev) => [...prev, echo]);
        runPip(action.command);
        return;

      case "lines":
        setLines((prev) => [...prev, echo, ...action.lines]);
        return;
    }
  };

  const navigate = (direction: "up" | "down") => {
    if (history.length === 0) return;
    const next = Math.min(
      history.length,
      Math.max(0, pointer + (direction === "up" ? -1 : 1)),
    );
    setPointer(next);
    setInput(next === history.length ? "" : history[next]);
  };

  function startEngine() {
    setReady(false);
    engineRef.current = createPythonEngine((event) => {
      switch (event.type) {
        case "ready":
          setReady(true);
          if (reloadingRef.current) {
            reloadingRef.current = false;
            push({ kind: "system", text: "Python runtime reloaded" });
          }
          if (
            installedPipSpecsRef.current.size > 0 &&
            pendingPipRef.current?.request.action !== "install"
          ) {
            engineRef.current?.pip({
              action: "install",
              packages: [...installedPipSpecsRef.current],
            });
          }
          if (pendingPipRef.current !== null) {
            armRunTimer(60_000);
            engineRef.current?.pip(pendingPipRef.current.request);
          } else if (pendingRef.current !== null) {
            beginExecution();
            engineRef.current?.run(
              collectFiles(nodesRef.current),
              pendingRef.current,
              collectFolders(nodesRef.current),
            );
            pendingRef.current = null;
          }
          break;
        case "stdout":
          outputBytesRef.current += new TextEncoder().encode(event.text).length;
          if (
            outputBytesRef.current > PYTHON_EXECUTION_LIMITS.maxOutputBytes
          ) {
            terminateExecution(pythonLimitMessage.output, "stderr");
            break;
          }
          push({ kind: "stdout", text: event.text });
          break;
        case "package-loading":
          // Give package downloads up to 60s before resetting to the 10s execution limit
          armRunTimer(60_000);
          push({ kind: "system", text: event.text });
          break;
        case "package-loaded":
          armRunTimer();
          break;
        case "input-request":
          clearRunTimer();
          setPrompt(event.prompt);
          break;
        case "pip-done": {
          clearRunTimer();
          const activePip = pendingPipRef.current;
          pendingPipRef.current = null;
          setIsRunning(false);

          // Ignore silent background restores after worker restart
          if (!activePip) break;

          if (
            event.action === "install" &&
            activePip.request.action === "install"
          ) {
            for (const spec of activePip.request.packages) {
              installedPipSpecsRef.current.add(spec);
            }
            if (event.message) push({ kind: "stdout", text: event.message });
          } else if (
            event.action === "uninstall" &&
            activePip.request.action === "uninstall"
          ) {
            const removed = new Set(
              activePip.request.packages.map((p) => p.toLowerCase()),
            );
            for (const spec of [...installedPipSpecsRef.current]) {
              const base = spec.split(/[<>=!~]/)[0].trim().toLowerCase();
              if (removed.has(base)) installedPipSpecsRef.current.delete(spec);
            }
            if (event.message) push({ kind: "stdout", text: event.message });
          } else if (event.action === "list") {
            if (activePip.format === "freeze") {
              const freezeLines = formatPipFreeze(event.packages);
              if (activePip.redirectPath) {
                const content = freezeLines.length
                  ? `${freezeLines.join("\n")}\n`
                  : "";
                applyChanges([{ path: activePip.redirectPath, content }]);
              } else if (freezeLines.length > 0) {
                setLines((prev) => [
                  ...prev,
                  ...freezeLines.map((t) => ({
                    kind: "stdout" as const,
                    text: t,
                  })),
                ]);
              }
            } else {
              setLines((prev) => [...prev, ...formatPipTable(event.packages)]);
            }
          }
          break;
        }
        case "error":
          clearRunTimer();
          reloadingRef.current = false;
          pendingRef.current = null;
          pendingPipRef.current = null;
          applyChanges(
            event.changes,
            event.deleted,
            event.addedFolders,
            event.deletedFolders,
          );
          push({ kind: "stderr", text: event.text });
          setPrompt(null);
          setIsRunning(false);
          break;
        case "done":
          clearRunTimer();
          applyChanges(
            event.changes,
            event.deleted,
            event.addedFolders,
            event.deletedFolders,
          );
          setPrompt(null);
          setIsRunning(false);
          break;
      }
    });
  }

  function terminateExecution(
    message: string,
    kind: TerminalLine["kind"] = "system",
  ) {
    clearRunTimer();
    engineRef.current?.stop();
    pendingRef.current = null;
    pendingPipRef.current = null;
    outputBytesRef.current = 0;
    setPrompt(null);
    setIsRunning(false);
    push({ kind, text: message });
    startEngine();
  }

  useEffect(() => {
    startEngine();
    return () => {
      clearRunTimer();
      engineRef.current?.stop();
    };
  }, []);

  const runCode = (path: string) => {
    if (isRunning)
      return push({ kind: "stderr", text: "A program is already running." });
    setIsRunning(true);
    if (ready) {
      beginExecution();
      engineRef.current?.run(
        collectFiles(nodesRef.current),
        path,
        collectFolders(nodesRef.current),
      );
    } else {
      pendingRef.current = path;
      push({ kind: "system", text: "Loading Python runtime..." });
    }
  };

  const runPip = (
    command: Extract<ParsedPipCommand, { kind: "worker" }>,
  ) => {
    if (isRunning)
      return push({ kind: "stderr", text: "A program is already running." });
    setIsRunning(true);
    pendingPipRef.current = command;
    if (ready) {
      armRunTimer(60_000);
      engineRef.current?.pip(command.request);
    } else {
      push({ kind: "system", text: "Loading Python runtime..." });
    }
  };

  const runFile = (path: string | null) => {
    if (!path) return push({ kind: "stderr", text: "No file open to run." });
    if (!path.endsWith(".py"))
      return push({ kind: "stderr", text: `Only .py files can run: ${path}` });
    push(formatEcho(`python ${path}`));
    runCode(path);
  };

  const stop = () => {
    terminateExecution("Process terminated");
  };

  const reload = () => {
    clearRunTimer();
    engineRef.current?.stop();
    pendingRef.current = null;
    pendingPipRef.current = null;
    installedPipSpecsRef.current.clear();
    outputBytesRef.current = 0;
    setPrompt(null);
    setIsRunning(false);
    setVenv(INITIAL_VENV_STATE);
    reloadingRef.current = true;
    push({ kind: "system", text: "Reloading Python runtime..." });
    startEngine();
  };

  const complete = () => {
    if (prompt !== null) return; // Python is asking for input, no completion
    const result = completeInput(input, nodes, venv);
    if (result.options.length) {
      setLines((prev) => [
        ...prev,
        formatEcho(input),
        { kind: "stdout", text: result.options.join("  ") },
      ]);
    }
    setInput(result.input);
  };

  const clear = () => setLines([]);
  const appendLines = (newLines: TerminalLine[]) =>
    setLines((prev) => [...prev, ...newLines]);

  return {
    lines,
    input,
    setInput,
    submit,
    navigate,
    isRunning,
    stop,
    prompt,
    promptPrefix,
    runFile,
    reload,
    complete,
    clear,
    appendLines,
    ready,
  };
}
