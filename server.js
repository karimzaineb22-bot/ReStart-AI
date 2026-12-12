
require("dotenv").config();

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const express = require("express");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const Groq = require("groq-sdk");

const app = express();
const PORT = process.env.PORT || 3001;
const USERS_FILE = process.env.USERS_FILE
    ? path.resolve(process.env.USERS_FILE)
    : path.join(__dirname, "users.json");
const UPLOADS_DIR = process.env.UPLOADS_DIR
    ? path.resolve(process.env.UPLOADS_DIR)
    : path.join(__dirname, "uploads");

const JWT_SECRET = (() => {
    if (process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16) {
        return process.env.JWT_SECRET.trim();
    }
    if (process.env.NODE_ENV === "production") {
        throw new Error("JWT_SECRET environment variable must be set (at least 16 characters) in production.");
    }
    console.warn("[SECURITY WARNING] JWT_SECRET is missing or shorter than 16 characters; using an ephemeral secret for this session.");
    return crypto.randomBytes(32).toString("hex");
})();

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const groq = new Groq({
    apiKey: process.env.GROQ_API_KEY
});

app.disable("x-powered-by");
app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "same-origin");
    next();
});

app.use(express.json({ limit: "100kb" }));

const authRateStore = new Map();
function authRateLimiter(req, res, next) {
    const maxAttempts = Number(process.env.AUTH_RATE_LIMIT_MAX) || 40;
    const windowMs = 15 * 60 * 1000;
    const key = req.ip || req.socket?.remoteAddress || "unknown";
    const now = Date.now();

    const entry = authRateStore.get(key);
    if (!entry || now > entry.resetAt) {
        authRateStore.set(key, { count: 1, resetAt: now + windowMs });
        return next();
    }

    entry.count += 1;
    if (entry.count > maxAttempts) {
        return res.status(429).json({
            error: "Too many authentication attempts. Please try again in a few minutes."
        });
    }
    next();
}

const VALID_PROJECT_STATUSES = new Set([
    "Not Started",
    "In Progress",
    "Paused",
    "Completed"
]);

const VALID_PROJECT_CATEGORIES = new Set([
    "Work",
    "Study",
    "Personal",
    "Coding",
    "Other"
]);

const VALID_PROJECT_PRIORITIES = new Set([
    "Low",
    "Medium",
    "High"
]);

const VALID_TASK_STATUSES = new Set([
    "todo",
    "in-progress",
    "done"
]);

const VALID_TASK_PRIORITIES = new Set([
    "Low",
    "Medium",
    "High",
    "Urgent"
]);

const VALID_TASK_RECURRENCES = new Set([
    "none",
    "daily",
    "weekly",
    "monthly"
]);

const storage = multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
    filename: (_req, file, cb) => {
        const safeExt = path
            .extname(file.originalname || "")
            .replace(/[^a-zA-Z0-9.]/g, "")
            .slice(0, 16);
        cb(null, `${Date.now().toString(36)}-${crypto.randomBytes(8).toString("hex")}${safeExt}`);
    }
});

const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 }
});

function makeId() {
    return Date.now().toString(36) + crypto.randomBytes(6).toString("hex");
}

function clampText(value, maxLen, trim = true) {
    if (typeof value !== "string") return "";
    const text = trim ? value.trim() : value;
    return text.length > maxLen ? text.slice(0, maxLen) : text;
}

function isValidCalendarDate(dateStr) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
    const [year, month, day] = dateStr.split("-").map(Number);
    if (month < 1 || month > 12 || day < 1 || day > 31) return false;
    const dt = new Date(Date.UTC(year, month - 1, day));
    return (
        dt.getUTCFullYear() === year &&
        dt.getUTCMonth() === month - 1 &&
        dt.getUTCDate() === day
    );
}

function normalizeDate(value) {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    if (!/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return "";
    const datePart = trimmed.slice(0, 10);
    return isValidCalendarDate(datePart) ? datePart : "";
}

function parseOptionalDateInput(value, fieldLabel) {
    if (value === undefined || value === null || value === "") {
        return { ok: true, value: "" };
    }
    if (typeof value !== "string") {
        return { ok: false, error: `Invalid ${fieldLabel}. Expected YYYY-MM-DD.` };
    }
    const trimmed = value.trim();
    if (!trimmed) return { ok: true, value: "" };
    if (!isValidCalendarDate(trimmed)) {
        return { ok: false, error: `Invalid ${fieldLabel}. Please provide a valid calendar date (YYYY-MM-DD).` };
    }
    return { ok: true, value: trimmed };
}

function parseOptionalDueDateInput(value) {
    if (value === undefined || value === null || value === "") {
        return { ok: true, value: "" };
    }
    if (typeof value !== "string") {
        return { ok: false, error: "Invalid due date. Expected YYYY-MM-DD." };
    }
    const trimmed = value.trim();
    if (!trimmed) return { ok: true, value: "" };
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
        return isValidCalendarDate(trimmed)
            ? { ok: true, value: trimmed }
            : { ok: false, error: "Invalid due date. Please provide a valid calendar date (YYYY-MM-DD)." };
    }
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
        const datePart = trimmed.slice(0, 10);
        const [hh, mm] = trimmed.slice(11, 16).split(":").map(Number);
        if (isValidCalendarDate(datePart) && hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
            return { ok: true, value: trimmed.slice(0, 16) };
        }
    }
    return { ok: false, error: "Invalid due date. Please provide a valid calendar date (YYYY-MM-DD)." };
}

function getTodayDateKey() {
    return new Date().toISOString().slice(0, 10);
}

function addDaysToDateKey(dateKey, days) {
    const [y, m, d] = dateKey.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + days));
    return dt.toISOString().slice(0, 10);
}

function normalizeMilestones(list) {
    if (!Array.isArray(list)) return [];
    return list
        .filter(item => item && typeof item.title === "string" && item.title.trim())
        .slice(0, 100)
        .map(item => ({
            id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : makeId(),
            title: clampText(item.title, 200),
            completed: Boolean(item.completed)
        }));
}

function normalizeAttachments(list) {
    if (!Array.isArray(list)) return [];
    return list
        .filter(item => item && typeof item.url === "string" && item.url.trim())
        .map(item => ({
            id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : makeId(),
            name: clampText(item.name, 160) || "Attachment",
            url: item.url.trim(),
            uploadedAt: typeof item.uploadedAt === "string" ? item.uploadedAt : new Date().toISOString()
        }));
}

function normalizeProject(project) {
    return {
        id: typeof project.id === "string" && project.id.trim() ? project.id.trim() : makeId(),
        name: clampText(project.name, 120) || "Untitled Project",
        description: clampText(project.description, 2000),
        status: VALID_PROJECT_STATUSES.has(project.status) ? project.status : "Not Started",
        category: VALID_PROJECT_CATEGORIES.has(project.category) ? project.category : "Personal",
        priority: VALID_PROJECT_PRIORITIES.has(project.priority) ? project.priority : "Medium",
        startDate: normalizeDate(project.startDate),
        deadline: normalizeDate(project.deadline),
        milestones: normalizeMilestones(project.milestones),
        notes: clampText(project.notes, 10000, false),
        attachments: normalizeAttachments(project.attachments),
        archived: Boolean(project.archived),
        createdAt: project.createdAt || new Date().toISOString(),
        updatedAt: project.updatedAt || project.createdAt || new Date().toISOString()
    };
}

