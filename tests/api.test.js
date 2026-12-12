const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "restart-ai-phase3-"));
process.env.USERS_FILE = path.join(tmpDir, "users.json");
process.env.UPLOADS_DIR = path.join(tmpDir, "uploads");
process.env.JWT_SECRET = "test-jwt-secret-key-at-least-32-chars";
process.env.AUTH_RATE_LIMIT_MAX = "200";

const { app } = require("../server");

let server;
let baseUrl;

async function api(route, options = {}) {
    const res = await fetch(`${baseUrl}${route}`, options);
    const text = await res.text();
    let data = null;
    try {
        data = text ? JSON.parse(text) : {};
    } catch {
        data = text;
    }
    return { status: res.status, headers: res.headers, data };
}

function isoDaysFromToday(offsetDays) {
    const dt = new Date();
    dt.setUTCDate(dt.getUTCDate() + offsetDays);
    return dt.toISOString().slice(0, 10);
}

test.before(async () => {
    await new Promise(resolve => {
        server = http.createServer(app);
        server.listen(0, "127.0.0.1", () => {
            const addr = server.address();
            baseUrl = `http://127.0.0.1:${addr.port}`;
            resolve();
        });
    });
});

test.after(async () => {
    if (server) {
        await new Promise(resolve => server.close(resolve));
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("Security: blocks private files and serves public assets with security headers", async () => {
    const home = await api("/");
    assert.equal(home.status, 200);
    assert.equal(home.headers.get("x-content-type-options"), "nosniff");
    assert.equal(home.headers.get("x-frame-options"), "DENY");

    assert.equal((await api("/script.js")).status, 200);
    assert.equal((await api("/style.css")).status, 200);

    for (const p of ["/users.json", "/server.js", "/package.json", "/.env", "/PROJECT_AUDIT.md"]) {
        assert.equal((await api(p)).status, 404, `Expected ${p} to return 404`);
    }
});

test("Auth: registration, login, and protected dashboard enforcement", async () => {
    assert.equal((await api("/api/dashboard")).status, 401);
    assert.equal((await api("/api/projects", { headers: { Authorization: "Bearer bad.token" } })).status, 401);

    const reg = await api("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "phase3_user", email: "p3@example.com", password: "password123" })
    });
    assert.equal(reg.status, 201);
    assert.ok(reg.data.token);

    const login = await api("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: "p3@example.com", password: "password123" })
    });
    assert.equal(login.status, 200);
    assert.ok(login.data.token);

    const dash = await api("/api/dashboard", { headers: { Authorization: `Bearer ${login.data.token}` } });
    assert.equal(dash.status, 200);
    assert.equal(dash.data.user.username, "phase3_user");
});

test("Validation: rejects invalid dates, deadline before startDate, and nonexistent projectId", async () => {
    const reg = await api("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "val_user", email: "val@example.com", password: "password123" })
    });
    const h = { "Content-Type": "application/json", Authorization: `Bearer ${reg.data.token}` };

    const badDate = await api("/api/projects", {
        method: "POST",
        headers: h,
        body: JSON.stringify({ name: "Bad Date", deadline: "2026-02-30" })
    });
    assert.equal(badDate.status, 400);

    const badRange = await api("/api/projects", {
        method: "POST",
        headers: h,
        body: JSON.stringify({ name: "Bad Range", startDate: "2026-12-20", deadline: "2026-12-10" })
    });
    assert.equal(badRange.status, 400);

    const badTaskDate = await api("/api/tasks", {
        method: "POST",
        headers: h,
        body: JSON.stringify({ title: "Bad task date", dueDate: "2026-13-01" })
    });
    assert.equal(badTaskDate.status, 400);

    const badProjRef = await api("/api/tasks", {
        method: "POST",
        headers: h,
        body: JSON.stringify({ title: "Orphan ref", projectId: "nonexistent-id-123" })
    });
    assert.equal(badProjRef.status, 400);
});

