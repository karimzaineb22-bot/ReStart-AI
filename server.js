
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
const JWT_SECRET = process.env.JWT_SECRET || "restart-ai-fallback-secret-key";
const USERS_FILE = path.join(__dirname, "users.json");
const UPLOADS_DIR = path.join(__dirname, "uploads");

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const groq = new Groq({
    apiKey: process.env.GROQ_API_KEY
});

app.use(express.json({ limit: "50kb" }));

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
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function normalizeDate(value) {
    if (typeof value !== "string") return "";
    const trimmed = value.trim();
    return /^\d{4}-\d{2}-\d{2}/.test(trimmed) ? trimmed.slice(0, 10) : "";
}

function normalizeMilestones(list) {
    if (!Array.isArray(list)) return [];
    return list
        .filter(item => item && typeof item.title === "string" && item.title.trim())
        .map(item => ({
            id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : makeId(),
            title: item.title.trim(),
            completed: Boolean(item.completed)
        }));
}

function normalizeAttachments(list) {
    if (!Array.isArray(list)) return [];
    return list
        .filter(item => item && typeof item.url === "string" && item.url.trim())
        .map(item => ({
            id: typeof item.id === "string" && item.id.trim() ? item.id.trim() : makeId(),
            name: typeof item.name === "string" && item.name.trim() ? item.name.trim() : "Attachment",
            url: item.url.trim(),
            uploadedAt: typeof item.uploadedAt === "string" ? item.uploadedAt : new Date().toISOString()
        }));
}

function normalizeProject(project) {
    return {
        id: typeof project.id === "string" && project.id.trim() ? project.id : makeId(),
        name: typeof project.name === "string" ? project.name : "Untitled Project",
        description: typeof project.description === "string" ? project.description : "",
        status: VALID_PROJECT_STATUSES.has(project.status) ? project.status : "Not Started",
        category: VALID_PROJECT_CATEGORIES.has(project.category) ? project.category : "Personal",
        priority: VALID_PROJECT_PRIORITIES.has(project.priority) ? project.priority : "Medium",
        startDate: normalizeDate(project.startDate),
        deadline: normalizeDate(project.deadline),
        milestones: normalizeMilestones(project.milestones),
        notes: typeof project.notes === "string" ? project.notes : "",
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
        return trimmed.slice(0, 16);
    }
    return /^\d{4}-\d{2}-\d{2}/.test(trimmed) ? trimmed.slice(0, 10) : "";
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
        title,
        text: title,
        description: typeof task.description === "string" ? task.description : "",
        status,
        completed,
        order: typeof task.order === "number" && Number.isFinite(task.order) ? task.order : fallbackIndex,
        dueDate: normalizeDueDate(task.dueDate),
        priority: VALID_TASK_PRIORITIES.has(task.priority) ? task.priority : "Medium",
        category: VALID_PROJECT_CATEGORIES.has(task.category) ? task.category : "Personal",
        projectId: typeof task.projectId === "string" && task.projectId.trim() ? task.projectId.trim() : null,
        subtasks: normalizeMilestones(task.subtasks),
        recurring: VALID_TASK_RECURRENCES.has(task.recurring) ? task.recurring : "none",
        reminder: typeof task.reminder === "string" && task.reminder.trim()
            ? task.reminder.trim()
            : Boolean(task.reminder),
        reminderTime: typeof task.reminderTime === "string" ? task.reminderTime.trim().slice(0, 5) : "",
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
    try {
        if (!fs.existsSync(USERS_FILE)) return [];
        const data = JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
        return Array.isArray(data) ? data : [];
    } catch {
        return [];
    }
}

function writeUsers(users) {
    fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2), "utf8");
}

function ensureUserWorkspace(user) {
    user.projects = Array.isArray(user.projects)
        ? user.projects.map(normalizeProject)
        : [];
    user.tasks = Array.isArray(user.tasks)
        ? sortTasksByOrder(user.tasks.map((t, idx) => normalizeTask(t, idx)))
        : [];
    if (!Array.isArray(user.recoveryHistory)) user.recoveryHistory = [];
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
            recoveryStreak: computeRecoveryStreak(user.recoveryHistory)
        },
        projects: user.projects,
        tasks: user.tasks,
        recoveryHistory: user.recoveryHistory
    };
}

