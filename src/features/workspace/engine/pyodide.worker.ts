import { loadPyodide, type PyodideInterface } from "pyodide";
import { detectPypiPackages } from "./packageRegistry";

let pyodide: PyodideInterface;
let flag: Int32Array;
let data: Uint8Array;
let micropipReady = false;
const installedPypiPackages = new Set<string>();

async function ensureMicropip() {
  if (!micropipReady) {
    await pyodide.loadPackage("micropip");
    micropipReady = true;
  }
  return pyodide.pyimport("micropip");
}

function listInstalledPackages(): { name: string; version: string }[] {
  const raw = pyodide.runPython(`
import micropip
sorted(
    [{"name": p.name, "version": p.version} for p in micropip.list().values()],
    key=lambda item: item["name"].lower(),
)
`);
  const list = raw.toJs({ dict_converter: Object.fromEntries }) as {
    name: string;
    version: string;
  }[];
  raw.destroy?.();
  return list;
}

async function init() {
  try {
    pyodide = await loadPyodide({
      indexURL: "https://cdn.jsdelivr.net/pyodide/v314.0.7/full/",
    });

    pyodide.setStdout({
      batched: (text) => self.postMessage({ type: "stdout", text }),
    });
    pyodide.setStderr({
      batched: (text) => self.postMessage({ type: "stderr", text }),
    });

    pyodide.globals.set("_js_input", (prompt: string) => {
      Atomics.store(flag, 0, 0);
      self.postMessage({ type: "input-request", prompt });
      Atomics.wait(flag, 0, 0); // freeze here until the app sets flag > 0

      const length = Atomics.load(flag, 0) - 1; // flag = 1 + byte length
      return new TextDecoder().decode(data.slice(0, length));
    });

    pyodide.runPython(`
import builtins, os, sys

_BASE_ENVIRON = dict(os.environ)

def _input(prompt=""):
    sys.stdout.flush()
    return _js_input(str(prompt))

builtins.input = _input
`);

    self.postMessage({ type: "ready" });
  } catch (err) {
    self.postMessage({
      type: "error",
      text: `Failed to load Python runtime: ${err instanceof Error ? err.message : String(err)}`,
    });
  }
}

let taskQueue: Promise<void> = Promise.resolve();

self.onmessage = (e) => {
  if (e.data.type === "init") {
    flag = new Int32Array(e.data.sab, 0, 1);
    data = new Uint8Array(e.data.sab, 4);
    return;
  }

  taskQueue = taskQueue.then(() => handleWorkerTask(e)).catch(() => {});
};

