document.addEventListener("DOMContentLoaded", () => {
    const $ = id => document.getElementById(id);
    const TOKEN_KEY = "restart_token";
    const USER_KEY = "restart_user";

    let projects = [];
    let tasks = [];
    let recoveryHistory = [];
    let recoveryStreak = 0;
    let selectedProjectId = null;
    let editingProjectId = null;
    let projectFilter = "active";
    let taskViewMode = "list";
    let taskFilters = { search: "", priority: "", category: "", status: "" };
    let calendarCursor = new Date();
    let editingTaskId = null;
    let modalSubtasks = [];
    let draggedTaskId = null;
    let reminderIntervalId = null;
    const notifiedTaskIds = new Set();

    function getToken() {
        return localStorage.getItem(TOKEN_KEY) || "";
    }

    function setAuthSession(token, user) {
        localStorage.setItem(TOKEN_KEY, token);
        localStorage.setItem(USER_KEY, JSON.stringify(user));
    }

    function clearAuthSession() {
        localStorage.removeItem(TOKEN_KEY);
        localStorage.removeItem(USER_KEY);
    }

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, c => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;",
            '"': "&quot;", "'": "&#39;"
        })[c]);
    }

    function setAuthStatus(message, isSuccess = false) {
        const statusEl = $("authStatus");
        statusEl.textContent = message || "";
        statusEl.classList.toggle("success", Boolean(isSuccess));
    }

    function switchAuthTab(mode) {
        const isLogin = mode === "login";
        $("loginTabBtn").classList.toggle("active", isLogin);
        $("loginTabBtn").setAttribute("aria-selected", String(isLogin));
        $("registerTabBtn").classList.toggle("active", !isLogin);
        $("registerTabBtn").setAttribute("aria-selected", String(!isLogin));

        $("loginForm").hidden = !isLogin;
        $("registerForm").hidden = isLogin;
        setAuthStatus("");
    }

    function resetProjectForm() {
        editingProjectId = null;
        $("projectName").value = "";
        $("projectDescription").value = "";
        $("projectCategory").value = "Personal";
        $("projectPriority").value = "Medium";
        $("projectStatus").value = "Not Started";
        $("projectStartDate").value = "";
        $("projectDeadline").value = "";
        $("projectNotes").value = "";
        $("addProjectBtn").textContent = "+ Add Project";
        $("cancelEditProjectBtn").hidden = true;
    }

    function resetWorkspaceState() {
        projects = [];
        tasks = [];
        recoveryHistory = [];
        recoveryStreak = 0;
        selectedProjectId = null;
        projectFilter = "active";
        taskViewMode = "list";
        taskFilters = { search: "", priority: "", category: "", status: "" };
        editingTaskId = null;
        modalSubtasks = [];
        draggedTaskId = null;
        notifiedTaskIds.clear();

        if (reminderIntervalId) {
            clearInterval(reminderIntervalId);
            reminderIntervalId = null;
        }

        resetProjectForm();
        $("projectDetails").hidden = true;
        $("taskModal").hidden = true;
        $("taskInput").value = "";
        $("taskSearchInput").value = "";
        $("taskFilterPriority").value = "";
        $("taskFilterCategory").value = "";
        $("taskFilterStatus").value = "";
        $("recoveryInput").value = "";
        $("recoveryStatus").textContent = "";
        $("recoveryResults").textContent = "";
        $("newMilestoneInput").value = "";
        $("detailProjectNotes").value = "";
        $("projectNotesStatus").textContent = "";
        $("projectAttachmentInput").value = "";
        $("attachmentStatus").textContent = "";

        const oldSuggestions = $("suggestedTaskList");
        if (oldSuggestions) oldSuggestions.remove();

        renderAll();
    }

    function showApp(user) {
        $("authSection").hidden = true;
        $("appContainer").hidden = false;
        $("userBar").hidden = false;
        const displayName = user?.username || user?.email || "Friend";
        $("userGreeting").textContent = `Hi, ${displayName} ✨`;
        $("dashboardUserName").textContent = displayName;
    }

    function showAuth(message = "", isSuccess = false) {
        $("appContainer").hidden = true;
        $("userBar").hidden = true;
        $("authSection").hidden = false;
        $("userGreeting").textContent = "";
        $("dashboardUserName").textContent = "Friend";
        setAuthStatus(message, isSuccess);
    }

    async function parseJsonResponse(response) {
        const text = await response.text();
        if (!text) return {};

        try {
            return JSON.parse(text);
        } catch {
            throw new Error(
                `Server returned non-JSON response (HTTP ${response.status}). Make sure "node server.js" is running/restarted and open the app at the Express server URL.`
            );
        }
    }

    function handleUnauthorized(message) {
        clearAuthSession();
        resetWorkspaceState();
        switchAuthTab("login");
        const msg = message || "Your session expired. Please log in again.";
        showAuth(msg);
        const err = new Error(msg);
        err.isAuthError = true;
        return err;
    }

    async function authFetch(url, options = {}) {
        const token = getToken();
        if (!token) {
            throw handleUnauthorized("Please log in to continue.");
        }

        const isFormData = typeof FormData !== "undefined" && options.body instanceof FormData;
        const headers = {
            ...(options.headers || {}),
            Authorization: `Bearer ${token}`
        };

        if (options.body && !isFormData && !headers["Content-Type"]) {
            headers["Content-Type"] = "application/json";
        }

        const response = await fetch(url, { ...options, headers });
        const data = await parseJsonResponse(response);

        if (response.status === 401) {
            throw handleUnauthorized(data.error);
        }

        if (!response.ok) {
            throw new Error(data.error || "Request failed.");
        }

        return data;
    }

    async function loadDashboard() {
        const data = await authFetch("/api/dashboard");
        projects = Array.isArray(data.projects) ? data.projects : [];
        tasks = Array.isArray(data.tasks) ? data.tasks : [];
        recoveryHistory = Array.isArray(data.recoveryHistory) ? data.recoveryHistory : [];
        recoveryStreak = Number(data.summary?.recoveryStreak) || 0;

        setAuthSession(getToken(), data.user);
        showApp(data.user);
        renderAll();
        startReminderLoop();
    }

    $("loginTabBtn").addEventListener("click", () => switchAuthTab("login"));
    $("registerTabBtn").addEventListener("click", () => switchAuthTab("register"));

    $("loginForm").addEventListener("submit", async event => {
        event.preventDefault();
        const identifier = $("loginIdentifier").value.trim();
        const password = $("loginPassword").value;
        const submitBtn = $("loginSubmitBtn");

        if (!identifier || !password) {
            setAuthStatus("Please enter your username/email and password.");
            return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = "Logging in...";
        setAuthStatus("");

        try {
            const response = await fetch("/api/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ identifier, password })
            });

            const data = await parseJsonResponse(response);
            if (!response.ok) {
                throw new Error(data.error || "Login failed.");
            }

            resetWorkspaceState();
            setAuthSession(data.token, data.user);
            $("loginForm").reset();
            await loadDashboard();
        } catch (error) {
            setAuthStatus(error.message || "Unable to log in. Please try again.");
        } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = "Log In";
        }
    });

    $("registerForm").addEventListener("submit", async event => {
        event.preventDefault();
        const username = $("registerUsername").value.trim();
        const email = $("registerEmail").value.trim();
        const password = $("registerPassword").value;
        const submitBtn = $("registerSubmitBtn");

        if (!username || !email || !password) {
            setAuthStatus("Please fill in username, email, and password.");
            return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = "Creating account...";
        setAuthStatus("");

        try {
            const response = await fetch("/api/register", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ username, email, password })
            });

            const data = await parseJsonResponse(response);
            if (!response.ok) {
                throw new Error(data.error || "Sign up failed.");
            }

            resetWorkspaceState();
            setAuthSession(data.token, data.user);
            $("registerForm").reset();
            await loadDashboard();
        } catch (error) {
            setAuthStatus(error.message || "Unable to create account. Please try again.");
        } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = "Create Account";
        }
    });

    $("logoutBtn").addEventListener("click", () => {
        clearAuthSession();
        resetWorkspaceState();
        switchAuthTab("login");
        showAuth("You have been logged out.", true);
    });

    async function initializeAuth() {
        const token = getToken();
        if (!token) {
            showAuth();
            return;
        }

        try {
            await loadDashboard();
        } catch (error) {
            if (!error.isAuthError) {
                clearAuthSession();
                resetWorkspaceState();
                showAuth("Unable to load your dashboard. Please log in again.");
            }
        }
    }

    function priorityClass(priority) {
        if (priority === "High") return "priority-high";
        if (priority === "Low") return "priority-low";
        return "priority-medium";
    }

    function parseUtcDay(dateStr) {
        if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
        const [y, m, d] = dateStr.split("-").map(Number);
        return Date.UTC(y, m - 1, d);
    }

    function getTimelineInfo(project) {
        if (project.status === "Completed") {
            return { label: "Completed", tone: "timeline-ontrack" };
        }

        const deadlineMs = parseUtcDay(project.deadline);
        if (deadlineMs === null) {
            return { label: "No deadline", tone: "timeline-neutral" };
        }

        const now = new Date();
        const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
        const diffDays = Math.round((deadlineMs - todayMs) / 86400000);

        if (diffDays < 0) {
            const overdue = Math.abs(diffDays);
            return {
                label: `${overdue} ${overdue === 1 ? "day" : "days"} overdue`,
                tone: "timeline-overdue"
            };
        }

        if (diffDays === 0) {
            return { label: "Due today", tone: "timeline-soon" };
        }

        if (diffDays <= 3) {
            return {
                label: `${diffDays} ${diffDays === 1 ? "day" : "days"} left`,
                tone: "timeline-soon"
            };
        }

        return { label: `${diffDays} days left`, tone: "timeline-ontrack" };
    }

    function formatDateRange(project) {
        const start = project.startDate || "Not set";
        const end = project.deadline || "No deadline";
        if (!project.startDate && !project.deadline) return "No dates set";
        return `${start} → ${end}`;
    }

    function getProjectProgress(project) {
        const milestones = Array.isArray(project.milestones) ? project.milestones : [];
        if (milestones.length) {
            const done = milestones.filter(m => m.completed).length;
            return {
                done,
                total: milestones.length,
                pct: Math.round((done / milestones.length) * 100),
                label: `${done}/${milestones.length} milestones`
            };
        }

        const linkedTasks = tasks.filter(t => t.projectId === project.id);
        const done = linkedTasks.filter(t => t.completed).length;
        const pct = linkedTasks.length
            ? Math.round((done / linkedTasks.length) * 100)
            : 0;
        return {
            done,
            total: linkedTasks.length,
            pct,
            label: `${done}/${linkedTasks.length} tasks`
        };
    }

    function replaceProjectInState(updatedProject) {
        const idx = projects.findIndex(p => p.id === updatedProject.id);
        if (idx !== -1) {
            projects[idx] = updatedProject;
        } else {
            projects.push(updatedProject);
        }
    }

    function buildProjectContext() {
        const activeProjects = projects.filter(p => !p.archived);
        return {
            summary: {
                totalProjects: activeProjects.length,
                totalTasks: tasks.length,
                completedTasks: tasks.filter(t => t.completed).length,
                pendingTasks: tasks.filter(t => !t.completed).length
            },
            projects: activeProjects.map(project => ({
                id: project.id,
                name: project.name,
                category: project.category,
                priority: project.priority,
                description: project.description,
                status: project.status,
                startDate: project.startDate,
                deadline: project.deadline,
                milestones: project.milestones,
                tasks: tasks
                    .filter(t => t.projectId === project.id)
                    .map(t => ({
                        text: t.text,
                        completed: t.completed
                    }))
            })),
            generalTasks: tasks
                .filter(t => !t.projectId)
                .map(t => ({
                    text: t.text,
                    completed: t.completed
                }))
        };
    }

    function renderAll() {
        renderProjects();
        renderTasks();
        renderDashboard();
        if (selectedProjectId) {
            const selected = projects.find(p => p.id === selectedProjectId);
            if (selected) {
                renderProjectDetails(selected);
            } else {
                selectedProjectId = null;
                $("projectDetails").hidden = true;
            }
        }
    }

    function renderDashboard() {
        const activeProjects = projects.filter(p => !p.archived);
        const completed = tasks.filter(t => t.completed).length;
        const pending = tasks.length - completed;

        $("projectCount").textContent = activeProjects.length;
        $("dashboardCompletedCount").textContent = completed;
        $("pendingCount").textContent = pending;
        $("recoveryStreak").textContent =
            `${recoveryStreak} ${recoveryStreak === 1 ? "day" : "days"}`;

        renderTaskReminders();
        renderDashboardProjects(activeProjects);
        renderDashboardTasks();
        renderDashboardTimelines(activeProjects);
        renderRecentRecoveries();
    }

    function getTodayDateKey() {
        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, "0");
        const dd = String(now.getDate()).padStart(2, "0");
        return `${yyyy}-${mm}-${dd}`;
    }

    function taskPriorityClass(priority) {
        if (priority === "Urgent") return "priority-urgent";
        if (priority === "High") return "priority-high";
        if (priority === "Low") return "priority-low";
        return "priority-medium";
    }

    function taskStatusLabel(status) {
        if (status === "in-progress") return "In Progress";
        if (status === "done") return "Done";
        return "To Do";
    }

    function getTaskDueInfo(task) {
        if (!task?.dueDate || task.status === "done" || task.completed) return null;
        const dueMs = parseUtcDay(task.dueDate.slice(0, 10));
        if (dueMs === null) return null;

        const now = new Date();
        const todayMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
        const diffDays = Math.round((dueMs - todayMs) / 86400000);

        if (diffDays < 0) {
            const overdue = Math.abs(diffDays);
            return {
                isAlert: true,
                isOverdue: true,
                isDueToday: false,
                label: `${overdue} ${overdue === 1 ? "day" : "days"} overdue`,
                tone: "timeline-overdue"
            };
        }

        if (diffDays === 0) {
            return {
                isAlert: true,
                isOverdue: false,
                isDueToday: true,
                label: "Due today",
                tone: "timeline-soon"
            };
        }

        if (diffDays <= 3) {
            return {
                isAlert: false,
                isOverdue: false,
                isDueToday: false,
                label: `Due in ${diffDays}d`,
                tone: "timeline-soon"
            };
        }

        return {
            isAlert: false,
            isOverdue: false,
            isDueToday: false,
            label: task.dueDate.slice(0, 10),
            tone: "timeline-neutral"
        };
    }

    function renderTaskReminders() {
        const panel = $("taskRemindersPanel");
        const summaryEl = $("remindersSummaryText");
        const listEl = $("remindersList");
        listEl.innerHTML = "";

        const alertItems = tasks
            .map(task => ({ task, due: getTaskDueInfo(task) }))
            .filter(item => item.due && item.due.isAlert);

        const overdueCount = alertItems.filter(i => i.due.isOverdue).length;
        const todayCount = alertItems.filter(i => i.due.isDueToday).length;

        panel.classList.toggle("has-alerts", alertItems.length > 0);
        updateNotificationButtonLabel();

        if (!alertItems.length) {
            summaryEl.textContent = "All caught up! No tasks due today or overdue.";
            return;
        }

        const parts = [];
        if (overdueCount) parts.push(`${overdueCount} overdue`);
        if (todayCount) parts.push(`${todayCount} due today`);
        summaryEl.textContent = `Heads up: ${parts.join(" · ")}.`;

        alertItems.forEach(({ task, due }) => {
            const row = document.createElement("div");
            row.className = "reminder-item";
            row.innerHTML = `
                <div class="reminder-item-info">
                    <strong>${escapeHTML(task.title || task.text)}</strong>
                    <span class="timeline-status-pill ${due.tone}">${escapeHTML(due.label)}</span>
                    <span class="pill-badge ${taskPriorityClass(task.priority)}">${escapeHTML(task.priority || "Medium")}</span>
                </div>
                <div class="attachment-actions">
                    <button type="button" class="small-btn ghost-btn" data-reminder-edit="${escapeHTML(task.id)}">Edit</button>
                    <button type="button" class="small-btn" data-reminder-done="${escapeHTML(task.id)}">Mark Done</button>
                </div>`;
            listEl.appendChild(row);
        });
    }

    function updateNotificationButtonLabel() {
        const btn = $("enableNotificationsBtn");
        if (!("Notification" in window)) {
            btn.textContent = "🔕 Notifications Unsupported";
            btn.disabled = true;
            return;
        }

        if (Notification.permission === "granted") {
            btn.textContent = "🔔 Browser Reminders On";
        } else if (Notification.permission === "denied") {
            btn.textContent = "🔕 Notifications Blocked";
        } else {
            btn.textContent = "🔔 Enable Browser Reminders";
        }
    }

    function checkBrowserReminders() {
        if (!("Notification" in window) || Notification.permission !== "granted") return;

        const todayKey = getTodayDateKey();
        const now = new Date();
        const currentHHMM = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;

        tasks.forEach(task => {
            if (task.status === "done" || task.completed) return;
            const due = getTaskDueInfo(task);
            const isReminderDueToday = task.reminder && (!task.dueDate || task.dueDate.slice(0, 10) <= todayKey);
            if (!((due && due.isAlert) || isReminderDueToday)) return;

            if (task.reminderTime && task.dueDate?.slice(0, 10) === todayKey && currentHHMM < task.reminderTime) {
                return;
            }

            const dedupeKey = `${task.id}:${todayKey}`;
            if (notifiedTaskIds.has(dedupeKey)) return;
            notifiedTaskIds.add(dedupeKey);

            try {
                new Notification("⏰ ReStart AI Task Reminder", {
                    body: `${task.title || task.text}${due ? ` (${due.label})` : ""}`
                });
            } catch {
                // Ignore browser notification runtime restrictions
            }
        });
    }

    function startReminderLoop() {
        if (reminderIntervalId) clearInterval(reminderIntervalId);
        checkBrowserReminders();
        reminderIntervalId = setInterval(checkBrowserReminders, 60000);
    }

    $("enableNotificationsBtn").addEventListener("click", async () => {
        if (!("Notification" in window)) return;
        if (Notification.permission === "default") {
            await Notification.requestPermission();
        }
        updateNotificationButtonLabel();
        checkBrowserReminders();
    });

    $("remindersList").addEventListener("click", async event => {
        const editBtn = event.target.closest("button[data-reminder-edit]");
        if (editBtn) {
            openTaskModal(editBtn.dataset.reminderEdit);
            return;
        }

        const doneBtn = event.target.closest("button[data-reminder-done]");
        if (!doneBtn) return;

        const id = doneBtn.dataset.reminderDone;
        doneBtn.disabled = true;
        try {
            await updateTaskOnServer(id, { status: "done", completed: true });
        } finally {
            doneBtn.disabled = false;
        }
    });

    function renderDashboardProjects(activeProjects) {
        const container = $("dashboardProjectTracker");
        container.innerHTML = "";

        if (!activeProjects.length) {
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = "No active projects yet. Create one below to start tracking!";
            container.appendChild(empty);
            return;
        }

        activeProjects.forEach(project => {
            const progress = getProjectProgress(project);
            const item = document.createElement("div");
            item.className = "tracker-project-item";
            item.innerHTML = `
                <div class="tracker-project-top">
                    <strong>${escapeHTML(project.name)}</strong>
                    <div class="badge-row">
                        <span class="pill-badge category-badge">${escapeHTML(project.category || "Personal")}</span>
                        <span class="pill-badge ${priorityClass(project.priority)}">${escapeHTML(project.priority || "Medium")}</span>
                    </div>
                </div>
                <div class="mini-progress-bar">
                    <div class="mini-progress-fill" style="width: ${progress.pct}%"></div>
                </div>
                <div class="tracker-project-meta">
                    <span>${escapeHTML(project.status)} · ${escapeHTML(progress.label)} (${progress.pct}%)</span>
                    <button type="button" class="small-btn ghost-btn" data-dashboard-open="${escapeHTML(project.id)}">Open</button>
                </div>`;
            container.appendChild(item);
        });
    }

    function renderDashboardTasks() {
        const container = $("dashboardTaskTracker");
        container.innerHTML = "";

        if (!tasks.length) {
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = "No tasks yet. Add your first task below!";
            container.appendChild(empty);
            return;
        }

        const ordered = [...tasks].sort((a, b) => Number(a.completed) - Number(b.completed));

        ordered.slice(0, 6).forEach(task => {
            const project = projects.find(p => p.id === task.projectId);
            const item = document.createElement("div");
            item.className = "task-item";
            item.innerHTML = `
                <input type="checkbox" data-task-check="${escapeHTML(task.id)}" ${task.completed ? "checked" : ""}>
                <span class="${task.completed ? "completed-task" : ""}">
                    ${escapeHTML(task.title || task.text)}
                    ${project ? `<small> · ${escapeHTML(project.name)}</small>` : ""}
                </span>`;
            container.appendChild(item);
        });
    }

    function renderDashboardTimelines(activeProjects) {
        const container = $("dashboardTimelines");
        container.innerHTML = "";

        if (!activeProjects.length) {
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = "Add an active project with a start date or deadline to track your timeline.";
            container.appendChild(empty);
            return;
        }

        const sorted = [...activeProjects].sort((a, b) => {
            if (!a.deadline && !b.deadline) return 0;
            if (!a.deadline) return 1;
            if (!b.deadline) return -1;
            return a.deadline.localeCompare(b.deadline);
        });

        sorted.forEach(project => {
            const timeline = getTimelineInfo(project);
            const progress = getProjectProgress(project);

            const card = document.createElement("div");
            card.className = "timeline-card";
            card.innerHTML = `
                <div class="timeline-card-top">
                    <strong>${escapeHTML(project.name)}</strong>
                    <span class="timeline-status-pill ${timeline.tone}">${escapeHTML(timeline.label)}</span>
                </div>
                <div class="badge-row">
                    <span class="pill-badge category-badge">${escapeHTML(project.category || "Personal")}</span>
                    <span class="pill-badge ${priorityClass(project.priority)}">${escapeHTML(project.priority || "Medium")} Priority</span>
                </div>
                <div class="timeline-dates">📅 ${escapeHTML(formatDateRange(project))}</div>
                <div class="mini-progress-bar">
                    <div class="mini-progress-fill" style="width: ${progress.pct}%"></div>
                </div>
                <div class="tracker-project-meta">
                    <span>${escapeHTML(progress.label)} · ${progress.pct}%</span>
                    <button type="button" class="small-btn ghost-btn" data-timeline-open="${escapeHTML(project.id)}">Details</button>
                </div>`;
            container.appendChild(card);
        });
    }

    function renderRecentRecoveries() {
        const container = $("recentRecoveries");
        container.innerHTML = "";

        if (!recoveryHistory.length) {
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = "No AI recovery sessions yet. Ask Magic Star for a recovery plan below! ✨";
            container.appendChild(empty);
            return;
        }

        recoveryHistory.slice(0, 5).forEach(entry => {
            const project = projects.find(p => p.id === entry.projectId);
            const formattedDate = entry.createdAt
                ? new Date(entry.createdAt).toLocaleString()
                : "";

            const card = document.createElement("div");
            card.className = "recovery-session-card";
            card.innerHTML = `
                <div class="recovery-session-header">
                    <div>
                        <div class="recovery-session-prompt">“${escapeHTML(entry.prompt)}”</div>
                        <div class="recovery-session-meta">
                            ${escapeHTML(formattedDate)}${project ? ` · Project: ${escapeHTML(project.name)}` : ""}
                        </div>
                    </div>
                    <div class="recovery-session-actions">
                        <button type="button" class="small-btn ghost-btn" data-recovery-toggle="${escapeHTML(entry.id)}">Expand</button>
                        <button type="button" class="small-btn ghost-btn" data-recovery-delete="${escapeHTML(entry.id)}">Delete</button>
                    </div>
                </div>
                <div class="recovery-session-preview" id="recovery-preview-${escapeHTML(entry.id)}">${escapeHTML(entry.plan)}</div>`;
            container.appendChild(card);
        });
    }

    $("dashboardProjectTracker").addEventListener("click", event => {
        const btn = event.target.closest("button[data-dashboard-open]");
        if (btn) openProject(btn.dataset.dashboardOpen);
    });

    $("dashboardTimelines").addEventListener("click", event => {
        const btn = event.target.closest("button[data-timeline-open]");
        if (btn) openProject(btn.dataset.timelineOpen);
    });

    $("recentRecoveries").addEventListener("click", async event => {
        const toggleBtn = event.target.closest("button[data-recovery-toggle]");
        if (toggleBtn) {
            const preview = $(`recovery-preview-${toggleBtn.dataset.recoveryToggle}`);
            if (preview) {
                const expanded = preview.classList.toggle("expanded");
                toggleBtn.textContent = expanded ? "Collapse" : "Expand";
            }
            return;
        }

        const deleteBtn = event.target.closest("button[data-recovery-delete]");
        if (!deleteBtn) return;

        const id = deleteBtn.dataset.recoveryDelete;
        deleteBtn.disabled = true;

        try {
            const data = await authFetch(`/api/recoveries/${encodeURIComponent(id)}`, {
                method: "DELETE"
            });
            recoveryHistory = recoveryHistory.filter(r => r.id !== id);
            recoveryStreak = Number(data.recoveryStreak) || 0;
            renderDashboard();
        } catch (error) {
            if (!error.isAuthError) {
                alert(error.message || "Could not delete recovery session.");
            }
        } finally {
            deleteBtn.disabled = false;
        }
    });

    $("activeProjectsTab").addEventListener("click", () => {
        projectFilter = "active";
        renderProjects();
    });

    $("archivedProjectsTab").addEventListener("click", () => {
        projectFilter = "archived";
        renderProjects();
    });

    function renderProjects() {
        const activeCount = projects.filter(p => !p.archived).length;
        const archivedCount = projects.length - activeCount;

        $("activeProjectsCount").textContent = activeCount;
        $("archivedProjectsCount").textContent = archivedCount;

        const isActiveTab = projectFilter === "active";
        $("activeProjectsTab").classList.toggle("active", isActiveTab);
        $("activeProjectsTab").setAttribute("aria-selected", String(isActiveTab));
        $("archivedProjectsTab").classList.toggle("active", !isActiveTab);
        $("archivedProjectsTab").setAttribute("aria-selected", String(!isActiveTab));

        const filtered = projects.filter(p => (isActiveTab ? !p.archived : p.archived));
        const list = $("projectList");
        list.innerHTML = "";

        if (!filtered.length) {
            list.textContent = isActiveTab
                ? "No active projects yet. Create your first project! ✨"
                : "No archived projects.";
        }

        filtered.forEach(project => {
            const timeline = getTimelineInfo(project);
            const milestones = Array.isArray(project.milestones) ? project.milestones : [];
            const doneMilestones = milestones.filter(m => m.completed).length;
            const milestonePct = milestones.length
                ? Math.round((doneMilestones / milestones.length) * 100)
                : 0;

            const card = document.createElement("article");
            card.className = "project-item";
            card.innerHTML = `
                <h3>${escapeHTML(project.name)}</h3>
                <div class="badge-row">
                    <span class="pill-badge category-badge">${escapeHTML(project.category || "Personal")}</span>
                    <span class="pill-badge ${priorityClass(project.priority)}">${escapeHTML(project.priority || "Medium")}</span>
                    <span class="pill-badge">${escapeHTML(project.status)}</span>
                </div>
                <p>${escapeHTML(project.description || "No description added yet.")}</p>
                <div class="project-meta-line">
                    📅 ${escapeHTML(formatDateRange(project))}
                    · <span class="timeline-status-pill ${timeline.tone}">${escapeHTML(timeline.label)}</span>
                </div>
                ${milestones.length ? `
                    <div class="mini-progress-bar">
                        <div class="mini-progress-fill" style="width: ${milestonePct}%"></div>
                    </div>
                    <div class="project-meta-line">${doneMilestones}/${milestones.length} milestones (${milestonePct}%)</div>
                ` : ""}
                <div class="project-actions-row">
                    <button type="button" class="small-btn" data-action="open" data-id="${escapeHTML(project.id)}">Open</button>
                    <button type="button" class="small-btn ghost-btn" data-action="edit" data-id="${escapeHTML(project.id)}">Edit</button>
                    <button type="button" class="small-btn ghost-btn" data-action="archive" data-id="${escapeHTML(project.id)}">${project.archived ? "Restore" : "Archive"}</button>
                    <button type="button" class="small-btn danger-btn" data-action="delete" data-id="${escapeHTML(project.id)}">Delete</button>
                </div>`;
            list.appendChild(card);
        });

        renderProjectDropdown();
    }

    function renderProjectDropdown() {
        const selects = [$("taskProjectSelect"), $("taskModalProjectSelect")];
        selects.forEach(select => {
            if (!select) return;
            const previous = select.value;

            select.innerHTML = '<option value="">General task (no project)</option>';

            projects
                .filter(p => !p.archived || p.id === previous)
                .forEach(project => {
                    const option = document.createElement("option");
                    option.value = project.id;
                    option.textContent = project.archived
                        ? `${project.name} (Archived)`
                        : project.name;
                    select.appendChild(option);
                });

            if (projects.some(p => p.id === previous)) {
                select.value = previous;
            }
        });
    }

    function getFilteredTasks() {
        const query = taskFilters.search.trim().toLowerCase();
        return [...tasks]
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
            .filter(task => {
                if (query) {
                    const hay = `${task.title || task.text} ${task.description || ""}`.toLowerCase();
                    if (!hay.includes(query)) return false;
                }
                if (taskFilters.priority && (task.priority || "Medium") !== taskFilters.priority) {
                    return false;
                }
                if (taskFilters.category && (task.category || "Personal") !== taskFilters.category) {
                    return false;
                }
                if (taskFilters.status && (task.status || (task.completed ? "done" : "todo")) !== taskFilters.status) {
                    return false;
                }
                return true;
            });
    }

    function renderTasks() {
        const isList = taskViewMode === "list";
        const isKanban = taskViewMode === "kanban";
        const isCalendar = taskViewMode === "calendar";

        $("taskViewListBtn").classList.toggle("active", isList);
        $("taskViewListBtn").setAttribute("aria-selected", String(isList));
        $("taskViewKanbanBtn").classList.toggle("active", isKanban);
        $("taskViewKanbanBtn").setAttribute("aria-selected", String(isKanban));
        $("taskViewCalendarBtn").classList.toggle("active", isCalendar);
        $("taskViewCalendarBtn").setAttribute("aria-selected", String(isCalendar));

        $("taskListView").hidden = !isList;
        $("taskKanbanView").hidden = !isKanban;
        $("taskCalendarView").hidden = !isCalendar;

        const filtered = getFilteredTasks();
        renderTaskListView(filtered);
        renderTaskKanbanView(filtered);
        renderTaskCalendarView(filtered);

        const completed = tasks.filter(t => t.completed || t.status === "done").length;
        const pending = tasks.length - completed;
        const percentage = tasks.length
            ? Math.round((completed / tasks.length) * 100)
            : 0;

        $("totalTasks").textContent = tasks.length;
        $("completedTasks").textContent = completed;
        $("pendingTasks").textContent = pending;
        $("progressFill").style.width = percentage + "%";
        $("progressText").textContent = percentage + "% Completed";
        $("progressBar").setAttribute("aria-valuenow", percentage);
    }

    function renderTaskMetaBadges(task) {
        const project = projects.find(p => p.id === task.projectId);
        const due = getTaskDueInfo(task);
        const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
        const subDone = subtasks.filter(s => s.completed).length;

        return `
            <div class="badge-row">
                <span class="pill-badge ${taskPriorityClass(task.priority)}">${escapeHTML(task.priority || "Medium")}</span>
                <span class="pill-badge category-badge">${escapeHTML(task.category || "Personal")}</span>
                <span class="pill-badge status-badge">${escapeHTML(taskStatusLabel(task.status))}</span>
                ${project ? `<span class="pill-badge">🌷 ${escapeHTML(project.name)}</span>` : ""}
                ${due ? `<span class="timeline-status-pill ${due.tone}">📅 ${escapeHTML(due.label)}</span>` : (task.dueDate ? `<span class="pill-badge">📅 ${escapeHTML(task.dueDate.slice(0, 10))}</span>` : "")}
                ${task.recurring && task.recurring !== "none" ? `<span class="pill-badge recurring-badge">🔁 ${escapeHTML(task.recurring)}</span>` : ""}
                ${task.reminder ? `<span class="pill-badge">🔔${task.reminderTime ? ` ${escapeHTML(task.reminderTime)}` : ""}</span>` : ""}
                ${subtasks.length ? `<span class="pill-badge">☑️ ${subDone}/${subtasks.length}</span>` : ""}
            </div>`;
    }

    function renderTaskListView(filtered) {
        const list = $("taskList");
        list.innerHTML = "";

        if (!filtered.length) {
            list.textContent = tasks.length
                ? "No tasks match your current search or filters."
                : "No tasks yet. Add your first task!";
            return;
        }

        filtered.forEach(task => {
            const item = document.createElement("div");
            item.className = "task-card";
            item.draggable = true;
            item.dataset.taskId = task.id;
            item.innerHTML = `
                <span class="drag-handle" title="Drag to reorder">⋮⋮</span>
                <input type="checkbox" data-task-check="${escapeHTML(task.id)}" ${task.completed || task.status === "done" ? "checked" : ""}>
                <div class="task-card-body">
                    <div class="task-card-title ${task.completed || task.status === "done" ? "completed-task" : ""}">
                        ${escapeHTML(task.title || task.text)}
                    </div>
                    ${task.description ? `<div class="task-card-desc">${escapeHTML(task.description)}</div>` : ""}
                    ${renderTaskMetaBadges(task)}
                </div>
                <div class="task-card-actions">
                    <button type="button" class="small-btn ghost-btn" data-task-edit="${escapeHTML(task.id)}">Edit</button>
                    <button type="button" class="small-btn danger-btn" data-task-delete="${escapeHTML(task.id)}">Delete</button>
                </div>`;
            list.appendChild(item);
        });
    }

    function renderTaskKanbanView(filtered) {
        const columns = {
            todo: $("kanbanTodoList"),
            "in-progress": $("kanbanInProgressList"),
            done: $("kanbanDoneList")
        };

        Object.values(columns).forEach(col => { col.innerHTML = ""; });

        const counts = { todo: 0, "in-progress": 0, done: 0 };

        filtered.forEach(task => {
            const colKey = columns[task.status] ? task.status : (task.completed ? "done" : "todo");
            counts[colKey]++;

            const card = document.createElement("div");
            card.className = "kanban-card";
            card.draggable = true;
            card.dataset.taskId = task.id;
            card.dataset.taskStatus = colKey;
            card.innerHTML = `
                <div class="task-card-title ${colKey === "done" ? "completed-task" : ""}">${escapeHTML(task.title || task.text)}</div>
                ${task.description ? `<div class="task-card-desc">${escapeHTML(task.description)}</div>` : ""}
                ${renderTaskMetaBadges(task)}
                <div class="kanban-card-actions">
                    <button type="button" class="small-btn ghost-btn" data-task-edit="${escapeHTML(task.id)}">Edit</button>
                    <button type="button" class="small-btn danger-btn" data-task-delete="${escapeHTML(task.id)}">Delete</button>
                </div>`;
            columns[colKey].appendChild(card);
        });

        $("kanbanTodoCount").textContent = counts.todo;
        $("kanbanInProgressCount").textContent = counts["in-progress"];
        $("kanbanDoneCount").textContent = counts.done;
    }

    function renderTaskCalendarView(filtered) {
        const year = calendarCursor.getFullYear();
        const month = calendarCursor.getMonth();
        const firstDay = new Date(year, month, 1);
        const startWeekday = firstDay.getDay();
        const gridStart = new Date(year, month, 1 - startWeekday);
        const todayKey = getTodayDateKey();

        $("calendarMonthLabel").textContent = firstDay.toLocaleDateString(undefined, {
            month: "long",
            year: "numeric"
        });

        const grid = $("calendarGrid");
        grid.innerHTML = "";

        for (let i = 0; i < 42; i++) {
            const cellDate = new Date(
                gridStart.getFullYear(),
                gridStart.getMonth(),
                gridStart.getDate() + i
            );
            const cellKey = `${cellDate.getFullYear()}-${String(cellDate.getMonth() + 1).padStart(2, "0")}-${String(cellDate.getDate()).padStart(2, "0")}`;
            const isOtherMonth = cellDate.getMonth() !== month;

            const cell = document.createElement("div");
            cell.className = `calendar-cell${isOtherMonth ? " other-month" : ""}${cellKey === todayKey ? " today" : ""}`;

            const top = document.createElement("div");
            top.className = "calendar-cell-top";
            top.innerHTML = `
                <span>${cellDate.getDate()}</span>
                <button type="button" class="calendar-add-day" data-calendar-add="${cellKey}" title="Add task on ${cellKey}">+</button>`;
            cell.appendChild(top);

            const dayTasks = filtered.filter(t => t.dueDate && t.dueDate.slice(0, 10) === cellKey);
            dayTasks.forEach(task => {
                const pill = document.createElement("div");
                pill.className = `calendar-task-pill ${taskPriorityClass(task.priority)}${task.completed || task.status === "done" ? " done" : ""}`;
                pill.dataset.calendarTask = task.id;
                pill.textContent = task.title || task.text;
                pill.title = `${task.title || task.text} (${taskPriorityClass(task.priority).replace("priority-", "")})`;
                cell.appendChild(pill);
            });

            grid.appendChild(cell);
        }
    }

    function renderProjectDetails(project) {
        const timeline = getTimelineInfo(project);
        $("projectDetails").hidden = false;
        $("detailProjectName").textContent = project.name;
        $("detailProjectDescription").textContent =
            project.description || "No description added yet.";
        $("detailProjectTimeline").textContent =
            `Timeline: ${formatDateRange(project)}`;
        $("archiveCurrentProjectBtn").textContent = project.archived ? "Restore" : "Archive";

        $("detailProjectBadges").innerHTML = `
            <span class="pill-badge category-badge">${escapeHTML(project.category || "Personal")}</span>
            <span class="pill-badge ${priorityClass(project.priority)}">${escapeHTML(project.priority || "Medium")} Priority</span>
            <span class="pill-badge">${escapeHTML(project.status)}</span>
            <span class="timeline-status-pill ${timeline.tone}">${escapeHTML(timeline.label)}</span>
            ${project.archived ? '<span class="pill-badge">Archived</span>' : ""}`;

        $("detailProjectNotes").value = project.notes || "";
        renderProjectMilestones(project);
        renderProjectAttachments(project);
        renderProjectTasks();
    }

    function openProject(id) {
        const project = projects.find(p => p.id === id);
        if (!project) return;

        selectedProjectId = id;
        $("projectNotesStatus").textContent = "";
        $("attachmentStatus").textContent = "";
        renderProjectDetails(project);
        $("projectDetails").scrollIntoView({ behavior: "smooth" });
    }

    function renderProjectMilestones(project) {
        const milestones = Array.isArray(project.milestones) ? project.milestones : [];
        const done = milestones.filter(m => m.completed).length;
        const pct = milestones.length ? Math.round((done / milestones.length) * 100) : 0;

        $("projectMilestoneProgressFill").style.width = `${pct}%`;
        $("projectMilestoneProgressText").textContent =
            `${done}/${milestones.length} milestones (${pct}%)`;

        const container = $("projectMilestoneList");
        container.innerHTML = "";

        if (!milestones.length) {
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = "No milestones yet. Break this project into milestones above.";
            container.appendChild(empty);
            return;
        }

        milestones.forEach(milestone => {
            const item = document.createElement("div");
            item.className = "task-item";
            item.innerHTML = `
                <input type="checkbox" data-milestone-check="${escapeHTML(milestone.id)}" ${milestone.completed ? "checked" : ""}>
                <span class="${milestone.completed ? "completed-task" : ""}">${escapeHTML(milestone.title)}</span>
                <button type="button" class="small-btn danger-btn" data-milestone-delete="${escapeHTML(milestone.id)}">Delete</button>`;
            container.appendChild(item);
        });
    }

    function renderProjectAttachments(project) {
        const attachments = Array.isArray(project.attachments) ? project.attachments : [];
        const container = $("projectAttachmentList");
        container.innerHTML = "";

        if (!attachments.length) {
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = "No files attached yet.";
            container.appendChild(empty);
            return;
        }

        attachments.forEach(attachment => {
            const uploadedText = attachment.uploadedAt
                ? new Date(attachment.uploadedAt).toLocaleString()
                : "";
            const row = document.createElement("div");
            row.className = "attachment-item";
            row.innerHTML = `
                <div class="attachment-info">
                    <strong>${escapeHTML(attachment.name)}</strong>
                    <small>Uploaded ${escapeHTML(uploadedText)}</small>
                </div>
                <div class="attachment-actions">
                    <button type="button" class="small-btn ghost-btn" data-attachment-download="${escapeHTML(attachment.id)}">Download</button>
                    <button type="button" class="small-btn danger-btn" data-attachment-delete="${escapeHTML(attachment.id)}">Remove</button>
                </div>`;
            container.appendChild(row);
        });
    }

    function renderProjectTasks() {
        const container = $("projectTaskList");
        container.innerHTML = "";

        const related = tasks.filter(t => t.projectId === selectedProjectId);

        if (!related.length) {
            container.textContent = "No tasks linked to this project yet.";
            return;
        }

        related.forEach(task => {
            const item = document.createElement("div");
            item.className = "task-item";
            item.innerHTML = `
                <input type="checkbox" data-task-check="${escapeHTML(task.id)}" ${task.completed ? "checked" : ""}>
                <span class="${task.completed ? "completed-task" : ""}">${escapeHTML(task.title || task.text)}</span>
                <button type="button" class="small-btn ghost-btn" data-task-edit="${escapeHTML(task.id)}">Edit</button>
                <button type="button" class="small-btn danger-btn" data-task-delete="${escapeHTML(task.id)}">Delete</button>`;
            container.appendChild(item);
        });
    }

    function startEditing(project) {
        editingProjectId = project.id;
        $("projectName").value = project.name;
        $("projectDescription").value = project.description || "";
        $("projectCategory").value = project.category || "Personal";
        $("projectPriority").value = project.priority || "Medium";
        $("projectStatus").value = project.status || "Not Started";
        $("projectStartDate").value = project.startDate || "";
        $("projectDeadline").value = project.deadline || "";
        $("projectNotes").value = project.notes || "";
        $("addProjectBtn").textContent = "Save Project Changes";
        $("cancelEditProjectBtn").hidden = false;
        $("projectName").scrollIntoView({ behavior: "smooth", block: "center" });
        $("projectName").focus();
    }

    $("cancelEditProjectBtn").addEventListener("click", resetProjectForm);

    $("addProjectBtn").addEventListener("click", async () => {
        const name = $("projectName").value.trim();

        if (!name) {
            alert("Please enter a project name.");
            return;
        }

        const payload = {
            name,
            description: $("projectDescription").value.trim(),
            category: $("projectCategory").value,
            priority: $("projectPriority").value,
            status: $("projectStatus").value,
            startDate: $("projectStartDate").value,
            deadline: $("projectDeadline").value,
            notes: $("projectNotes").value
        };

        const button = $("addProjectBtn");
        button.disabled = true;

        try {
            if (editingProjectId) {
                const data = await authFetch(
                    `/api/projects/${encodeURIComponent(editingProjectId)}`,
                    {
                        method: "PUT",
                        body: JSON.stringify(payload)
                    }
                );
                replaceProjectInState(data.project);
            } else {
                const data = await authFetch("/api/projects", {
                    method: "POST",
                    body: JSON.stringify(payload)
                });
                projects.push(data.project);
            }

            resetProjectForm();
            renderAll();
        } catch (error) {
            if (!error.isAuthError) {
                alert(error.message || "Could not save project.");
            }
        } finally {
            button.disabled = false;
        }
    });

    async function toggleProjectArchive(id) {
        try {
            const data = await authFetch(`/api/projects/${encodeURIComponent(id)}/archive`, {
                method: "PATCH",
                body: JSON.stringify({})
            });
            replaceProjectInState(data.project);
            renderAll();
        } catch (error) {
            if (!error.isAuthError) {
                alert(error.message || "Could not update archive status.");
            }
        }
    }

    $("projectList").addEventListener("click", event => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;

        const project = projects.find(p => p.id === button.dataset.id);
        if (!project) return;

        if (button.dataset.action === "open") openProject(project.id);
        if (button.dataset.action === "edit") startEditing(project);
        if (button.dataset.action === "archive") toggleProjectArchive(project.id);

        if (button.dataset.action === "delete" &&
            confirm(`Delete "${project.name}"?`)) {
            deleteProject(project.id);
        }
    });

    async function deleteProject(id) {
        try {
            await authFetch(`/api/projects/${encodeURIComponent(id)}`, {
                method: "DELETE"
            });

            projects = projects.filter(p => p.id !== id);
            tasks.forEach(t => {
                if (t.projectId === id) t.projectId = null;
            });

            if (selectedProjectId === id) {
                selectedProjectId = null;
                $("projectDetails").hidden = true;
            }

            if (editingProjectId === id) {
                resetProjectForm();
            }

            renderAll();
        } catch (error) {
            if (!error.isAuthError) {
                alert(error.message || "Could not delete project.");
            }
        }
    }

    $("closeProjectBtn").addEventListener("click", () => {
        $("projectDetails").hidden = true;
        selectedProjectId = null;
    });

    $("editProjectBtn").addEventListener("click", () => {
        const project = projects.find(p => p.id === selectedProjectId);
        if (project) startEditing(project);
    });

    $("archiveCurrentProjectBtn").addEventListener("click", () => {
        if (selectedProjectId) toggleProjectArchive(selectedProjectId);
    });

    $("deleteCurrentProjectBtn").addEventListener("click", () => {
        const project = projects.find(p => p.id === selectedProjectId);
        if (project && confirm(`Delete "${project.name}"?`)) {
            deleteProject(project.id);
        }
    });

    async function handleAddMilestone() {
        if (!selectedProjectId) return;
        const input = $("newMilestoneInput");
        const title = input.value.trim();
        if (!title) return;

        const btn = $("addMilestoneBtn");
        btn.disabled = true;

        try {
            const data = await authFetch(
                `/api/projects/${encodeURIComponent(selectedProjectId)}/milestones`,
                {
                    method: "POST",
                    body: JSON.stringify({ title })
                }
            );
            replaceProjectInState(data.project);
            input.value = "";
            renderAll();
        } catch (error) {
            if (!error.isAuthError) {
                alert(error.message || "Could not add milestone.");
            }
        } finally {
            btn.disabled = false;
        }
    }

    $("addMilestoneBtn").addEventListener("click", handleAddMilestone);
    $("newMilestoneInput").addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            handleAddMilestone();
        }
    });

    $("projectMilestoneList").addEventListener("change", async event => {
        const checkbox = event.target.closest("input[data-milestone-check]");
        if (!checkbox || !selectedProjectId) return;

        const milestoneId = checkbox.dataset.milestoneCheck;
        const completed = checkbox.checked;
        checkbox.disabled = true;

        try {
            const data = await authFetch(
                `/api/projects/${encodeURIComponent(selectedProjectId)}/milestones/${encodeURIComponent(milestoneId)}`,
                {
                    method: "PUT",
                    body: JSON.stringify({ completed })
                }
            );
            replaceProjectInState(data.project);
            renderAll();
        } catch (error) {
            checkbox.checked = !completed;
            if (!error.isAuthError) {
                alert(error.message || "Could not update milestone.");
            }
        } finally {
            checkbox.disabled = false;
        }
    });

    $("projectMilestoneList").addEventListener("click", async event => {
        const deleteBtn = event.target.closest("button[data-milestone-delete]");
        if (!deleteBtn || !selectedProjectId) return;

        const milestoneId = deleteBtn.dataset.milestoneDelete;
        deleteBtn.disabled = true;

        try {
            const data = await authFetch(
                `/api/projects/${encodeURIComponent(selectedProjectId)}/milestones/${encodeURIComponent(milestoneId)}`,
                { method: "DELETE" }
            );
            replaceProjectInState(data.project);
            renderAll();
        } catch (error) {
            if (!error.isAuthError) {
                alert(error.message || "Could not delete milestone.");
            }
        } finally {
            deleteBtn.disabled = false;
        }
    });

    $("saveProjectNotesBtn").addEventListener("click", async () => {
        if (!selectedProjectId) return;

        const btn = $("saveProjectNotesBtn");
        const statusEl = $("projectNotesStatus");
        const notes = $("detailProjectNotes").value;

        btn.disabled = true;
        statusEl.classList.remove("error");
        statusEl.textContent = "Saving...";

        try {
            const data = await authFetch(
                `/api/projects/${encodeURIComponent(selectedProjectId)}`,
                {
                    method: "PUT",
                    body: JSON.stringify({ notes })
                }
            );
            replaceProjectInState(data.project);
            statusEl.textContent = "Notes saved ✓";
        } catch (error) {
            if (!error.isAuthError) {
                statusEl.classList.add("error");
                statusEl.textContent = error.message || "Could not save notes.";
            }
        } finally {
            btn.disabled = false;
        }
    });

    $("uploadAttachmentBtn").addEventListener("click", async () => {
        if (!selectedProjectId) return;

        const input = $("projectAttachmentInput");
        const statusEl = $("attachmentStatus");
        const file = input.files?.[0];

        if (!file) {
            statusEl.classList.add("error");
            statusEl.textContent = "Please select a file first.";
            return;
        }

        const btn = $("uploadAttachmentBtn");
        btn.disabled = true;
        statusEl.classList.remove("error");
        statusEl.textContent = "Uploading...";

        try {
            const formData = new FormData();
            formData.append("file", file);

            const data = await authFetch(
                `/api/projects/${encodeURIComponent(selectedProjectId)}/attachments`,
                {
                    method: "POST",
                    body: formData
                }
            );
            replaceProjectInState(data.project);
            input.value = "";
            statusEl.textContent = "File uploaded ✓";
            renderAll();
        } catch (error) {
            if (!error.isAuthError) {
                statusEl.classList.add("error");
                statusEl.textContent = error.message || "File upload failed.";
            }
        } finally {
            btn.disabled = false;
        }
    });

    $("projectAttachmentList").addEventListener("click", async event => {
        if (!selectedProjectId) return;
        const project = projects.find(p => p.id === selectedProjectId);
        if (!project) return;

        const downloadBtn = event.target.closest("button[data-attachment-download]");
        if (downloadBtn) {
            const att = project.attachments.find(a => a.id === downloadBtn.dataset.attachmentDownload);
            if (!att) return;

            const token = getToken();
            if (!token) {
                handleUnauthorized("Please log in to download attachments.");
                return;
            }

            downloadBtn.disabled = true;
            try {
                const res = await fetch(att.url, {
                    headers: { Authorization: `Bearer ${token}` }
                });
                if (res.status === 401) {
                    handleUnauthorized("Session expired. Please log in again.");
                    return;
                }
                if (!res.ok) {
                    const errData = await parseJsonResponse(res).catch(() => ({}));
                    throw new Error(errData.error || "Could not download file.");
                }
                const blob = await res.blob();
                const blobUrl = URL.createObjectURL(blob);
                const link = document.createElement("a");
                link.href = blobUrl;
                link.download = att.name || "attachment";
                document.body.appendChild(link);
                link.click();
                link.remove();
                URL.revokeObjectURL(blobUrl);
            } catch (error) {
                alert(error.message || "Download failed.");
            } finally {
                downloadBtn.disabled = false;
            }
            return;
        }

        const deleteBtn = event.target.closest("button[data-attachment-delete]");
        if (!deleteBtn) return;

        const attachmentId = deleteBtn.dataset.attachmentDelete;
        deleteBtn.disabled = true;

        try {
            const data = await authFetch(
                `/api/projects/${encodeURIComponent(selectedProjectId)}/attachments/${encodeURIComponent(attachmentId)}`,
                { method: "DELETE" }
            );
            replaceProjectInState(data.project);
            renderAll();
        } catch (error) {
            if (!error.isAuthError) {
                alert(error.message || "Could not remove attachment.");
            }
        } finally {
            deleteBtn.disabled = false;
        }
    });

    function replaceTaskInState(updatedTask) {
        const index = tasks.findIndex(t => t.id === updatedTask.id);
        if (index !== -1) {
            tasks[index] = updatedTask;
        } else {
            tasks.push(updatedTask);
        }
        tasks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }

    async function updateTaskOnServer(id, payload) {
        const data = await authFetch(`/api/tasks/${encodeURIComponent(id)}`, {
            method: "PUT",
            body: JSON.stringify(payload)
        });
        replaceTaskInState(data.task);
        if (data.nextTask) {
            tasks.push(data.nextTask);
        }
        tasks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        renderAll();
        checkBrowserReminders();
        return data;
    }

    async function persistTaskOrder(orderedIds, extraUpdates = null) {
        try {
            const body = extraUpdates
                ? { updates: extraUpdates }
                : { orderedIds };
            const data = await authFetch("/api/tasks/reorder", {
                method: "PUT",
                body: JSON.stringify(body)
            });
            if (Array.isArray(data.tasks)) {
                tasks = data.tasks;
            }
            renderAll();
        } catch (error) {
            if (!error.isAuthError) {
                alert(error.message || "Could not reorder tasks.");
            }
        }
    }

    async function addTask(text, projectId = null) {
        const cleanText = String(text || "").trim();
        if (!cleanText) return false;

        const duplicate = tasks.some(t =>
            !t.completed &&
            (t.title || t.text).toLowerCase() === cleanText.toLowerCase() &&
            t.projectId === projectId
        );

        if (duplicate) {
            alert("This task is already in your active task list.");
            return false;
        }

        try {
            const data = await authFetch("/api/tasks", {
                method: "POST",
                body: JSON.stringify({ title: cleanText, text: cleanText, projectId })
            });

            tasks.push(data.task);
            renderAll();
            checkBrowserReminders();
            return true;
        } catch (error) {
            if (!error.isAuthError) {
                alert(error.message || "Could not save task.");
            }
            return false;
        }
    }

    $("addTaskBtn").addEventListener("click", async () => {
        const text = $("taskInput").value.trim();

        if (!text) {
            alert("Please enter a task first.");
            return;
        }

        const button = $("addTaskBtn");
        button.disabled = true;

        try {
            if (await addTask(text, $("taskProjectSelect").value || null)) {
                $("taskInput").value = "";
            }
        } finally {
            button.disabled = false;
        }
    });

    function renderModalSubtasks() {
        const list = $("taskModalSubtaskList");
        list.innerHTML = "";

        if (!modalSubtasks.length) {
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = "No subtasks added yet.";
            list.appendChild(empty);
            return;
        }

        modalSubtasks.forEach((sub, idx) => {
            const row = document.createElement("div");
            row.className = "task-item";
            row.innerHTML = `
                <input type="checkbox" data-modal-sub-check="${idx}" ${sub.completed ? "checked" : ""}>
                <span class="${sub.completed ? "completed-task" : ""}">${escapeHTML(sub.title)}</span>
                <button type="button" class="small-btn danger-btn" data-modal-sub-delete="${idx}">Delete</button>`;
            list.appendChild(row);
        });
    }

    function openTaskModal(taskId = null, prefill = {}) {
        renderProjectDropdown();
        editingTaskId = taskId;

        if (taskId) {
            const task = tasks.find(t => t.id === taskId);
            if (!task) return;

            $("taskModalHeading").textContent = "Edit Task";
            $("taskModalTitleInput").value = task.title || task.text || "";
            $("taskModalDescriptionInput").value = task.description || "";
            $("taskModalProjectSelect").value = task.projectId || "";
            $("taskModalStatusSelect").value = task.status || (task.completed ? "done" : "todo");
            $("taskModalPrioritySelect").value = task.priority || "Medium";
            $("taskModalCategorySelect").value = task.category || "Personal";
            $("taskModalDueDateInput").value = task.dueDate ? task.dueDate.slice(0, 10) : "";
            $("taskModalRecurringSelect").value = task.recurring || "none";
            $("taskModalReminderInput").checked = Boolean(task.reminder);
            $("taskModalReminderTimeInput").value = task.reminderTime || "";
            modalSubtasks = Array.isArray(task.subtasks)
                ? task.subtasks.map(s => ({ id: s.id, title: s.title, completed: Boolean(s.completed) }))
                : [];
        } else {
            $("taskModalHeading").textContent = "New Task";
            $("taskModalTitleInput").value = "";
            $("taskModalDescriptionInput").value = "";
            $("taskModalProjectSelect").value = prefill.projectId || $("taskProjectSelect").value || "";
            $("taskModalStatusSelect").value = prefill.status || "todo";
            $("taskModalPrioritySelect").value = "Medium";
            $("taskModalCategorySelect").value = "Personal";
            $("taskModalDueDateInput").value = prefill.dueDate || "";
            $("taskModalRecurringSelect").value = "none";
            $("taskModalReminderInput").checked = false;
            $("taskModalReminderTimeInput").value = "";
            modalSubtasks = [];
        }

        $("taskModalSubtaskInput").value = "";
        renderModalSubtasks();
        $("taskModal").hidden = false;
        $("taskModalTitleInput").focus();
    }

    function closeTaskModal() {
        $("taskModal").hidden = true;
        editingTaskId = null;
        modalSubtasks = [];
    }

    $("openNewTaskModalBtn").addEventListener("click", () => openTaskModal());
    $("closeTaskModalBtn").addEventListener("click", closeTaskModal);
    $("closeTaskModalX").addEventListener("click", closeTaskModal);
    $("taskModal").addEventListener("click", event => {
        if (event.target === $("taskModal")) closeTaskModal();
    });

    function addModalSubtask() {
        const input = $("taskModalSubtaskInput");
        const title = input.value.trim();
        if (!title) return;

        modalSubtasks.push({
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            title,
            completed: false
        });
        input.value = "";
        renderModalSubtasks();
    }

    $("addModalSubtaskBtn").addEventListener("click", addModalSubtask);
    $("taskModalSubtaskInput").addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            addModalSubtask();
        }
    });

    $("taskModalSubtaskList").addEventListener("change", event => {
        const cb = event.target.closest("input[data-modal-sub-check]");
        if (!cb) return;
        const idx = Number(cb.dataset.modalSubCheck);
        if (modalSubtasks[idx]) {
            modalSubtasks[idx].completed = cb.checked;
            renderModalSubtasks();
        }
    });

    $("taskModalSubtaskList").addEventListener("click", event => {
        const btn = event.target.closest("button[data-modal-sub-delete]");
        if (!btn) return;
        const idx = Number(btn.dataset.modalSubDelete);
        modalSubtasks.splice(idx, 1);
        renderModalSubtasks();
    });

    $("taskModalForm").addEventListener("submit", async event => {
        event.preventDefault();
        const title = $("taskModalTitleInput").value.trim();
        if (!title) {
            alert("Please enter a task title.");
            return;
        }

        const payload = {
            title,
            text: title,
            description: $("taskModalDescriptionInput").value.trim(),
            projectId: $("taskModalProjectSelect").value || null,
            status: $("taskModalStatusSelect").value,
            priority: $("taskModalPrioritySelect").value,
            category: $("taskModalCategorySelect").value,
            dueDate: $("taskModalDueDateInput").value,
            recurring: $("taskModalRecurringSelect").value,
            reminder: $("taskModalReminderInput").checked,
            reminderTime: $("taskModalReminderTimeInput").value,
            subtasks: modalSubtasks
        };

        const saveBtn = $("saveTaskModalBtn");
        saveBtn.disabled = true;

        try {
            if (editingTaskId) {
                await updateTaskOnServer(editingTaskId, payload);
            } else {
                const data = await authFetch("/api/tasks", {
                    method: "POST",
                    body: JSON.stringify(payload)
                });
                tasks.push(data.task);
                renderAll();
                checkBrowserReminders();
            }
            closeTaskModal();
        } catch (error) {
            if (!error.isAuthError) {
                alert(error.message || "Could not save task.");
            }
        } finally {
            saveBtn.disabled = false;
        }
    });

    $("taskSearchInput").addEventListener("input", event => {
        taskFilters.search = event.target.value;
        renderTasks();
    });
    $("taskFilterPriority").addEventListener("change", event => {
        taskFilters.priority = event.target.value;
        renderTasks();
    });
    $("taskFilterCategory").addEventListener("change", event => {
        taskFilters.category = event.target.value;
        renderTasks();
    });
    $("taskFilterStatus").addEventListener("change", event => {
        taskFilters.status = event.target.value;
        renderTasks();
    });
    $("clearTaskFiltersBtn").addEventListener("click", () => {
        taskFilters = { search: "", priority: "", category: "", status: "" };
        $("taskSearchInput").value = "";
        $("taskFilterPriority").value = "";
        $("taskFilterCategory").value = "";
        $("taskFilterStatus").value = "";
        renderTasks();
    });

    $("taskViewListBtn").addEventListener("click", () => {
        taskViewMode = "list";
        renderTasks();
    });
    $("taskViewKanbanBtn").addEventListener("click", () => {
        taskViewMode = "kanban";
        renderTasks();
    });
    $("taskViewCalendarBtn").addEventListener("click", () => {
        taskViewMode = "calendar";
        renderTasks();
    });

    $("calendarPrevBtn").addEventListener("click", () => {
        calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() - 1, 1);
        renderTasks();
    });
    $("calendarNextBtn").addEventListener("click", () => {
        calendarCursor = new Date(calendarCursor.getFullYear(), calendarCursor.getMonth() + 1, 1);
        renderTasks();
    });
    $("calendarTodayBtn").addEventListener("click", () => {
        calendarCursor = new Date();
        renderTasks();
    });
    $("calendarGrid").addEventListener("click", event => {
        const addBtn = event.target.closest("button[data-calendar-add]");
        if (addBtn) {
            openTaskModal(null, { dueDate: addBtn.dataset.calendarAdd });
            return;
        }
        const pill = event.target.closest("[data-calendar-task]");
        if (pill) {
            openTaskModal(pill.dataset.calendarTask);
        }
    });

    async function handleTaskAction(event) {
        const checkbox = event.target.closest("input[data-task-check]");
        const editButton = event.target.closest("button[data-task-edit]");
        const deleteButton = event.target.closest("button[data-task-delete]");

        if (event.type === "change" && checkbox) {
            const id = checkbox.dataset.taskCheck;
            const completed = checkbox.checked;
            checkbox.disabled = true;

            try {
                await updateTaskOnServer(id, {
                    completed,
                    status: completed ? "done" : "todo"
                });
            } catch (error) {
                checkbox.checked = !completed;
                if (!error.isAuthError) {
                    alert(error.message || "Could not update task.");
                }
            } finally {
                checkbox.disabled = false;
            }
        } else if (event.type === "click" && editButton) {
            openTaskModal(editButton.dataset.taskEdit);
        } else if (event.type === "click" && deleteButton) {
            const id = deleteButton.dataset.taskDelete;
            deleteButton.disabled = true;

            try {
                await authFetch(`/api/tasks/${encodeURIComponent(id)}`, {
                    method: "DELETE"
                });
                tasks = tasks.filter(t => t.id !== id);
                renderAll();
            } catch (error) {
                if (!error.isAuthError) {
                    alert(error.message || "Could not delete task.");
                }
            } finally {
                deleteButton.disabled = false;
            }
        }
    }

    $("taskList").addEventListener("change", handleTaskAction);
    $("taskList").addEventListener("click", handleTaskAction);
    $("taskKanbanView").addEventListener("click", handleTaskAction);
    $("projectTaskList").addEventListener("change", handleTaskAction);
    $("projectTaskList").addEventListener("click", handleTaskAction);
    $("dashboardTaskTracker").addEventListener("change", handleTaskAction);

    // HTML5 Drag & Drop for List Reordering
    $("taskList").addEventListener("dragstart", event => {
        const card = event.target.closest(".task-card[data-task-id]");
        if (!card) return;
        draggedTaskId = card.dataset.taskId;
        card.classList.add("dragging");
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", draggedTaskId);
    });

    $("taskList").addEventListener("dragover", event => {
        const targetCard = event.target.closest(".task-card[data-task-id]");
        if (!targetCard || targetCard.dataset.taskId === draggedTaskId) return;
        event.preventDefault();
        targetCard.classList.add("drag-over");
    });

    $("taskList").addEventListener("dragleave", event => {
        const targetCard = event.target.closest(".task-card[data-task-id]");
        if (targetCard) targetCard.classList.remove("drag-over");
    });

    $("taskList").addEventListener("drop", async event => {
        const targetCard = event.target.closest(".task-card[data-task-id]");
        if (!targetCard) return;
        event.preventDefault();
        targetCard.classList.remove("drag-over");

        const sourceId = draggedTaskId || event.dataTransfer.getData("text/plain");
        const targetId = targetCard.dataset.taskId;
        if (!sourceId || !targetId || sourceId === targetId) return;

        const ordered = [...tasks].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        const fromIdx = ordered.findIndex(t => t.id === sourceId);
        const toIdx = ordered.findIndex(t => t.id === targetId);
        if (fromIdx === -1 || toIdx === -1) return;

        const [moved] = ordered.splice(fromIdx, 1);
        ordered.splice(toIdx, 0, moved);
        ordered.forEach((t, idx) => { t.order = idx; });
        tasks = ordered;
        renderTasks();

        await persistTaskOrder(ordered.map(t => t.id));
    });

    $("taskList").addEventListener("dragend", () => {
        draggedTaskId = null;
        $("taskList").querySelectorAll(".dragging, .drag-over").forEach(el => {
            el.classList.remove("dragging", "drag-over");
        });
    });

    // HTML5 Drag & Drop for Kanban Columns & Reordering
    $("taskKanbanView").addEventListener("dragstart", event => {
        const card = event.target.closest(".kanban-card[data-task-id]");
        if (!card) return;
        draggedTaskId = card.dataset.taskId;
        card.classList.add("dragging");
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("text/plain", draggedTaskId);
    });

    $("taskKanbanView").addEventListener("dragover", event => {
        const zone = event.target.closest(".kanban-dropzone[data-kanban-status]");
        if (!zone) return;
        event.preventDefault();
        zone.classList.add("drag-over");
    });

    $("taskKanbanView").addEventListener("dragleave", event => {
        const zone = event.target.closest(".kanban-dropzone[data-kanban-status]");
        if (zone && !zone.contains(event.relatedTarget)) {
            zone.classList.remove("drag-over");
        }
    });

    $("taskKanbanView").addEventListener("drop", async event => {
        const zone = event.target.closest(".kanban-dropzone[data-kanban-status]");
        if (!zone) return;
        event.preventDefault();
        zone.classList.remove("drag-over");

        const sourceId = draggedTaskId || event.dataTransfer.getData("text/plain");
        const newStatus = zone.dataset.kanbanStatus;
        const sourceTask = tasks.find(t => t.id === sourceId);
        if (!sourceTask || !newStatus) return;

        const targetCard = event.target.closest(".kanban-card[data-task-id]");
        const targetId = targetCard && targetCard.dataset.taskId !== sourceId
            ? targetCard.dataset.taskId
            : null;

        if (sourceTask.status !== newStatus) {
            try {
                await updateTaskOnServer(sourceId, {
                    status: newStatus,
                    completed: newStatus === "done"
                });
            } catch (error) {
                if (!error.isAuthError) {
                    alert(error.message || "Could not move task.");
                }
                return;
            }
        }

        if (targetId) {
            const ordered = [...tasks].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
            const fromIdx = ordered.findIndex(t => t.id === sourceId);
            const toIdx = ordered.findIndex(t => t.id === targetId);
            if (fromIdx !== -1 && toIdx !== -1) {
                const [moved] = ordered.splice(fromIdx, 1);
                ordered.splice(toIdx, 0, moved);
                ordered.forEach((t, idx) => { t.order = idx; });
                tasks = ordered;
                renderTasks();
                await persistTaskOrder(ordered.map(t => t.id));
            }
        }
    });

    $("taskKanbanView").addEventListener("dragend", () => {
        draggedTaskId = null;
        $("taskKanbanView").querySelectorAll(".dragging, .drag-over").forEach(el => {
            el.classList.remove("dragging", "drag-over");
        });
    });

    function showSuggestedTasks(suggestions, projectId) {
        let container = $("suggestedTaskList");

        if (!container) {
            container = document.createElement("div");
            container.id = "suggestedTaskList";
            $("recoveryResults").insertAdjacentElement("afterend", container);
        }

        container.innerHTML = "";

        if (!Array.isArray(suggestions) || !suggestions.length) return;

        const heading = document.createElement("h3");
        heading.textContent = "🌱 Suggested tasks";
        container.appendChild(heading);

        suggestions.forEach(suggestion => {
            const text = typeof suggestion === "string"
                ? suggestion
                : suggestion.text;

            if (!text || typeof text !== "string") return;

            const card = document.createElement("div");
            card.className = "task-item";

            const description = document.createElement("span");
            description.textContent = text;

            const button = document.createElement("button");
            button.textContent = "＋ Add to My Tasks";

            button.addEventListener("click", async () => {
                button.disabled = true;
                const added = await addTask(text, projectId);
                if (added) {
                    button.textContent = "✓ Added!";
                } else {
                    button.disabled = false;
                }
            });

            card.append(description, button);
            container.appendChild(card);
        });
    }

    const startBtn = $("startBtn");
    if (startBtn) {
        startBtn.addEventListener("click", () => {
            $("recoverySection").scrollIntoView({ behavior: "smooth" });
        });
    }

    $("dashboardRecoverBtn").addEventListener("click", () => {
        $("recoverySection").scrollIntoView({ behavior: "smooth" });
    });

    $("recoverBtn").addEventListener("click", async () => {
        const input = $("recoveryInput");
        const button = $("recoverBtn");
        const status = $("recoveryStatus");
        const results = $("recoveryResults");
        const request = input.value.trim();

        if (!request) {
            status.textContent = "Please describe your unfinished work first.";
            return;
        }

        if (!getToken()) {
            switchAuthTab("login");
            showAuth("Please log in to use AI Recovery.");
            return;
        }

        button.disabled = true;
        button.textContent = "Recovering your work...";
        status.textContent = "Magic Star is preparing your plan...";
        results.textContent = "";

        const oldSuggestions = $("suggestedTaskList");
        if (oldSuggestions) oldSuggestions.innerHTML = "";

        const matchingProject = projects.find(p =>
            !p.archived && request.toLowerCase().includes(p.name.toLowerCase())
        );

        const projectId =
            matchingProject?.id ||
            $("taskProjectSelect").value ||
            null;

        try {
            const data = await authFetch("/api/recover", {
                method: "POST",
                body: JSON.stringify({
                    task: request,
                    context: buildProjectContext(),
                    projectId
                })
            });

            results.textContent = data.plan || "No recovery plan was returned.";

            if (data.recovery) {
                recoveryHistory.unshift(data.recovery);
            }
            if (typeof data.recoveryStreak === "number") {
                recoveryStreak = data.recoveryStreak;
            }
            renderDashboard();

            showSuggestedTasks(data.suggestedTasks, projectId);
            status.textContent = "Your recovery plan is ready! ✨";
        } catch (error) {
            if (!error.isAuthError) {
                console.error(error);
                status.textContent =
                    error.message || "Something went wrong. Please try again.";
            }
        } finally {
            button.disabled = false;
            button.textContent = "Recover My Work";
        }
    });

    renderAll();
    initializeAuth();
});