test("Phase 3 end-to-end: projects, tasks, subtasks, search/filter/sort, calendar, kanban, notifications, and isolation", async () => {
    const regA = await api("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "user_a", email: "a@example.com", password: "password123" })
    });
    const tokenA = regA.data.token;
    const hA = { "Content-Type": "application/json", Authorization: `Bearer ${tokenA}` };

    const regB = await api("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "user_b", email: "b@example.com", password: "password123" })
    });
    const tokenB = regB.data.token;
    const hB = { "Content-Type": "application/json", Authorization: `Bearer ${tokenB}` };

    const soonDate = isoDaysFromToday(2);
    const yesterdayDate = isoDaysFromToday(-1);
    const todayDate = isoDaysFromToday(0);

    // Create, edit, milestone, archive project
    const pCreate = await api("/api/projects", {
        method: "POST",
        headers: hA,
        body: JSON.stringify({
            name: "Phase 3 App",
            description: "Productivity suite",
            category: "Coding",
            priority: "High",
            status: "In Progress",
            startDate: yesterdayDate,
            deadline: soonDate,
            notes: "Initial notes"
        })
    });
    assert.equal(pCreate.status, 201);
    const projectId = pCreate.data.project.id;

    const pEdit = await api(`/api/projects/${projectId}`, {
        method: "PUT",
        headers: hA,
        body: JSON.stringify({ notes: "Updated notes", priority: "High" })
    });
    assert.equal(pEdit.status, 200);
    assert.equal(pEdit.data.project.notes, "Updated notes");

    const msAdd = await api(`/api/projects/${projectId}/milestones`, {
        method: "POST",
        headers: hA,
        body: JSON.stringify({ title: "Build Calendar" })
    });
    assert.equal(msAdd.status, 201);

    // Create tasks with varied deadlines & priorities
    const t1 = await api("/api/tasks", {
        method: "POST",
        headers: hA,
        body: JSON.stringify({
            title: "Fix overdue API",
            description: "Security check",
            projectId,
            priority: "High",
            category: "Coding",
            dueDate: yesterdayDate,
            status: "todo"
        })
    });
    assert.equal(t1.status, 201);
    const t1Id = t1.data.task.id;

    const t2 = await api("/api/tasks", {
        method: "POST",
        headers: hA,
        body: JSON.stringify({
            title: "Ship Kanban board",
            projectId,
            priority: "Low",
            category: "Work",
            dueDate: todayDate,
            status: "in-progress"
        })
    });
    assert.equal(t2.status, 201);
    const t2Id = t2.data.task.id;

    // Subtask CRUD
    const subAdd = await api(`/api/tasks/${t1Id}/subtasks`, {
        method: "POST",
        headers: hA,
        body: JSON.stringify({ title: "Write unit tests" })
    });
    assert.equal(subAdd.status, 201);
    const subId = subAdd.data.subtask.id;

    const subToggle = await api(`/api/tasks/${t1Id}/subtasks/${subId}`, {
        method: "PUT",
        headers: hA,
        body: JSON.stringify({ completed: true })
    });
    assert.equal(subToggle.status, 200);
    assert.equal(subToggle.data.subtask.completed, true);

    // Search, filter & sort API
    const searchRes = await api(`/api/tasks?search=kanban&category=Work`, { headers: hA });
    assert.equal(searchRes.status, 200);
    assert.equal(searchRes.data.tasks.length, 1);
    assert.equal(searchRes.data.tasks[0].id, t2Id);

    const overdueRes = await api(`/api/tasks?due=overdue&sortBy=priority`, { headers: hA });
    assert.equal(overdueRes.status, 200);
    assert.equal(overdueRes.data.tasks.length, 1);
    assert.equal(overdueRes.data.tasks[0].id, t1Id);

    // Calendar API includes tasks & project deadline
    const calMonth = soonDate.slice(0, 7);
    const calRes = await api(`/api/calendar?month=${calMonth}`, { headers: hA });
    assert.equal(calRes.status, 200);
    assert.ok(calRes.data.events.some(e => e.type === "project_deadline" && e.id === projectId));
    assert.ok(calRes.data.events.some(e => e.type === "task"));

    // Kanban API & status persistence
    const kanbanBefore = await api("/api/tasks/kanban", { headers: hA });
    assert.equal(kanbanBefore.status, 200);
    assert.equal(kanbanBefore.data.counts.todo, 1);
    assert.equal(kanbanBefore.data.counts["in-progress"], 1);
    assert.equal(kanbanBefore.data.counts.done, 0);

    const moveDone = await api(`/api/tasks/${t2Id}`, {
        method: "PUT",
        headers: hA,
        body: JSON.stringify({ status: "done", completed: true })
    });
    assert.equal(moveDone.status, 200);

    const kanbanAfter = await api("/api/tasks/kanban", { headers: hA });
    assert.equal(kanbanAfter.data.counts.done, 1);

    // Persistent deduplicated notifications
    const notif1 = await api("/api/notifications", { headers: hA });
    assert.equal(notif1.status, 200);
    // t1 (overdue) + project (upcoming) => 2 alerts (t2 is done so not alerted)
    assert.equal(notif1.data.notifications.length, 2);
    assert.equal(notif1.data.unreadCount, 2);

    // Re-fetching does NOT create duplicates
    const notif2 = await api("/api/notifications", { headers: hA });
    assert.equal(notif2.data.notifications.length, 2);

    // Mark one notification read & verify persistence
    const firstNotifId = notif2.data.notifications[0].id;
    const markOne = await api(`/api/notifications/${firstNotifId}/read`, {
        method: "PATCH",
        headers: hA,
        body: JSON.stringify({ read: true })
    });
    assert.equal(markOne.status, 200);
    assert.equal(markOne.data.unreadCount, 1);

    const notifAfterRead = await api("/api/notifications", { headers: hA });
    assert.equal(notifAfterRead.data.notifications.length, 2);
    assert.equal(notifAfterRead.data.unreadCount, 1);

    // Mark all read
    const markAll = await api("/api/notifications/read-all", { method: "PATCH", headers: hA, body: "{}" });
    assert.equal(markAll.status, 200);
    assert.equal(markAll.data.unreadCount, 0);

    // Archive & restore project
    const arch = await api(`/api/projects/${projectId}/archive`, { method: "PATCH", headers: hA, body: "{}" });
    assert.equal(arch.status, 200);
    assert.equal(arch.data.project.archived, true);

    // User B isolation checks
    const dashB = await api("/api/dashboard", { headers: hB });
    assert.equal(dashB.data.projects.length, 0);
    assert.equal(dashB.data.tasks.length, 0);
    assert.equal(dashB.data.notifications.length, 0);

    assert.equal((await api(`/api/projects/${projectId}`, { method: "PUT", headers: hB, body: JSON.stringify({ name: "X" }) })).status, 404);
    assert.equal((await api(`/api/tasks/${t1Id}`, { method: "DELETE", headers: hB })).status, 404);
    assert.equal((await api(`/api/notifications/${firstNotifId}/read`, { method: "PATCH", headers: hB, body: "{}" })).status, 404);

    // Delete task
    assert.equal((await api(`/api/tasks/${t1Id}`, { method: "DELETE", headers: hA })).status, 200);
});

test("Existing Groq AI endpoint enforces auth and input validation", async () => {
    assert.equal((await api("/api/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ task: "help" })
    })).status, 401);

    const reg = await api("/api/register", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: "ai_p3", email: "aip3@example.com", password: "password123" })
    });
    const empty = await api("/api/recover", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${reg.data.token}` },
        body: JSON.stringify({ task: "  " })
    });
    assert.equal(empty.status, 400);
});