function normalizeDueDate(value) {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(trimmed)) {
        const datePart = trimmed.slice(0, 10);
        const [hh, mm] = trimmed.slice(11, 16).split(":").map(Number);
        if (isValidCalendarDate(datePart) && hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) {
            return trimmed.slice(0, 16);
        }
        return "";
    }
    return /^\d{4}-\d{2}-\d{2}/.test(trimmed) && isValidCalendarDate(trimmed.slice(0, 10))
        ? trimmed.slice(0, 10)
        : "";
}

function computeNextDueDate(dueDate, recurring) {
    if (!VALID_TASK_RECURRENCES.has(recurring) || recurring === "none") {
        return normalizeDueDate(dueDate);
    }

    const normalized = normalizeDueDate(dueDate);
    const datePart = normalized ? normalized.slice(0, 10) : new Date().toISOString().slice(0, 10);
    const timePart = normalized.length > 10 ? normalized.slice(10) : "";

    const [year, month, day] = datePart.split("-").map(Number);
    const dt = new Date(Date.UTC(year, month - 1, day));

    if (recurring === "daily") {
        dt.setUTCDate(dt.getUTCDate() + 1);
    } else if (recurring === "weekly") {
        dt.setUTCDate(dt.getUTCDate() + 7);
    } else if (recurring === "monthly") {
        const nextMonthTotal = (month - 1) + 1;
        const targetYear = year + Math.floor(nextMonthTotal / 12);
        const targetMonth = nextMonthTotal % 12;
        const maxDay = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
        dt.setUTCFullYear(targetYear, targetMonth, Math.min(day, maxDay));
    }

    const yyyy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    const dd = String(dt.getUTCDate()).padStart(2, "0");
    return `${yyyy}-${mm}-${dd}${timePart}`;
}

function normalizeTask(task, fallbackIndex = 0) {
    const rawTitle = typeof task.title === "string" && task.title.trim()
        ? task.title.trim()
        : (typeof task.text === "string" ? task.text.trim() : "");
    const title = rawTitle || "Untitled Task";

    let status = VALID_TASK_STATUSES.has(task.status)
        ? task.status
        : (task.completed ? "done" : "todo");
    const completed = status === "done";

    return {
        id: typeof task.id === "string" && task.id.trim() ? task.id.trim() : makeId(),
        title: clampText(title, 200),
        text: clampText(title, 200),
        description: clampText(task.description, 2000),
        status,
        completed,
        order: typeof task.order === "number" && Number.isFinite(task.order) ? task.order : fallbackIndex,
        dueDate: normalizeDueDate(task.dueDate),
        priority: VALID_TASK_PRIORITIES.has(task.priority) ? task.priority : "Medium",
        category: VALID_PROJECT_CATEGORIES.has(task.category) ? task.category : "Personal",
        projectId: typeof task.projectId === "string" && task.projectId.trim() ? task.projectId.trim() : null,
        subtasks: normalizeMilestones(task.subtasks),
        recurring: VALID_TASK_RECURRENCES.has(task.recurring) ? task.recurring : "none",
        reminder: Boolean(task.reminder),
        reminderTime: typeof task.reminderTime === "string" && /^\d{2}:\d{2}/.test(task.reminderTime.trim())
            ? task.reminderTime.trim().slice(0, 5)
            : "",
        recurrenceSpawned: Boolean(task.recurrenceSpawned),
        createdAt: task.createdAt || new Date().toISOString(),
        updatedAt: task.updatedAt || task.createdAt || new Date().toISOString()
    };
}

function sortTasksByOrder(tasks) {
    return [...tasks].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

function removeAttachmentFile(attachment) {
    const rawTarget = attachment?.url ? path.basename(attachment.url) : "";
    if (!rawTarget) return;

    const fullPath = path.resolve(UPLOADS_DIR, rawTarget);
    if (!fullPath.startsWith(UPLOADS_DIR + path.sep)) return;

    if (fs.existsSync(fullPath)) {
        try {
            fs.unlinkSync(fullPath);
        } catch (err) {
            console.error("Failed to remove upload file:", err.message);
        }
    }
}

function readUsers() {
    if (!fs.existsSync(USERS_FILE)) return [];
    const raw = fs.readFileSync(USERS_FILE, "utf8");
    if (!raw.trim()) return [];
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) {
        throw new Error("User storage format is invalid.");
    }
    return data;
}

function writeUsers(users) {
    const dir = path.dirname(USERS_FILE);
    fs.mkdirSync(dir, { recursive: true });
    const tmpFile = path.join(dir, `${path.basename(USERS_FILE)}.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`);
    try {
        fs.writeFileSync(tmpFile, JSON.stringify(users, null, 2), "utf8");
        fs.renameSync(tmpFile, USERS_FILE);
    } catch (err) {
        if (fs.existsSync(tmpFile)) {
            try { fs.unlinkSync(tmpFile); } catch {}
        }
        throw err;
    }
}

function normalizeNotification(notification) {
    return {
        id: typeof notification.id === "string" && notification.id.trim() ? notification.id.trim() : makeId(),
        dedupeKey: typeof notification.dedupeKey === "string" ? notification.dedupeKey : "",
        type: typeof notification.type === "string" ? notification.type : "reminder",
        severity: notification.severity === "overdue" || notification.severity === "today" ? notification.severity : "upcoming",
        entityType: notification.entityType === "project" ? "project" : "task",
        entityId: typeof notification.entityId === "string" ? notification.entityId : "",
        title: clampText(notification.title, 200) || "Reminder",
        message: clampText(notification.message, 300) || "",
        dueDate: normalizeDate(notification.dueDate),
        read: Boolean(notification.read),
        readAt: typeof notification.readAt === "string" ? notification.readAt : null,
        createdAt: typeof notification.createdAt === "string" ? notification.createdAt : new Date().toISOString()
    };
}

