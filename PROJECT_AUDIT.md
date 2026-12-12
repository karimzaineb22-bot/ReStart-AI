# ReStart AI — Code Audit & Phase 3 Baseline

**Branch:** `feature/umair-backend`  
**Audited Files:** `server.js`, `script.js`, `index.html`, `style.css`, `package.json`, `.gitignore`, `README.md`

---

## 1. Current Architecture & Storage

- **Backend:** Node.js + Express 5 (`server.js`), `bcryptjs`, `jsonwebtoken`, `multer`, `groq-sdk`.
- **Frontend:** Vanilla HTML (`index.html`), CSS (`style.css`), and JavaScript (`script.js`).
- **Storage:** Flat JSON file (`users.json`) storing an array of users with embedded `projects`, `tasks`, and `recoveryHistory`. Uploaded attachments are stored on disk under `uploads/`. No MongoDB or SQL database is configured.

---

## 2. Existing Functionality vs. Phase 3 Requirements

| Area | Current Status | Findings & Gaps |
|---|---|---|
| Auth & Isolation | PARTIALLY IMPLEMENTED | JWT auth protects `/api/*` and `/uploads/*`, **but** `app.use(express.static(__dirname))` exposes `users.json` and `server.js` publicly without auth; hardcoded fallback `JWT_SECRET` exists. |
| Project Management | IMPLEMENTED (needs date validation) | Categories, priorities, start/deadline, notes, milestones CRUD, progress bar, edit, and archive all work. Date inputs accept invalid calendar dates (e.g., `2026-02-31`) without 400 validation. |
| Task Management | PARTIALLY IMPLEMENTED | Descriptions, due dates, priorities, categories, subtasks in modal, recurring tasks, search, priority/category/status filters exist. Missing: strict date/reference validation, backend search/filter/sort query support, due-date & project filters, sorting by deadline/priority/createdAt, inline subtask checkboxes on task cards. |
| Calendar View | PARTIALLY IMPLEMENTED | Monthly grid, prev/today/next navigation, today highlight, task pills, and day `+` quick-add exist. Missing: project deadlines on calendar, selected-date agenda panel, empty state, and `GET /api/calendar` endpoint. |
| Kanban Board | PARTIALLY IMPLEMENTED | 3 columns (`todo`, `in-progress`, `done`) with HTML5 drag-and-drop exist. Missing: reliable non-drag status controls for touch/keyboard users and `GET /api/tasks/kanban` endpoint. |
| Reminders & Notifications | PARTIALLY IMPLEMENTED | Dashboard panel lists overdue & due-today tasks + browser Notification polling. Missing: project deadline alerts, persistent `notifications` storage in `users.json`, deduplication, mark-as-read / mark-all-read, and `/api/notifications*` endpoints. |
| Groq AI Recovery | IMPLEMENTED | `POST /api/recover` works; trusts client `req.body.context` instead of building authoritative server context. |
| Persistence | NEEDS HARDENING | `readUsers()` returns `[]` on parse error (data-loss risk), `writeUsers()` is non-atomic. |