async function handleWorkerTask(e: MessageEvent) {
  if (e.data.type === "pip") {
    try {
      const { action, packages = [] } = e.data as {
        action: "install" | "uninstall" | "list";
        packages?: string[];
      };
      const micropip = await ensureMicropip();

      if (action === "install") {
        self.postMessage({
          type: "package-loading",
          text: `Collecting ${packages.join(", ")}...`,
        });
        await micropip.install(packages);
        for (const pkg of packages) {
          installedPypiPackages.add(pkg.split(/[<>=!~]/)[0].trim().toLowerCase());
        }
        micropip.destroy?.();
        const installed = listInstalledPackages();
        const summary = packages
          .map((spec) => {
            const base = spec.split(/[<>=!~]/)[0].trim().toLowerCase();
            const match = installed.find(
              (p) =>
                p.name.toLowerCase() === base ||
                p.name.toLowerCase().replace(/_/g, "-") ===
                  base.replace(/_/g, "-"),
            );
            return match ? `${match.name}-${match.version}` : spec;
          })
          .join(" ");
        self.postMessage({
          type: "pip-done",
          action: "install",
          packages: installed,
          message: `Successfully installed ${summary}`,
        });
        return;
      }

      if (action === "uninstall") {
        micropip.uninstall(packages);
        for (const pkg of packages) {
          installedPypiPackages.delete(pkg.trim().toLowerCase());
        }
        micropip.destroy?.();
        self.postMessage({
          type: "pip-done",
          action: "uninstall",
          packages: listInstalledPackages(),
          message: `Successfully uninstalled ${packages.join(" ")}`,
        });
        return;
      }

      micropip.destroy?.();
      self.postMessage({
        type: "pip-done",
        action: "list",
        packages: listInstalledPackages(),
      });
    } catch (pipErr) {
      const raw = pipErr instanceof Error ? pipErr.message : String(pipErr);
      const lastLine =
        raw
          .trim()
          .split("\n")
          .filter(Boolean)
          .pop() ?? raw;
      self.postMessage({
        type: "error",
        text: `ERROR: ${lastLine}`,
      });
    }
    return;
  }

  if (e.data.type === "run") {
    try {
      const {
        files,
        entry,
        folders = [],
      }: {
        files: { path: string; content: string }[];
        entry: string;
        folders?: string[];
      } = e.data;
      const root = "/project";

      // Move out of /project before wiping so rmdir never hits EBUSY on a subfolder cwd
      pyodide.FS.chdir("/");
      pyodide.FS.mkdirTree(root);
      removeTree(root);

      // forget modules imported from the old tree and reset os.environ so .env changes apply cleanly
      pyodide.runPython(`
import sys, os, importlib
os.environ.clear()
os.environ.update(_BASE_ENVIRON)
for _name, _mod in list(sys.modules.items()):
    _f = getattr(_mod, "__file__", None)
    if _f and _f.startswith("/project"):
        del sys.modules[_name]
sys.path[:] = [_p for _p in sys.path if not _p.startswith("/project")]
importlib.invalidate_caches()
`);

      for (const folder of folders) {
        if (folder) pyodide.FS.mkdirTree(`${root}/${folder}`);
      }

      for (const f of files) {
        const full = `${root}/${f.path}`;
        pyodide.FS.mkdirTree(full.slice(0, full.lastIndexOf("/")));
        pyodide.FS.writeFile(full, f.content);
      }

      // Auto-load Pyodide packages (e.g. requests, numpy, etc.) imported across .py files
      const pythonSources = files
        .filter((f) => f.path.endsWith(".py"))
        .map((f) => f.content)
        .join("\n\n");
      if (pythonSources.trim()) {
        let loadingAnnounced = false;
        try {
          await pyodide.loadPackagesFromImports(pythonSources, {
            messageCallback: (msg) => {
              if (msg.startsWith("Loading ")) {
                loadingAnnounced = true;
                self.postMessage({ type: "package-loading", text: `${msg}...` });
              }
            },
            errorCallback: () => {
              /* Suppress noisy internal warnings */
            },
          });

          const missingPypi = detectPypiPackages(pythonSources).filter(
            (pkg) => !installedPypiPackages.has(pkg.toLowerCase()),
          );
          if (missingPypi.length > 0) {
            loadingAnnounced = true;
            self.postMessage({
              type: "package-loading",
              text: `Loading ${missingPypi.join(", ")}...`,
            });
            const micropip = await ensureMicropip();
            await micropip.install(missingPypi);
            micropip.destroy?.();
            for (const pkg of missingPypi) {
              installedPypiPackages.add(pkg.toLowerCase());
            }
          }
        } catch (pkgErr) {
          self.postMessage({
            type: "error",
            text: `Failed to download Python package: ${pkgErr instanceof Error ? pkgErr.message : String(pkgErr)}`,
          });
          return;
        }
        if (loadingAnnounced) {
          self.postMessage({ type: "package-loaded" });
        }
      }

      const fullEntry = `${root}/${entry}`;
      const entryDir = fullEntry.slice(0, fullEntry.lastIndexOf("/")) || root;
      pyodide.FS.mkdirTree(entryDir);
      // Set working directory to the entry script's directory so relative open(),
      // pathlib.Path, and os.listdir() resolve alongside the script being run.
      pyodide.FS.chdir(entryDir);
      pyodide.globals.set("_entry", fullEntry);

      const failure = await pyodide.runPythonAsync(`
import runpy, os, sys, traceback

for _p in ("/project", os.path.dirname(_entry)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

def _report(e):
    # keep only frames that come from the user's files
    frames = [
        f for f in traceback.extract_tb(e.__traceback__)
        if f.filename.startswith("/project")
    ]
    parts = []
    if frames:
        parts.append("Traceback (most recent call last):\\n")
        parts += traceback.format_list(frames)
    parts += traceback.format_exception_only(type(e), e)
    return "".join(parts).replace("/project/", "").rstrip()

_failure = None
try:
    runpy.run_path(_entry, run_name="__main__")
except SystemExit:
    pass
except BaseException as e:
    _failure = _report(e)

_failure
`);

      pyodide.FS.chdir("/");

      const beforeFiles = new Map<string, string>(
        files.map((f) => [f.path, f.content]),
      );
      const beforeFolders = new Set<string>(folders.filter(Boolean));
      for (const f of files) {
        const parts = f.path.split("/").slice(0, -1);
        for (let i = 1; i <= parts.length; i++) {
          beforeFolders.add(parts.slice(0, i).join("/"));
        }
      }

      const after = readTree(root);
      const afterFilePaths = new Set(after.files.map((f) => f.path));
      const afterFolderPaths = new Set(after.folders);

      const changes = after.files.filter(
        (f) => beforeFiles.get(f.path) !== f.content,
      );
      const deleted = [...beforeFiles.keys()].filter(
        (p) => !afterFilePaths.has(p),
      );
      const addedFolders = after.folders.filter((p) => !beforeFolders.has(p));
      const deletedFolders = [...beforeFolders].filter(
        (p) => !afterFolderPaths.has(p),
      );

      if (failure) {
        self.postMessage({
          type: "error",
          text: failure,
          changes,
          deleted,
          addedFolders,
          deletedFolders,
        });
        return;
      }

      self.postMessage({
        type: "done",
        changes,
        deleted,
        addedFolders,
        deletedFolders,
      });
    } catch (err) {
      self.postMessage({ type: "error", text: String(err) });
    }
  }

  function readTree(
    dir: string,
    base = "",
  ): {
    files: { path: string; content: string }[];
    folders: string[];
  } {
    const outFiles: { path: string; content: string }[] = [];
    const outFolders: string[] = [];
    for (const name of pyodide.FS.readdir(dir)) {
      if (name === "." || name === "..") continue;
      const full = `${dir}/${name}`;
      const rel = base ? `${base}/${name}` : name;
      const stat = pyodide.FS.lstat(full);
      if (pyodide.FS.isDir(stat.mode)) {
        if (name === "__pycache__") continue;
        outFolders.push(rel);
        const sub = readTree(full, rel);
        outFiles.push(...sub.files);
        outFolders.push(...sub.folders);
      } else if (pyodide.FS.isFile(stat.mode)) {
        try {
          outFiles.push({
            path: rel,
            content: pyodide.FS.readFile(full, { encoding: "utf8" }),
          });
        } catch {
          /* Skip unreadable non-UTF8 special files */
        }
      }
    }
    return { files: outFiles, folders: outFolders };
  }

  function removeTree(path: string) {
    for (const name of pyodide.FS.readdir(path)) {
      if (name === "." || name === "..") continue;
      const full = `${path}/${name}`;
      const stat = pyodide.FS.stat(full);
      if (pyodide.FS.isDir(stat.mode)) {
        removeTree(full);
        pyodide.FS.rmdir(full);
      } else {
        pyodide.FS.unlink(full);
      }
    }
  }
}

init();