function syncUserNotifications(user) {
    ensureUserWorkspace(user);
    const todayKey = getTodayDateKey();
    const soonKey = addDaysToDateKey(todayKey, 3);
    const desiredAlerts = [];

    user.tasks.forEach(task => {
        if (task.completed || task.status === "done" || !task.dueDate) return;
        const dueKey = task.dueDate.slice(0, 10);
        if (!isValidCalendarDate(dueKey)) return;

        if (dueKey < todayKey) {
            desiredAlerts.push({
                dedupeKey: `task:${task.id}:overdue:${dueKey}`,
                type: "task-overdue",
                severity: "overdue",
                entityType: "task",
                entityId: task.id,
                title: task.title,
                message: `Task is overdue (was due ${dueKey})`,
                dueDate: dueKey
            });
        } else if (dueKey === todayKey) {
            desiredAlerts.push({
                dedupeKey: `task:${task.id}:today:${dueKey}`,
                type: "task-due-today",
                severity: "today",
                entityType: "task",
                entityId: task.id,
                title: task.title,
                message: `Task is due today (${dueKey})`,
                dueDate: dueKey
            });
        } else if (dueKey <= soonKey) {
            desiredAlerts.push({
                dedupeKey: `task:${task.id}:upcoming:${dueKey}`,
                type: "task-upcoming",
                severity: "upcoming",
                entityType: "task",
                entityId: task.id,
                title: task.title,
                message: `Task deadline approaching (${dueKey})`,
                dueDate: dueKey
            });
        }
    });

    user.projects.forEach(project => {
        if (project.archived || project.status === "Completed" || !project.deadline) return;
        const deadlineKey = project.deadline.slice(0, 10);
        if (!isValidCalendarDate(deadlineKey)) return;

        if (deadlineKey < todayKey) {
            desiredAlerts.push({
                dedupeKey: `project:${project.id}:overdue:${deadlineKey}`,
                type: "project-overdue",
                severity: "overdue",
                entityType: "project",
                entityId: project.id,
                title: project.name,
                message: `Project deadline passed (${deadlineKey})`,
                dueDate: deadlineKey
            });
        } else if (deadlineKey === todayKey) {
            desiredAlerts.push({
                dedupeKey: `project:${project.id}:today:${deadlineKey}`,
                type: "project-due-today",
                severity: "today",
                entityType: "project",
                entityId: project.id,
                title: project.name,
                message: `Project deadline is today (${deadlineKey})`,
                dueDate: deadlineKey
            });
        } else if (deadlineKey <= soonKey) {
            desiredAlerts.push({
                dedupeKey: `project:${project.id}:upcoming:${deadlineKey}`,
                type: "project-upcoming",
                severity: "upcoming",
                entityType: "project",
                entityId: project.id,
                title: project.name,
                message: `Project deadline approaching (${deadlineKey})`,
                dueDate: deadlineKey
            });
        }
    });

    const activeKeys = new Set(desiredAlerts.map(a => a.dedupeKey));
    const beforeJson = JSON.stringify(user.notifications);

    // Keep existing notifications that are still active (preserving read state & avoiding duplicates)
    const existingByKey = new Map();
    const kept = [];
    user.notifications.forEach(n => {
        if (n.dedupeKey && activeKeys.has(n.dedupeKey) && !existingByKey.has(n.dedupeKey)) {
            existingByKey.set(n.dedupeKey, n);
            kept.push(n);
        }
    });

    desiredAlerts.forEach(alert => {
        if (!existingByKey.has(alert.dedupeKey)) {
            kept.push(normalizeNotification({
                id: makeId(),
                ...alert,
                read: false,
                readAt: null,
                createdAt: new Date().toISOString()
            }));
        }
    });

    const severityRank = { overdue: 0, today: 1, upcoming: 2 };
    kept.sort((a, b) => {
        if (a.read !== b.read) return Number(a.read) - Number(b.read);
        const sDiff = (severityRank[a.severity] ?? 3) - (severityRank[b.severity] ?? 3);
        if (sDiff !== 0) return sDiff;
        return (a.dueDate || "").localeCompare(b.dueDate || "");
    });

    user.notifications = kept;
    return JSON.stringify(user.notifications) !== beforeJson;
}

function ensureUserWorkspace(user) {
    user.projects = Array.isArray(user.projects)
        ? user.projects.map(normalizeProject)
        : [];
    user.tasks = Array.isArray(user.tasks)
        ? sortTasksByOrder(user.tasks.map((t, idx) => normalizeTask(t, idx)))
        : [];
    if (!Array.isArray(user.recoveryHistory)) user.recoveryHistory = [];
    user.notifications = Array.isArray(user.notifications)
        ? user.notifications.map(normalizeNotification)
        : [];
    return user;
}

function computeRecoveryStreak(recoveryHistory) {
    if (!Array.isArray(recoveryHistory) || !recoveryHistory.length) return 0;

    const dateKeys = Array.from(
        new Set(
            recoveryHistory
                .map(entry => (entry?.createdAt ? String(entry.createdAt).slice(0, 10) : ""))
                .filter(key => /^\d{4}-\d{2}-\d{2}$/.test(key))
        )
    ).sort((a, b) => b.localeCompare(a));

    if (!dateKeys.length) return 0;

    const todayKey = new Date().toISOString().slice(0, 10);
    const yesterdayKey = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

    if (dateKeys[0] !== todayKey && dateKeys[0] !== yesterdayKey) {
        return 0;
    }

    let streak = 1;
    let currentTime = Date.parse(`${dateKeys[0]}T00:00:00Z`);

    for (let i = 1; i < dateKeys.length; i++) {
        const expectedPrev = new Date(currentTime - 86400000).toISOString().slice(0, 10);
        if (dateKeys[i] === expectedPrev) {
            streak++;
            currentTime -= 86400000;
        } else {
            break;
        }
    }

    return streak;
}

function buildDashboardPayload(user) {
    ensureUserWorkspace(user);
    const completedTasks = user.tasks.filter(t => t.completed).length;
    const pendingTasks = user.tasks.length - completedTasks;
    const activeProjectsCount = user.projects.filter(p => !p.archived).length;
    const unreadNotificationCount = user.notifications.filter(n => !n.read).length;

    return {
        user: {
            id: user.id,
            username: user.username,
            email: user.email
        },
        summary: {
            totalProjects: activeProjectsCount,
            archivedProjects: user.projects.length - activeProjectsCount,
            totalTasks: user.tasks.length,
            completedTasks,
            pendingTasks,
            totalRecoveries: user.recoveryHistory.length,
            recoveryStreak: computeRecoveryStreak(user.recoveryHistory),
            unreadNotifications: unreadNotificationCount
        },
        projects: user.projects,
        tasks: user.tasks,
        notifications: user.notifications,
        recoveryHistory: user.recoveryHistory
    };
}

function getAuthenticatedUserRecord(req, res) {
    let users;
    try {
        users = readUsers();
    } catch (err) {
        console.error("Storage read error:", err.message);
        res.status(500).json({ error: "Server storage could not be read." });
        return null;
    }

    const index = users.findIndex(u => u.id === req.user.id);
    if (index === -1) {
        res.status(401).json({
            error: "Account not found. Please log in again."
        });
        return null;
    }

    const user = ensureUserWorkspace(users[index]);
    return { users, user, index };
}

function createAuthResponse(user) {
    const safeUser = {
        id: user.id,
        username: user.username,
        email: user.email
    };
    const token = jwt.sign(safeUser, JWT_SECRET, { expiresIn: "7d" });
    return { token, user: safeUser };
}

function authenticateToken(req, res, next) {
    const authHeader = req.headers.authorization || "";
    if (!authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
            error: "Authentication required. Please log in."
        });
    }

    const token = authHeader.slice(7).trim();
    if (!token) {
        return res.status(401).json({
            error: "Authentication required. Please log in."
        });
    }

    try {
        req.user = jwt.verify(token, JWT_SECRET);
        next();
    } catch {
        return res.status(401).json({
            error: "Invalid or expired session. Please log in again."
        });
    }
}

app.post("/api/register", authRateLimiter, async (req, res) => {
    try {
        const { username, email, password } = req.body || {};
        const cleanUsername = typeof username === "string" ? username.trim() : "";
        const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";

        if (!cleanUsername && !cleanEmail) {
            return res.status(400).json({
                error: "Please provide a username or email."
            });
        }

        if (cleanEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({
                error: "Please enter a valid email address."
            });
        }

        if (typeof password !== "string" || password.length < 6) {
            return res.status(400).json({
                error: "Password must be at least 6 characters long."
            });
        }

        const existingUsers = readUsers();
        const duplicate = existingUsers.find(u =>
            (cleanEmail && u.email && u.email.toLowerCase() === cleanEmail) ||
            (cleanUsername && u.username && u.username.toLowerCase() === cleanUsername.toLowerCase())
        );

        if (duplicate) {
            return res.status(409).json({
                error: "An account with that username or email already exists."
            });
        }

        const passwordHash = await bcrypt.hash(password, 10);
        const users = readUsers();
        const stillDuplicate = users.find(u =>
            (cleanEmail && u.email && u.email.toLowerCase() === cleanEmail) ||
            (cleanUsername && u.username && u.username.toLowerCase() === cleanUsername.toLowerCase())
        );

        if (stillDuplicate) {
            return res.status(409).json({
                error: "An account with that username or email already exists."
            });
        }

        const newUser = {
            id: makeId(),
            username: cleanUsername || cleanEmail.split("@")[0],
            email: cleanEmail,
            passwordHash,
            projects: [],
            tasks: [],
            notifications: [],
            recoveryHistory: [],
            createdAt: new Date().toISOString()
        };

        users.push(newUser);
        writeUsers(users);

        res.status(201).json(createAuthResponse(newUser));
    } catch (error) {
        console.error("Registration error:", error.message);
        res.status(500).json({
            error: "Unable to create account. Please try again."
        });
    }
});

