import { FileManagement, type FsNode } from "@/features/workspace/utils/File";
import { COMMAND_NAMES } from "./terminalCommands";
import type { VenvState } from "./venv";

const commonPrefix = (words: string[]) =>
  words.reduce((a, b) => {
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return a.slice(0, i);
  });

export function completeInput(
  input: string,
  nodes: FsNode[],
  venv?: VenvState,
) {
  const parts = input.split(" ");
  const last = parts[parts.length - 1];
  const before = parts.slice(0, -1).join(" ");
  const head = before ? before + " " : "";
  const isCommand = parts.length === 1;

  if (
    !isCommand &&
    (parts[0] === "source" || parts[0] === ".") &&
    parts.length === 2 &&
    venv?.environments.length
  ) {
    const activatePaths = venv.environments
      .map((name) => `${name}/bin/activate`)
      .filter((p) => p.startsWith(last));
    if (activatePaths.length === 1) {
      return { input: head + activatePaths[0], options: [] };
    }
    if (activatePaths.length > 1) {
      const prefix = commonPrefix(activatePaths);
      return prefix.length > last.length
        ? { input: head + prefix, options: [] }
        : { input, options: activatePaths };
    }
  }

  // split "src/ma" into dir "src/" and partial "ma"
  const slash = isCommand ? -1 : last.lastIndexOf("/");
  const dir = slash >= 0 ? last.slice(0, slash + 1) : "";
  const partial = last.slice(slash + 1);

  let candidates: string[];
  if (isCommand) {
    candidates = COMMAND_NAMES.filter((c) => c.startsWith(partial));
  } else {
    let parentId: string | null = null;
    if (dir) {
      const folder = FileManagement.findByPath(nodes, dir);
      if (!folder || folder.type !== "folder") return { input, options: [] };
      parentId = folder.id;
    }
    candidates = nodes
      .filter((n) => n.parentId === parentId && n.name.startsWith(partial))
      .map((n) => n.name + (n.type === "folder" ? "/" : ""));
  }

  if (candidates.length === 0) return { input, options: [] };

  if (candidates.length === 1) {
    const done = candidates[0] + (isCommand ? " " : "");
    return { input: head + dir + done, options: [] };
  }

  const prefix = commonPrefix(candidates);
  if (prefix.length > partial.length) {
    return { input: head + dir + prefix, options: [] };
  }
  return { input, options: candidates };
}
