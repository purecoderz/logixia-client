/**
 * Maps Python import names to PyPI package names for common teaching libraries
 * that are pure-Python wheels on PyPI (not bundled in pyodide-lock.json).
 */
export const PYPI_IMPORT_PACKAGES: Record<string, string> = {
  dotenv: "python-dotenv",
};

const IMPORT_RE =
  /^\s*(?:import\s+([A-Za-z_]\w*)|from\s+([A-Za-z_]\w*)(?:\.[A-Za-z_]\w*)*\s+import\b)/gm;

export function detectPypiPackages(pythonSource: string): string[] {
  const found = new Set<string>();
  for (const match of pythonSource.matchAll(IMPORT_RE)) {
    const rootModule = match[1] ?? match[2];
    const pkg = rootModule ? PYPI_IMPORT_PACKAGES[rootModule] : undefined;
    if (pkg) found.add(pkg);
  }
  return [...found];
}
