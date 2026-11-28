import { useMemo } from "react";
import CodeMirror from "@uiw/react-codemirror";
import { githubDark, githubLight } from "@uiw/codemirror-theme-github";
import { LANGUAGE_EXTENSIONS } from "@/components/CodeEditor/utils/languages";
import { getLanguage } from "@/features/workspace/utils/language";
import { useTheme } from "@/features/theme/ThemeProvider";

const BASIC_SETUP = {
  lineNumbers: true,
  foldGutter: true,
  highlightActiveLine: true,
};

/** Authoring only: code is sent to the backend and never executed by this control. */
export function TaskCodeInput({
  id,
  label,
  value,
  onChange,
  disabled = false,
  filename = "main.py",
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  filename?: string;
}) {
  const { theme } = useTheme();
  const language = getLanguage(filename);
  const extensions = useMemo(() => {
    const ext = LANGUAGE_EXTENSIONS[language];
    return Array.isArray(ext) ? ext : [ext];
  }, [language]);
  return (
    <div
      id={id}
      tabIndex={-1}
      className="overflow-hidden rounded-lg border border-line focus-within:border-accent"
    >
      <CodeMirror
        value={value}
        onChange={onChange}
        theme={theme === "light" ? githubLight : githubDark}
        extensions={extensions}
        height="320px"
        readOnly={disabled}
        aria-label={label}
        basicSetup={BASIC_SETUP}
      />
    </div>
  );
}