app.post("/api/login", authRateLimiter, async (req, res) => {
    try {
        const { identifier, email, username, password } = req.body || {};
        const rawIdentifier = identifier || email || username || "";
        const loginId = typeof rawIdentifier === "string" ? rawIdentifier.trim().toLowerCase() : "";

        if (!loginId || typeof password !== "string" || !password) {
            return res.status(400).json({
                error: "Please enter your username/email and password."
            });
        }

        const users = readUsers();
        const user = users.find(u =>
            (u.email && u.email.toLowerCase() === loginId) ||
            (u.username && u.username.toLowerCase() === loginId)
        );

        if (!user) {
            return res.status(401).json({
                error: "Invalid username/email or password."
            });
        }

        const validPassword = await bcrypt.compare(password, user.passwordHash);
        if (!validPassword) {
            return res.status(401).json({
                error: "Invalid username/email or password."
            });
        }

        res.json(createAuthResponse(user));
    } catch (error) {
        console.error("Login error:", error.message);
        res.status(500).json({
            error: "Unable to log in. Please try again."
        });
    }
});

app.get("/api/me", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;
    res.json({
        user: {
            id: record.user.id,
            username: record.user.username,
            email: record.user.email
        }
    });
});

app.get("/api/dashboard", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;
    if (syncUserNotifications(record.user)) {
        writeUsers(record.users);
    }
    res.json(buildDashboardPayload(record.user));
});

app.get("/api/notifications", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;
    if (syncUserNotifications(record.user)) {
        writeUsers(record.users);
    }
    const unreadCount = record.user.notifications.filter(n => !n.read).length;
    res.json({
        notifications: record.user.notifications,
        unreadCount
    });
});

function handleMarkNotificationRead(req, res) {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const notification = record.user.notifications.find(n => n.id === req.params.id);
    if (!notification) {
        return res.status(404).json({ error: "Notification not found." });
    }

    notification.read = req.body?.read !== undefined ? Boolean(req.body.read) : true;
    notification.readAt = notification.read ? new Date().toISOString() : null;
    writeUsers(record.users);

    res.json({
        notification,
        unreadCount: record.user.notifications.filter(n => !n.read).length
    });
}

app.patch("/api/notifications/:id/read", authenticateToken, handleMarkNotificationRead);
app.put("/api/notifications/:id/read", authenticateToken, handleMarkNotificationRead);

function handleMarkAllNotificationsRead(req, res) {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const now = new Date().toISOString();
    record.user.notifications.forEach(n => {
        if (!n.read) {
            n.read = true;
            n.readAt = now;
        }
    });
    writeUsers(record.users);

    res.json({
        notifications: record.user.notifications,
        unreadCount: 0
    });
}

app.patch("/api/notifications/read-all", authenticateToken, handleMarkAllNotificationsRead);
app.put("/api/notifications/read-all", authenticateToken, handleMarkAllNotificationsRead);
app.post("/api/notifications/read-all", authenticateToken, handleMarkAllNotificationsRead);

app.get("/api/calendar", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const { month, start, end } = req.query || {};
    let rangeStart = "";
    let rangeEnd = "";

    if (typeof month === "string" && /^\d{4}-\d{2}$/.test(month.trim())) {
        const [y, m] = month.trim().split("-").map(Number);
        if (m >= 1 && m <= 12) {
            const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
            rangeStart = `${month.trim()}-01`;
            rangeEnd = `${month.trim()}-${String(lastDay).padStart(2, "0")}`;
        }
    } else {
        if (typeof start === "string" && isValidCalendarDate(start.trim())) {
            rangeStart = start.trim();
        }
        if (typeof end === "string" && isValidCalendarDate(end.trim())) {
            rangeEnd = end.trim();
        }
    }

    const inRange = dateStr => {
        if (!dateStr) return false;
        const key = dateStr.slice(0, 10);
        if (rangeStart && key < rangeStart) return false;
        if (rangeEnd && key > rangeEnd) return false;
        return true;
    };

    const taskEvents = record.user.tasks
        .filter(t => t.dueDate && inRange(t.dueDate))
        .map(t => ({
            id: t.id,
            type: "task",
            date: t.dueDate.slice(0, 10),
            dueDate: t.dueDate,
            title: t.title,
            status: t.status,
            completed: t.completed,
            priority: t.priority,
            category: t.category,
            projectId: t.projectId
        }));

    const projectEvents = record.user.projects
        .filter(p => !p.archived && p.deadline && inRange(p.deadline))
        .map(p => ({
            id: p.id,
            type: "project_deadline",
            date: p.deadline,
            deadline: p.deadline,
            title: p.name,
            status: p.status,
            priority: p.priority,
            category: p.category
        }));

    const events = [...taskEvents, ...projectEvents].sort((a, b) =>
        a.date.localeCompare(b.date)
    );

    res.json({
        events,
        tasks: taskEvents,
        projectDeadlines: projectEvents
    });
});

app.get("/api/projects", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;
    res.json({ projects: record.user.projects });
});

app.post("/api/projects", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const {
        name,
        description,
        status,
        category,
        priority,
        startDate,
        deadline,
        milestones,
        notes,
        archived
    } = req.body || {};

    const cleanName = clampText(name, 120);
    if (!cleanName) {
        return res.status(400).json({ error: "Please enter a project name." });
    }

    const parsedStart = parseOptionalDateInput(startDate, "start date");
    if (!parsedStart.ok) return res.status(400).json({ error: parsedStart.error });

    const parsedDeadline = parseOptionalDateInput(deadline, "deadline");
    if (!parsedDeadline.ok) return res.status(400).json({ error: parsedDeadline.error });

    if (parsedStart.value && parsedDeadline.value && parsedDeadline.value < parsedStart.value) {
        return res.status(400).json({ error: "Project deadline cannot be earlier than the start date." });
    }

    const now = new Date().toISOString();
    const project = normalizeProject({
        id: makeId(),
        name: cleanName,
        description: clampText(description, 2000),
        status: VALID_PROJECT_STATUSES.has(status) ? status : "Not Started",
        category,
        priority,
        startDate: parsedStart.value,
        deadline: parsedDeadline.value,
        milestones,
        notes: clampText(notes, 10000, false),
        attachments: [],
        archived: Boolean(archived),
        createdAt: now,
        updatedAt: now
    });

    record.user.projects.push(project);
    syncUserNotifications(record.user);
    writeUsers(record.users);

    res.status(201).json({ project });
});

