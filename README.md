# ReStart AI

**ReStart AI** is an AI-powered productivity and project-management web application designed to help users organize projects and tasks, manage schedules and Kanban boards, track deadlines, and recover stalled work using **Magic Star AI**.

---

## Technology Stack

- **Frontend:** Vanilla HTML5, CSS3, and JavaScript (`index.html`, `style.css`, `script.js`)
- **Backend:** Node.js + Express 5 (`server.js`)
- **Authentication:** `bcryptjs` password hashing + stateless JSON Web Tokens (`jsonwebtoken`)
- **AI Engine:** Groq SDK (`groq-sdk`, `openai/gpt-oss-120b`)
- **File Uploads:** `multer` (disk storage under `uploads/`, protected by JWT + ownership checks)

---

## Storage Architecture

- **Primary Data Store:** Atomic flat-file JSON storage (`users.json`), writing via temporary file + `fs.renameSync` to avoid partial-write corruption. Each user record isolates its own `projects`, `tasks`, `notifications`, and `recoveryHistory`.
- **File Attachments:** Stored on disk under `uploads/` and served exclusively through authenticated ownership-checked `/uploads/*` middleware with `Content-Disposition: attachment`.
- **Client Session Cache:** JWT (`restart_token`) and user summary (`restart_user`) stored in browser `localStorage`.

---

## Installation & Configuration

1. Install dependencies:
   ```bash
   npm install
   ```
2. Copy `.env.example` to `.env` and fill in your values (never commit `.env`):
   ```env
   PORT=3001
   JWT_SECRET=replace-with-a-long-random-secret-at-least-16-chars
   GROQ_API_KEY=your-groq-api-key-here
   ```

---

## Running & Testing

- **Start the server:**
  ```bash
  npm start
  ```
  Open `http://localhost:3001` in your browser.

- **Run automated API & security tests:**
  ```bash
  npm test
  ```

---

## Phase 3 Features

- **Project Management:** Deadlines & start dates (with calendar/range validation), priorities (`Low`, `Medium`, `High`), categories, descriptions, notes, milestones CRUD, progress tracking, editing, and archiving.
- **Advanced Task Management:** Due dates, priorities (`Low`, `Medium`, `High`, `Urgent`), categories, descriptions, inline interactive subtasks & checklists, recurring tasks, search, filters (project, priority, category, status, due date), and sorting (manual order, deadline, priority, creation date).
- **Calendar View:** Monthly grid showing tasks and project deadlines, today highlight, date selection with scheduled agenda panel, quick add on selected day, and empty states.
- **Kanban Board:** `To Do`, `In Progress`, and `Completed` columns with both drag-and-drop and reliable status dropdown controls persisted to the backend and synced with dashboard metrics.
- **Reminders & Persistent Notifications:** Deduplicated server-synced notifications in `users.json` for overdue tasks, tasks due today/soon, and upcoming/overdue project deadlines, supporting mark-as-read, mark-all-read, unread counts, and optional browser `Notification` reminders.
- **Existing Groq AI Recovery:** `POST /api/recover` builds authoritative workspace context server-side and returns recovery plans with one-click suggested task creation.

---

## API Overview

| Method & Endpoint | Description |
|---|---|
| `POST /api/register`, `POST /api/login` | Register or log in (rate-limited, returns JWT) |
| `GET /api/me`, `GET /api/dashboard` | Current user profile and full workspace payload |
| `GET/POST /api/projects`, `PUT/DELETE /api/projects/:id` | Project CRUD with date & ownership validation |
| `PATCH/PUT /api/projects/:id/archive` | Archive or restore project |
| `POST/PUT/DELETE /api/projects/:id/milestones*` | Milestone management |
| `POST/DELETE /api/projects/:id/attachments*` | Project file uploads and removal |
| `GET/POST /api/tasks`, `PUT/DELETE /api/tasks/:id` | Task CRUD + `?search=&projectId=&priority=&category=&status=&due=&sortBy=&sortDir=` |
| `GET /api/tasks/kanban`, `PUT /api/tasks/reorder` | Kanban grouped tasks and ordering |
| `POST/PUT/DELETE /api/tasks/:id/subtasks*` | Subtask CRUD |
| `GET /api/calendar` | Calendar events (`tasks` + `projectDeadlines`) |
| `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all` | Persistent deduplicated reminders & read state |
| `POST /api/recover`, `GET/DELETE /api/recoveries*` | Magic Star AI recovery plan & history |
