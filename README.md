# Logixia Academy — Client (`logixia-client`)

Frontend web application for **Logixia Academy**, an interactive coding education platform featuring a zero-install in-browser Python IDE (powered by WebAssembly & Pyodide), real-time collaborative live classrooms with voice & cursor sharing, structured learning paths, automated code & quiz grading, daily streak challenges, and an AI-powered instructor authoring suite.

---

## Key Features

### 1. In-Browser Python IDE & Smart Terminal
- **Zero-Server Python Execution:** Runs real CPython in isolated Web Workers via **Pyodide**, protected by a 10-second execution timeout and 100 KB output cap.
- **Interactive `input()` Support:** Uses `SharedArrayBuffer` + `Atomics.wait` to pause worker execution seamlessly for blocking terminal `input()` prompts.
- **Full Virtual Filesystem (`/project`):** Multi-file and nested folder Explorer with relative/subfolder `open()` and `pathlib` support, automatic sync of files/folders created by Python scripts, `.env` environment isolation per run, and `.zip` project export.
- **Package Management & Virtual Environments:**
  - Auto-loads imported Pyodide packages (such as `requests`, `numpy`, `pydantic`, etc.) on run.
  - Built-in terminal `pip` support via `micropip` (`pip install <pkg>`, `pip install -r requirements.txt`, `pip uninstall`, `pip list`, `pip freeze > requirements.txt`).
  - Simulated virtual environment workflow (`python -m venv .venv`, `source .venv/bin/activate`, `deactivate`, `which`) for teaching real-world CLI habits.
  - Shell utilities (`ls`, `cat`, `touch`, `pwd`, `clear`, `help`, Tab autocomplete) and one-click Python runtime reload.
- **Live Python IntelliSense:** Dedicated background **Jedi + Pyflakes** Web Worker providing real-time syntax/lint diagnostics, autocompletion, and hover docstrings in CodeMirror 6.

### 2. Real-Time Live Classroom
- **Synchronized Multi-File Workspace:** Minimal-diff atomic CodeMirror updates, active-file & cursor-line following, live terminal streaming, and automatic broadcast of Python-created files and folders.
- **Interactive Teaching Tools:**
  - Multi-user live cursor pointers across editor, explorer, and terminal panels.
  - WebRTC classroom audio (`MediaMTX`) with push/toggle mic controls and speaker status.
  - FIFO student hand-raise queue and instant writer/pen delegation (`grant_writer` / `revoke_writer`).
  - Live task question projection, shared **Reeborg World** live mode, classroom chat, and one-click attendance recording.
- **Session Replays:** Recorded session player (`/sessions/:id`) with attendance history.

### 3. Student Learning Path, Tasks & Gamification
- **Guided Course Roadmap & Lesson Player:** Step-by-step module progression with GFM Markdown lessons and embedded coding & quiz tasks.
- **Assignments & Local Draft Autosave:** Automatic `localStorage` draft persistence for code tasks, starter-file reset, deadline vs. practice run modes, and structured test-check output.
- **Daily Challenges, Streaks & Arcade:** Difficulty-tiered daily coding/quiz challenges, XP & cohort leaderboards, and the **Bot Maze (Reeborg)** visual Python puzzle arcade.

### 4. Instructor Authoring Suite & AI Assistant
- **Course & Lesson Builder:** Module/lesson reordering, split-screen Markdown preview editor, and draft/publish controls.
- **Task & Quiz Authoring:** Multi-file starter code editor (`.py`, `.txt`, `.json`, `.csv`, `.md`, `.env`), keyword/syntax/entry-guard rules, stdin/stdout test cases, custom Python unit tests, JSON import/export, and an interactive test sandbox.
- **Cohort Management:** Student invitations, role management, task scheduling, and custom XP configuration.
- **AI Instructor Assistant:** Slide-over teaching & authoring assistant rendered with full Markdown/code formatting and one-click response copying.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Framework** | React 19, TypeScript 6, Vite 8 (Rolldown) |
| **Styling & UI** | Tailwind CSS v4, Headless UI, Lucide Icons, `react-resizable-panels` |
| **Code Editor** | CodeMirror 6 (`@uiw/react-codemirror`), Dracula & GitHub themes |
| **Python Runtime** | Pyodide (WebAssembly CPython), Web Workers, `micropip`, Jedi, Pyflakes |
| **State & Routing** | TanStack Query v5, React Router v7 |
| **Markdown** | `react-markdown`, `remark-gfm`, `react-syntax-highlighter` |
| **Tooling & Tests** | Oxlint, Vitest, React Testing Library, JSDOM |

---

## Getting Started