app.put("/api/projects/:id", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const project = record.user.projects.find(p => p.id === req.params.id);
    if (!project) {
        return res.status(404).json({ error: "Project not found." });
    }

    const {
        name,
        description,
        status,
        category,
        priority,
        startDate,
        deadline,
        milestones,
        notes,
        archived
    } = req.body || {};

    if (name !== undefined) {
        const cleanName = clampText(name, 120);
        if (!cleanName) {
            return res.status(400).json({ error: "Project name cannot be empty." });
        }
        project.name = cleanName;
    }

    if (description !== undefined) {
        project.description = clampText(description, 2000);
    }

    if (status !== undefined) {
        if (!VALID_PROJECT_STATUSES.has(status)) {
            return res.status(400).json({ error: "Invalid project status." });
        }
        project.status = status;
    }

    if (category !== undefined) {
        if (!VALID_PROJECT_CATEGORIES.has(category)) {
            return res.status(400).json({ error: "Invalid project category." });
        }
        project.category = category;
    }

    if (priority !== undefined) {
        if (!VALID_PROJECT_PRIORITIES.has(priority)) {
            return res.status(400).json({ error: "Invalid project priority." });
        }
        project.priority = priority;
    }

    let nextStart = project.startDate;
    let nextDeadline = project.deadline;

    if (startDate !== undefined) {
        const parsedStart = parseOptionalDateInput(startDate, "start date");
        if (!parsedStart.ok) return res.status(400).json({ error: parsedStart.error });
        nextStart = parsedStart.value;
    }

    if (deadline !== undefined) {
        const parsedDeadline = parseOptionalDateInput(deadline, "deadline");
        if (!parsedDeadline.ok) return res.status(400).json({ error: parsedDeadline.error });
        nextDeadline = parsedDeadline.value;
    }

    if (nextStart && nextDeadline && nextDeadline < nextStart) {
        return res.status(400).json({ error: "Project deadline cannot be earlier than the start date." });
    }

    project.startDate = nextStart;
    project.deadline = nextDeadline;

    if (milestones !== undefined) {
        project.milestones = normalizeMilestones(milestones);
    }

    if (notes !== undefined) {
        project.notes = clampText(notes, 10000, false);
    }

    if (typeof archived === "boolean") {
        project.archived = archived;
    }

    project.updatedAt = new Date().toISOString();
    syncUserNotifications(record.user);
    writeUsers(record.users);

    res.json({ project });
});

function handleArchiveToggle(req, res) {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const project = record.user.projects.find(p => p.id === req.params.id);
    if (!project) {
        return res.status(404).json({ error: "Project not found." });
    }

    const nextArchived =
        typeof req.body?.archived === "boolean"
            ? req.body.archived
            : !project.archived;

    project.archived = nextArchived;
    project.updatedAt = new Date().toISOString();
    syncUserNotifications(record.user);
    writeUsers(record.users);

    res.json({ project });
}

app.patch("/api/projects/:id/archive", authenticateToken, handleArchiveToggle);
app.put("/api/projects/:id/archive", authenticateToken, handleArchiveToggle);

app.post("/api/projects/:id/milestones", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const project = record.user.projects.find(p => p.id === req.params.id);
    if (!project) {
        return res.status(404).json({ error: "Project not found." });
    }

    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    if (!title) {
        return res.status(400).json({ error: "Please enter a milestone title." });
    }

    const milestone = {
        id: makeId(),
        title,
        completed: false
    };

    project.milestones.push(milestone);
    project.updatedAt = new Date().toISOString();
    writeUsers(record.users);

    res.status(201).json({ milestone, project });
});

app.put("/api/projects/:id/milestones/:milestoneId", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const project = record.user.projects.find(p => p.id === req.params.id);
    if (!project) {
        return res.status(404).json({ error: "Project not found." });
    }

    const milestone = project.milestones.find(m => m.id === req.params.milestoneId);
    if (!milestone) {
        return res.status(404).json({ error: "Milestone not found." });
    }

    if (typeof req.body?.completed === "boolean") {
        milestone.completed = req.body.completed;
    } else if (req.body?.completed === undefined && req.body?.title === undefined) {
        milestone.completed = !milestone.completed;
    }

    if (req.body?.title !== undefined) {
        const cleanTitle = typeof req.body.title === "string" ? req.body.title.trim() : "";
        if (!cleanTitle) {
            return res.status(400).json({ error: "Milestone title cannot be empty." });
        }
        milestone.title = cleanTitle;
    }

    project.updatedAt = new Date().toISOString();
    writeUsers(record.users);

    res.json({ milestone, project });
});

app.delete("/api/projects/:id/milestones/:milestoneId", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const project = record.user.projects.find(p => p.id === req.params.id);
    if (!project) {
        return res.status(404).json({ error: "Project not found." });
    }

    const exists = project.milestones.some(m => m.id === req.params.milestoneId);
    if (!exists) {
        return res.status(404).json({ error: "Milestone not found." });
    }

    project.milestones = project.milestones.filter(m => m.id !== req.params.milestoneId);
    project.updatedAt = new Date().toISOString();
    writeUsers(record.users);

    res.json({ deletedId: req.params.milestoneId, project });
});

function requireOwnedProject(req, res, next) {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const project = record.user.projects.find(p => p.id === req.params.id);
    if (!project) {
        return res.status(404).json({ error: "Project not found." });
    }

    next();
}

app.post(
    "/api/projects/:id/attachments",
    authenticateToken,
    requireOwnedProject,
    upload.single("file"),
    (req, res) => {
        if (!req.file) {
            return res.status(400).json({ error: "Please choose a file to upload." });
        }

        const record = getAuthenticatedUserRecord(req, res);
        if (!record) return;

        const project = record.user.projects.find(p => p.id === req.params.id);
        if (!project) {
            removeAttachmentFile({ url: `/uploads/${req.file.filename}` });
            return res.status(404).json({ error: "Project not found." });
        }

        const attachment = {
            id: makeId(),
            name: path.basename(req.file.originalname || "attachment"),
            url: `/uploads/${req.file.filename}`,
            uploadedAt: new Date().toISOString()
        };

        project.attachments.push(attachment);
        project.updatedAt = new Date().toISOString();
        writeUsers(record.users);

        res.status(201).json({ attachment, project });
    }
);

app.delete("/api/projects/:id/attachments/:attachmentId", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const project = record.user.projects.find(p => p.id === req.params.id);
    if (!project) {
        return res.status(404).json({ error: "Project not found." });
    }

    const attachment = project.attachments.find(a => a.id === req.params.attachmentId);
    if (!attachment) {
        return res.status(404).json({ error: "Attachment not found." });
    }

    removeAttachmentFile(attachment);
    project.attachments = project.attachments.filter(a => a.id !== req.params.attachmentId);
    project.updatedAt = new Date().toISOString();
    writeUsers(record.users);

    res.json({ deletedId: req.params.attachmentId, project });
});

app.delete("/api/projects/:id", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const project = record.user.projects.find(p => p.id === req.params.id);
    if (!project) {
        return res.status(404).json({ error: "Project not found." });
    }

    project.attachments.forEach(removeAttachmentFile);
    record.user.projects = record.user.projects.filter(p => p.id !== req.params.id);
    record.user.tasks.forEach(t => {
        if (t.projectId === req.params.id) t.projectId = null;
    });

    syncUserNotifications(record.user);
    writeUsers(record.users);
    res.json({ deletedId: req.params.id });
});