function getAuthenticatedUserRecord(req, res) {
    const users = readUsers();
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

app.post("/api/register", async (req, res) => {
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

app.post("/api/login", async (req, res) => {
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
    res.json(buildDashboardPayload(record.user));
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

    const cleanName = typeof name === "string" ? name.trim() : "";
    if (!cleanName) {
        return res.status(400).json({ error: "Please enter a project name." });
    }

    const now = new Date().toISOString();
    const project = normalizeProject({
        id: makeId(),
        name: cleanName,
        description: typeof description === "string" ? description.trim() : "",
        status: VALID_PROJECT_STATUSES.has(status) ? status : "Not Started",
        category,
        priority,
        startDate,
        deadline,
        milestones,
        notes: typeof notes === "string" ? notes : "",
        attachments: [],
        archived: Boolean(archived),
        createdAt: now,
        updatedAt: now
    });

    record.user.projects.push(project);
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
        const cleanName = typeof name === "string" ? name.trim() : "";
        if (!cleanName) {
            return res.status(400).json({ error: "Project name cannot be empty." });
        }
        project.name = cleanName;
    }

    if (description !== undefined) {
        project.description = typeof description === "string" ? description.trim() : "";
    }

    if (status !== undefined && VALID_PROJECT_STATUSES.has(status)) {
        project.status = status;
    }

    if (category !== undefined && VALID_PROJECT_CATEGORIES.has(category)) {
        project.category = category;
    }

    if (priority !== undefined && VALID_PROJECT_PRIORITIES.has(priority)) {
        project.priority = priority;
    }

    if (startDate !== undefined) {
        project.startDate = normalizeDate(startDate);
    }

    if (deadline !== undefined) {
        project.deadline = normalizeDate(deadline);
    }

    if (milestones !== undefined) {
        project.milestones = normalizeMilestones(milestones);
    }

    if (notes !== undefined) {
        project.notes = typeof notes === "string" ? notes : "";
    }

    if (typeof archived === "boolean") {
        project.archived = archived;
    }

    project.updatedAt = new Date().toISOString();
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

    writeUsers(record.users);
    res.json({ deletedId: req.params.id });
});

app.get("/api/tasks", authenticateToken, (req, res) => {
    const record = getAuthenticatedUserRecord(req, res);
    if (!record) return;
    res.json({ tasks: sortTasksByOrder(record.user.tasks) });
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

    const cleanTitle = typeof title === "string" && title.trim()
        ? title.trim()
        : (typeof text === "string" ? text.trim() : "");

    if (!cleanTitle) {
        return res.status(400).json({ error: "Please enter a task title first." });
    }

    const cleanProjectId =
        typeof projectId === "string" &&
        projectId.trim() &&
        record.user.projects.some(p => p.id === projectId.trim())
            ? projectId.trim()
            : null;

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
        description: typeof description === "string" ? description.trim() : "",
        status: VALID_TASK_STATUSES.has(status) ? status : "todo",
        order: typeof order === "number" && Number.isFinite(order) ? order : maxOrder + 1,
        dueDate,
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
        const cleanTitle = typeof raw === "string" ? raw.trim() : "";
        if (!cleanTitle) {
            return res.status(400).json({ error: "Task title cannot be empty." });
        }
        task.title = cleanTitle;
        task.text = cleanTitle;
    }

    if (description !== undefined) {
        task.description = typeof description === "string" ? description.trim() : "";
    }

    if (status !== undefined && VALID_TASK_STATUSES.has(status)) {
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
        task.dueDate = normalizeDueDate(dueDate);
    }

    if (priority !== undefined && VALID_TASK_PRIORITIES.has(priority)) {
        task.priority = priority;
    }

    if (category !== undefined && VALID_PROJECT_CATEGORIES.has(category)) {
        task.category = category;
    }

    if (projectId !== undefined) {
        task.projectId =
            typeof projectId === "string" &&
            projectId.trim() &&
            record.user.projects.some(p => p.id === projectId.trim())
                ? projectId.trim()
                : null;
    }

    if (subtasks !== undefined) {
        task.subtasks = normalizeMilestones(subtasks);
    }

    if (recurring !== undefined && VALID_TASK_RECURRENCES.has(recurring)) {
        task.recurring = recurring;
    }

    if (reminder !== undefined) {
        task.reminder = typeof reminder === "string" && reminder.trim()
            ? reminder.trim()
            : Boolean(reminder);
    }

    if (reminderTime !== undefined) {
        task.reminderTime = typeof reminderTime === "string" ? reminderTime.trim().slice(0, 5) : "";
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
                tasks: record.user.tasks
                    .filter(t => t.projectId === project.id)
                    .map(t => ({ text: t.text, completed: t.completed }))
            })),
            generalTasks: record.user.tasks
                .filter(t => !t.projectId)
                .map(t => ({ text: t.text, completed: t.completed }))
        };

        const chosenContext =
            context && typeof context === "object"
                ? context
                : serverContext;

        const safeContext = JSON.stringify(chosenContext).slice(0, 12000);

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

    next();
}, express.static(UPLOADS_DIR));

app.use("/api", (req, res) => {
    res.status(404).json({
        error: `API endpoint not found: ${req.method} ${req.originalUrl}`
    });
});

app.use(express.static(__dirname));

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