### Prerequisites
- **Node.js** `>= 20` (tested with Node `v22+` / `v26`)
- **npm** `>= 10`
- Running instances of the **Logixia API** backend and (optionally, for live classroom voice) the **audio signaling/MediaMTX** service.

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment Variables

Copy `.env.example` to `.env.local` and set your backend endpoints:

```bash
cp .env.example .env.local
```

```env
# Base URL of the Logixia HTTP & WebSocket API (ws:// or wss:// is derived automatically)
VITE_API_URL=http://localhost:8000

# Base URL of the live classroom audio service
VITE_AUDIO_URL=http://localhost:8001
```

### 3. Start the Development Server

```bash
npm run dev
```

The app will be available at `http://localhost:5173`.

---

## Available Scripts

| Command | Description |
| :--- | :--- |
| `npm run dev` | Starts the Vite development server with HMR and COOP/COEP headers |
| `npm run build` | Runs TypeScript project references (`tsc -b`) and builds the production bundle to `dist/` |
| `npm run preview` | Locally previews the production build |
| `npm run lint` | Lints the codebase with **Oxlint** |
| `npm run test:select` | Runs component unit tests with **Vitest** (`jsdom`) |

---

## Cross-Origin Isolation (`SharedArrayBuffer`)

Blocking `input()` inside the Pyodide Web Worker requires `SharedArrayBuffer`, which browsers only enable when the document is **Cross-Origin Isolated**:

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: credentialless
```

- **Local Development:** Automatically injected by the `coep-except-video-player` middleware in `vite.config.ts`.
- **Production (Vercel):** Configured out of the box in `vercel.json`.
- **Note on `/sessions/*`:** Recorded session replay routes are intentionally excluded from `COEP` so third-party embedded video players (such as YouTube) load without restriction. If you deploy to Nginx, Cloudflare Pages, or Netlify, replicate the header rule from `vercel.json`.

---

## Project Structure

```text
logixia-client/
├── docs/                           # Internal API & feature specifications
├── public/                         # Static assets
├── src/
│   ├── components/
│   │   ├── CodeEditor/             # CodeMirror 6 editor, themes & Jedi hooks
│   │   ├── SmartTerminal/          # Interactive terminal UI, pip, venv & shell commands
│   │   └── ui/                     # Shared design-system primitives & MarkdownRenderer
│   ├── features/
│   │   ├── arcade/                 # Bot Maze (Reeborg) Python puzzle engine & levels
│   │   ├── assignments/            # Student code & quiz solving pages + draft hooks
│   │   ├── auth/                   # Authentication context, guards & pages
│   │   ├── cohorts/                # Cohort management, invitations, tasks & leaderboards
│   │   ├── courses/                # Course & Markdown lesson builder
│   │   ├── dashboard/              # Student/instructor dashboards & Daily Challenges
│   │   ├── home/                   # Public landing page
│   │   ├── instructorAssistant/    # Context-aware AI authoring assistant
│   │   ├── learning-path/          # Course roadmap & embedded Lesson Player
│   │   ├── live/                   # Live classroom WebSocket room, audio & pointers
│   │   ├── notifications/          # In-app notifications
│   │   ├── settings/               # Profile & account settings
│   │   ├── students/               # Instructor student progress views
│   │   ├── tasks/                  # Code & quiz task authoring + JSON import/export
│   │   ├── theme/                  # Dark/light theme provider & scoped boundaries
│   │   └── workspace/              # Multi-file IDE layout & Pyodide/Jedi Web Workers
│   ├── hooks/                      # Shared React hooks (media queries, localStorage)
│   ├── layouts/                    # Student, Instructor & Public shell layouts
│   ├── lib/                        # HTTP client (token refresh), WebSocket & error utils
│   └── routes/                     # Application route definitions
├── tests/                          # Vitest test suites
├── vercel.json                     # SPA rewrites & COOP/COEP headers
└── vite.config.ts                  # Vite, Tailwind v4, COOP/COEP & chunk splitting config
```

---

## Architecture & API Documentation

Detailed feature and backend contract notes live in [`docs/`](./docs):

- **Auth & Settings:** `auth-api.md`, `settings-api.md`
- **Cohorts & Tasks:** `cohort-membership-api.md`, `cohort-tasks-api.md`, `task-authoring-api.md`, `assignment-drafts-api.md`
- **Live Classroom:** `cohort-sessions-api.md`, `live-attendance.md`, `live-pointers.md`
- **AI & UI Systems:** `instructor-assistant-api.md`, `ai-task-generation-prompts.md`, `theme-system.md`, `navigation-transitions.md`

---

## License

Proprietary — © Logixia Academy. All rights reserved.