function filterAndSortTasks(taskList, query = {}) {
    const search = typeof query.search === "string" ? query.search.trim().toLowerCase() : "";
    const projectId = typeof query.projectId === "string" ? query.projectId.trim() : "";
    const priority = typeof query.priority === "string" ? query.priority.trim() : "";
    const category = typeof query.category === "string" ? query.category.trim() : "";
    const status = typeof query.status === "string" ? query.status.trim() : "";
    const due = typeof query.due === "string" ? query.due.trim() : "";
    const sortBy = typeof query.sortBy === "string" ? query.sortBy.trim() : "order";
    const sortDir = query.sortDir === "desc" ? -1 : 1;

    const todayKey = getTodayDateKey();
    const soonKey = addDaysToDateKey(todayKey, 7);

    const filtered = taskList.filter(task => {
        if (search) {
            const hay = `${task.title || task.text} ${task.description || ""}`.toLowerCase();
            if (!hay.includes(search)) return false;
        }
        if (projectId === "__general__") {
            if (task.projectId) return false;
        } else if (projectId && task.projectId !== projectId) {
            return false;
        }
        if (priority && task.priority !== priority) return false;
        if (category && task.category !== category) return false;
        if (status && task.status !== status) return false;
        if (due) {
            const dueKey = task.dueDate ? task.dueDate.slice(0, 10) : "";
            if (due === "overdue") {
                if (!dueKey || dueKey >= todayKey || task.completed || task.status === "done") return false;
            } else if (due === "today") {
                if (dueKey !== todayKey) return false;
            } else if (due === "upcoming") {
                if (!dueKey || dueKey < todayKey || dueKey > soonKey) return false;
            } else if (due === "none") {
                if (dueKey) return false;
            }
        }
        return true;
    });

    const priorityRank = { Urgent: 0, High: 1, Medium: 2, Low: 3 };
    return [...filtered].sort((a, b) => {
        if (sortBy === "deadline") {
            const aDue = a.dueDate || "9999-99-99";
            const bDue = b.dueDate || "9999-99-99";
            if (!a.dueDate && !b.dueDate) return (a.order ?? 0) - (b.order ?? 0);
            if (!a.dueDate) return 1;
            if (!b.dueDate) return -1;
            return aDue.localeCompare(bDue) * sortDir;
        }
        if (sortBy === "priority") {
            const diff = (priorityRank[a.priority] ?? 2) - (priorityRank[b.priority] ?? 2);
            return diff !== 0 ? diff * sortDir : (a.order ?? 0) - (b.order ?? 0);
        }
        if (sortBy === "createdAt") {
            return (a.createdAt || "").localeCompare(b.createdAt || "") * sortDir;
        }
        return ((a.order ?? 0) - (b.order ?? 0)) * sortDir;
    });
}

app.get("/api/tasks/kanban", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const tasks = filterAndSortTasks(record.user.tasks, req.query);
    const columns = {
        todo: tasks.filter(t => t.status === "todo"),
        "in-progress": tasks.filter(t => t.status === "in-progress"),
        done: tasks.filter(t => t.status === "done")
    };

    res.json({
        columns,
        counts: {
            todo: columns.todo.length,
            "in-progress": columns["in-progress"].length,
            done: columns.done.length
        },
        tasks
    });
});

app.get("/api/tasks", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;
    res.json({ tasks: filterAndSortTasks(record.user.tasks, req.query) });
});

app.post("/api/tasks", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const {
        title,
        text,
        description,
        status,
        order,
        dueDate,
        priority,
        category,
        projectId,
        subtasks,
        recurring,
        reminder,
        reminderTime
    } = req.body || {};

    const cleanTitle = clampText(
        typeof title === "string" && title.trim() ? title : text,
        200
    );

    if (!cleanTitle) {
        return res.status(400).json({ error: "Please enter a task title first." });
    }

    const parsedDue = parseOptionalDueDateInput(dueDate);
    if (!parsedDue.ok) {
        return res.status(400).json({ error: parsedDue.error });
    }

    if (status !== undefined && !VALID_TASK_STATUSES.has(status)) {
        return res.status(400).json({ error: "Invalid task status." });
    }
    if (priority !== undefined && !VALID_TASK_PRIORITIES.has(priority)) {
        return res.status(400).json({ error: "Invalid task priority." });
    }
    if (category !== undefined && !VALID_PROJECT_CATEGORIES.has(category)) {
        return res.status(400).json({ error: "Invalid task category." });
    }
    if (recurring !== undefined && !VALID_TASK_RECURRENCES.has(recurring)) {
        return res.status(400).json({ error: "Invalid task recurrence." });
    }

    let cleanProjectId = null;
    if (projectId !== undefined && projectId !== null && projectId !== "") {
        if (typeof projectId !== "string" || !record.user.projects.some(p => p.id === projectId.trim())) {
            return res.status(400).json({ error: "Referenced project not found." });
        }
        cleanProjectId = projectId.trim();
    }

    const duplicate = record.user.tasks.some(t =>
        !t.completed &&
        t.title.toLowerCase() === cleanTitle.toLowerCase() &&
        t.projectId === cleanProjectId
    );
    if (duplicate) {
        return res.status(409).json({ error: "This task is already in your active task list." });
    }

    const maxOrder = record.user.tasks.reduce(
        (max, t) => Math.max(max, typeof t.order === "number" ? t.order : -1),
        -1
    );

    const now = new Date().toISOString();
    const task = normalizeTask({
        id: makeId(),
        title: cleanTitle,
        text: cleanTitle,
        description: clampText(description, 2000),
        status: VALID_TASK_STATUSES.has(status) ? status : "todo",
        order: typeof order === "number" && Number.isFinite(order) ? order : maxOrder + 1,
        dueDate: parsedDue.value,
        priority,
        category,
        projectId: cleanProjectId,
        subtasks,
        recurring,
        reminder,
        reminderTime,
        createdAt: now,
        updatedAt: now
    }, maxOrder + 1);

    record.user.tasks.push(task);
    syncUserNotifications(record.user);
    writeUsers(record.users);

    res.status(201).json({ task });
});

app.put("/api/tasks/reorder", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const { orderedIds, updates } = req.body || {};

    if (Array.isArray(updates)) {
        updates.forEach(item => {
            if (!item || typeof item.id !== "string") return;
            const task = record.user.tasks.find(t => t.id === item.id);
            if (!task) return;
            if (typeof item.order === "number" && Number.isFinite(item.order)) {
                task.order = item.order;
            }
            if (item.status !== undefined && VALID_TASK_STATUSES.has(item.status)) {
                task.status = item.status;
                task.completed = item.status === "done";
            }
            task.updatedAt = new Date().toISOString();
        });
    } else if (Array.isArray(orderedIds)) {
        const orderMap = new Map();
        orderedIds.forEach((id, idx) => {
            if (typeof id === "string" && !orderMap.has(id)) {
                orderMap.set(id, idx);
            }
        });
        let tail = orderMap.size;
        record.user.tasks.forEach(task => {
            if (orderMap.has(task.id)) {
                task.order = orderMap.get(task.id);
            } else {
                task.order = tail++;
            }
        });
    } else {
        return res.status(400).json({ error: "Provide orderedIds or updates array." });
    }

    record.user.tasks = sortTasksByOrder(record.user.tasks);
    syncUserNotifications(record.user);
    writeUsers(record.users);

    res.json({ tasks: record.user.tasks });
});

app.put("/api/tasks/:id", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const task = record.user.tasks.find(t => t.id === req.params.id);
    if (!task) {
        return res.status(404).json({ error: "Task not found." });
    }

    const wasDone = task.status === "done" || task.completed;
    const {
        title,
        text,
        description,
        status,
        completed,
        order,
        dueDate,
        priority,
        category,
        projectId,
        subtasks,
        recurring,
        reminder,
        reminderTime
    } = req.body || {};

    if (title !== undefined || text !== undefined) {
        const raw = title !== undefined ? title : text;
        const cleanTitle = clampText(raw, 200);
        if (!cleanTitle) {
            return res.status(400).json({ error: "Task title cannot be empty." });
        }
        task.title = cleanTitle;
        task.text = cleanTitle;
    }

    if (description !== undefined) {
        task.description = clampText(description, 2000);
    }

    if (status !== undefined) {
        if (!VALID_TASK_STATUSES.has(status)) {
            return res.status(400).json({ error: "Invalid task status." });
        }
        task.status = status;
        task.completed = status === "done";
    } else if (typeof completed === "boolean") {
        task.completed = completed;
        if (completed) {
            task.status = "done";
        } else if (task.status === "done") {
            task.status = "todo";
        }
    }

    if (typeof order === "number" && Number.isFinite(order)) {
        task.order = order;
    }

    if (dueDate !== undefined) {
        const parsedDue = parseOptionalDueDateInput(dueDate);
        if (!parsedDue.ok) {
            return res.status(400).json({ error: parsedDue.error });
        }
        task.dueDate = parsedDue.value;
    }

    if (priority !== undefined) {
        if (!VALID_TASK_PRIORITIES.has(priority)) {
            return res.status(400).json({ error: "Invalid task priority." });
        }
        task.priority = priority;
    }

    if (category !== undefined) {
        if (!VALID_PROJECT_CATEGORIES.has(category)) {
            return res.status(400).json({ error: "Invalid task category." });
        }
        task.category = category;
    }

    if (projectId !== undefined) {
        if (projectId === null || projectId === "") {
            task.projectId = null;
        } else if (typeof projectId === "string" && record.user.projects.some(p => p.id === projectId.trim())) {
            task.projectId = projectId.trim();
        } else {
            return res.status(400).json({ error: "Referenced project not found." });
        }
    }

    if (subtasks !== undefined) {
        task.subtasks = normalizeMilestones(subtasks);
    }

    if (recurring !== undefined) {
        if (!VALID_TASK_RECURRENCES.has(recurring)) {
            return res.status(400).json({ error: "Invalid task recurrence." });
        }
        task.recurring = recurring;
    }

    if (reminder !== undefined) {
        task.reminder = Boolean(reminder);
    }

    if (reminderTime !== undefined) {
        task.reminderTime = typeof reminderTime === "string" && /^\d{2}:\d{2}/.test(reminderTime.trim())
            ? reminderTime.trim().slice(0, 5)
            : "";
    }

    task.updatedAt = new Date().toISOString();

    let nextTask = null;
    if (!wasDone && task.status === "done" && task.recurring !== "none" && !task.recurrenceSpawned) {
        const maxOrder = record.user.tasks.reduce(
            (max, t) => Math.max(max, typeof t.order === "number" ? t.order : -1),
            -1
        );
        const now = new Date().toISOString();
        nextTask = normalizeTask({
            id: makeId(),
            title: task.title,
            text: task.title,
            description: task.description,
            status: "todo",
            completed: false,
            order: maxOrder + 1,
            dueDate: computeNextDueDate(task.dueDate, task.recurring),
            priority: task.priority,
            category: task.category,
            projectId: task.projectId,
            subtasks: task.subtasks.map(st => ({
                id: makeId(),
                title: st.title,
                completed: false
            })),
            recurring: task.recurring,
            reminder: task.reminder,
            reminderTime: task.reminderTime,
            recurrenceSpawned: false,
            createdAt: now,
            updatedAt: now
        }, maxOrder + 1);

        task.recurrenceSpawned = true;
        record.user.tasks.push(nextTask);
    }

    record.user.tasks = sortTasksByOrder(record.user.tasks);
    syncUserNotifications(record.user);
    writeUsers(record.users);

    res.json({ task, nextTask });
});

app.post("/api/tasks/:id/subtasks", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const task = record.user.tasks.find(t => t.id === req.params.id);
    if (!task) {
        return res.status(404).json({ error: "Task not found." });
    }

    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    if (!title) {
        return res.status(400).json({ error: "Please enter a subtask title." });
    }

    const subtask = {
        id: makeId(),
        title,
        completed: false
    };

    task.subtasks.push(subtask);
    task.updatedAt = new Date().toISOString();
    writeUsers(record.users);

    res.status(201).json({ subtask, task });
});

app.put("/api/tasks/:id/subtasks/:subtaskId", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const task = record.user.tasks.find(t => t.id === req.params.id);
    if (!task) {
        return res.status(404).json({ error: "Task not found." });
    }

    const subtask = task.subtasks.find(s => s.id === req.params.subtaskId);
    if (!subtask) {
        return res.status(404).json({ error: "Subtask not found." });
    }

    if (typeof req.body?.completed === "boolean") {
        subtask.completed = req.body.completed;
    } else if (req.body?.completed === undefined && req.body?.title === undefined) {
        subtask.completed = !subtask.completed;
    }

    if (req.body?.title !== undefined) {
        const cleanTitle = typeof req.body.title === "string" ? req.body.title.trim() : "";
        if (!cleanTitle) {
            return res.status(400).json({ error: "Subtask title cannot be empty." });
        }
        subtask.title = cleanTitle;
    }

    task.updatedAt = new Date().toISOString();
    writeUsers(record.users);

    res.json({ subtask, task });
});

app.delete("/api/tasks/:id/subtasks/:subtaskId", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const task = record.user.tasks.find(t => t.id === req.params.id);
    if (!task) {
        return res.status(404).json({ error: "Task not found." });
    }

    const exists = task.subtasks.some(s => s.id === req.params.subtaskId);
    if (!exists) {
        return res.status(404).json({ error: "Subtask not found." });
    }

    task.subtasks = task.subtasks.filter(s => s.id !== req.params.subtaskId);
    task.updatedAt = new Date().toISOString();
    writeUsers(record.users);

    res.json({ deletedId: req.params.subtaskId, task });
});

app.delete("/api/tasks/:id", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const exists = record.user.tasks.some(t => t.id === req.params.id);
    if (!exists) {
        return res.status(404).json({ error: "Task not found." });
    }

    record.user.tasks = record.user.tasks.filter(t => t.id !== req.params.id);
    syncUserNotifications(record.user);
    writeUsers(record.users);

    res.json({ deletedId: req.params.id });
});

app.get("/api/recoveries", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    res.json({
        recoveryHistory: record.user.recoveryHistory,
        recoveryStreak: computeRecoveryStreak(record.user.recoveryHistory)
    });
});

app.delete("/api/recoveries/:id", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const exists = record.user.recoveryHistory.some(r => r.id === req.params.id);
    if (!exists) {
        return res.status(404).json({ error: "Recovery session not found." });
    }

    record.user.recoveryHistory = record.user.recoveryHistory.filter(r => r.id !== req.params.id);
    writeUsers(record.users);

    res.json({
        deletedId: req.params.id,
        recoveryStreak: computeRecoveryStreak(record.user.recoveryHistory)
    });
});

app.post("/api/recover", authenticateToken, async (req, res) => {
    try {
        const record = getAuthenticatedUserRecord(req, res);
        if (!record) return;

        const { task, context, projectId } = req.body || {};

        if (!task || typeof task !== "string" || !task.trim()) {
            return res.status(400).json({
                error: "Please describe what you want help recovering."
            });
        }

        if (task.length > 500) {
            return res.status(400).json({
                error: "Please keep your message under 500 characters."
            });
        }

        const serverContext = {
            summary: {
                totalProjects: record.user.projects.length,
                totalTasks: record.user.tasks.length,
                completedTasks: record.user.tasks.filter(t => t.completed).length,
                pendingTasks: record.user.tasks.filter(t => !t.completed).length
            },
            projects: record.user.projects.map(project => ({
                id: project.id,
                name: project.name,
                description: project.description,
                status: project.status,
                priority: project.priority,
                deadline: project.deadline,
                notes: clampText(project.notes, 800, false),
                milestones: project.milestones,
                tasks: record.user.tasks
                    .filter(t => t.projectId === project.id)
                    .map(t => ({ text: t.text, completed: t.completed, priority: t.priority, dueDate: t.dueDate }))
            })),
            generalTasks: record.user.tasks
                .filter(t => !t.projectId)
                .map(t => ({ text: t.text, completed: t.completed, priority: t.priority, dueDate: t.dueDate }))
        };

        const safeContext = JSON.stringify(serverContext).slice(0, 12000);

        const completion = await groq.chat.completions.create({
            model: "openai/gpt-oss-120b",
            messages: [
                {
                    role: "system",
                    content: `
You are Magic Star, the friendly AI assistant inside ReStart AI.

Help users resume their saved projects and tasks.

Use the actual project and task information supplied.
Never invent completed tasks or claim suggestions are saved.
Prioritize existing pending tasks.
Suggest NEW tasks only when useful.
Keep advice practical and beginner-friendly.

Return ONLY valid JSON in exactly this format:

{
  "plan": "A friendly recovery plan with these headings: YOUR PROJECT AT A GLANCE, WHAT YOU HAVE ALREADY DONE, WHAT IS STILL PENDING, YOUR NEXT BEST ACTION, and A LITTLE REMINDER.",
  "suggestedTasks": [
    {
      "text": "A short, specific new task",
      "reason": "Why this task would be useful"
    }
  ]
}

Rules for suggestedTasks:
- Return 0 to 5 suggestions.
- Suggest tasks relevant to the user's actual project.
- Do not repeat existing tasks, including completed tasks.
- Do not suggest a task that is already pending.
- If there is no clear project context, return an empty array.
- Suggestions are ideas only, not saved tasks.
- Keep each task short and actionable.
`
                },
                {
                    role: "user",
                    content: `
SAVED PROJECTS AND TASKS:
${safeContext}

USER'S RECOVERY REQUEST:
${task.trim()}
`
                }
            ],
            temperature: 0.4,
            max_tokens: 1400
        });

        const raw = completion.choices[0]?.message?.content || "";

        const cleaned = raw
            .replace(/^```json\s*/i, "")
            .replace(/^```\s*/, "")
            .replace(/\s*```$/, "")
            .trim();

        const result = JSON.parse(cleaned);

        if (typeof result.plan !== "string") {
            throw new Error("AI returned an invalid recovery plan.");
        }

        const suggestedTasks = Array.isArray(result.suggestedTasks)
            ? result.suggestedTasks
                .filter(item =>
                    item &&
                    typeof item.text === "string" &&
                    item.text.trim()
                )
                .slice(0, 5)
                .map(item => ({
                    text: item.text.trim(),
                    reason: typeof item.reason === "string"
                        ? item.reason
                        : ""
                }))
            : [];

        const latestRecord = getAuthenticatedUserRecord(req, res);
        if (!latestRecord) return;

        const cleanProjectId =
            typeof projectId === "string" &&
                projectId.trim() &&
                latestRecord.user.projects.some(p => p.id === projectId.trim())
                ? projectId.trim()
                : null;

        const recoveryEntry = {
            id: makeId(),
            prompt: task.trim(),
            plan: result.plan,
            suggestedTasks,
            projectId: cleanProjectId,
            createdAt: new Date().toISOString()
        };

        latestRecord.user.recoveryHistory.unshift(recoveryEntry);
        writeUsers(latestRecord.users);

        res.json({
            plan: result.plan,
            suggestedTasks,
            recovery: recoveryEntry,
            recoveryStreak: computeRecoveryStreak(latestRecord.user.recoveryHistory)
        });

    } catch (error) {
        console.error("Recovery error:", error.message);

        res.status(500).json({
            error: "Magic Star couldn't create your recovery plan. Please try again."
        });
    }
});

app.use("/uploads", authenticateToken, (req, res, next) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;

    const requestedName = path.basename(decodeURIComponent(req.path || ""));
    const expectedUrl = `/uploads/${requestedName}`;
    const ownsAttachment = record.user.projects.some(p =>
        p.attachments.some(a => a.url === expectedUrl)
    );

    if (!requestedName || !ownsAttachment) {
        return res.status(404).json({ error: "Attachment not found." });
    }

    res.setHeader("Content-Disposition", "attachment");
    res.setHeader("X-Content-Type-Options", "nosniff");
    next();
}, express.static(UPLOADS_DIR, { dotfiles: "ignore" }));

app.use("/api", (req, res) => {
    res.status(404).json({
        error: `API endpoint not found: ${req.method} ${req.originalUrl}`
    });
});

const PUBLIC_FILES = new Map([
    ["/", path.join(__dirname, "index.html")],
    ["/index.html", path.join(__dirname, "index.html")],
    ["/script.js", path.join(__dirname, "script.js")],
    ["/style.css", path.join(__dirname, "style.css")]
]);

app.get(["/", "/index.html", "/script.js", "/style.css"], (req, res) => {
    const targetFile = PUBLIC_FILES.get(req.path);
    if (!targetFile || !fs.existsSync(targetFile)) {
        return res.status(404).send("Not found");
    }
    res.sendFile(targetFile);
});

app.use((_req, res) => {
    res.status(404).send("Not found");
});

app.use((err, req, res, next) => {
    if (req.originalUrl && req.originalUrl.startsWith("/api")) {
        if (err instanceof multer.MulterError) {
            return res.status(400).json({
                error: err.code === "LIMIT_FILE_SIZE"
                    ? "File is too large. Maximum allowed size is 10 MB."
                    : err.message
            });
        }
        const status = err.status || err.statusCode || 500;
        return res.status(status).json({
            error: err.type === "entity.parse.failed"
                ? "Invalid JSON request body."
                : (err.message || "Internal server error.")
        });
    }
    next(err);
});

if (require.main === module) {
    app.listen(PORT, (err) => {
        if (err) {
            if (err.code === "EADDRINUSE") {
                console.error(`Error: Port ${PORT} is already in use by another running process.`);
                console.error(`Stop the existing process using port ${PORT} (or set a different PORT in .env) and try again.`);
            } else {
                console.error("Failed to start server:", err.message);
            }
            process.exit(1);
        }

        console.log("--------------------------------");
        console.log("ReStart AI server is running!");
        console.log(`Website: http://localhost:${PORT}`);
        console.log("Groq AI integration ready.");
        console.log("--------------------------------");
    });
}

module.exports = { app };
