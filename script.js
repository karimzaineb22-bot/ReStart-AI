document.addEventListener("DOMContentLoaded", () => {
    const $ = id => document.getElementById(id);
    const TOKEN_KEY = "restart_token";
    const USER_KEY = "restart_user";
    const THEME_KEY = "restart_theme";

    let projects = [];
    let tasks = [];
    let notifications = [];
    let recoveryHistory = [];
    let recoveryStreak = 0;
    let currentUser = null;
    let activeNav = "dashboard";
    let selectedProjectId = null;
    let editingProjectId = null;
    let projectFilter = "active";
    let taskViewMode = "list";
    let taskFilters = { search: "", projectId: "", priority: "", category: "", status: "", due: "", sortBy: "order" };
    let calendarCursor = new Date();
    let selectedCalendarDate = "";
    let editingTaskId = null;
    let modalSubtasks = [];
    let draggedTaskId = null;
    let reminderIntervalId = null;
    const notifiedTaskIds = new Set();

    const VIEW_META = {
        dashboard: { title: "Dashboard", subtitle: "Overview of your projects, tasks, and recovery momentum" },
        projects: { title: "My Projects", subtitle: "Organize initiatives, milestones, notes, and attachments" },
        "project-details": { title: "Project Details", subtitle: "Milestones, notes, attachments, and linked tasks" },
        tasks: { title: "My Tasks", subtitle: "Filter, sort, and track your day-to-day execution" },
        kanban: { title: "Kanban Board", subtitle: "Move tasks across To Do, In Progress, and Completed" },
        calendar: { title: "Calendar", subtitle: "Scheduled tasks and active project deadlines" },
        ai: { title: "Magic Star AI", subtitle: "Resume stalled work with context-aware recovery plans" },
        notifications: { title: "Notifications", subtitle: "Deadline alerts and reminder inbox" },
        insights: { title: "Progress & Insights", subtitle: "Real-time workspace metrics and breakdowns" },
        settings: { title: "Settings", subtitle: "Appearance and active workspace session" }
    };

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

    // =====================================================
    // THEME, TOASTS & CONFIRMATION DIALOGS
    // =====================================================

    function applyTheme(theme) {
        const next = theme === "dark" ? "dark" : "light";
        document.documentElement.setAttribute("data-theme", next);
        try {
            localStorage.setItem(THEME_KEY, next);
        } catch {
            // Ignore storage restrictions
        }
        const lightBtn = $("selectLightThemeBtn");
        const darkBtn = $("selectDarkThemeBtn");
        if (lightBtn && darkBtn) {
            lightBtn.classList.toggle("btn-primary", next === "light");
            lightBtn.classList.toggle("btn-secondary", next !== "light");
            darkBtn.classList.toggle("btn-primary", next === "dark");
            darkBtn.classList.toggle("btn-secondary", next !== "dark");
        }
    }

    function toggleTheme() {
        const current = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
        applyTheme(current === "dark" ? "light" : "dark");
    }

    applyTheme(document.documentElement.getAttribute("data-theme") || "light");
    $("themeToggleBtn").addEventListener("click", toggleTheme);
    $("authThemeToggleBtn").addEventListener("click", toggleTheme);
    $("selectLightThemeBtn").addEventListener("click", () => applyTheme("light"));
    $("selectDarkThemeBtn").addEventListener("click", () => applyTheme("dark"));

    function showToast(message, type = "info") {
        const container = $("toastContainer");
        if (!container || !message) return;
        const toast = document.createElement("div");
        toast.className = `toast ${type === "success" ? "toast-success" : (type === "error" ? "toast-error" : "")}`;
        toast.textContent = message;
        container.appendChild(toast);
        setTimeout(() => {
            toast.remove();
        }, 3200);
    }

    function confirmAction({ title = "Confirm Action", message = "Are you sure?", confirmLabel = "Delete" }) {
        return new Promise(resolve => {
            const modal = $("confirmModal");
            $("confirmModalTitle").textContent = title;
            $("confirmModalMessage").textContent = message;
            $("confirmAcceptBtn").textContent = confirmLabel;
            modal.hidden = false;

            const cleanup = result => {
                modal.hidden = true;
                $("confirmAcceptBtn").removeEventListener("click", onAccept);
                $("confirmCancelBtn").removeEventListener("click", onCancel);
                $("confirmCloseX").removeEventListener("click", onCancel);
                modal.removeEventListener("click", onBackdrop);
                resolve(result);
            };
            const onAccept = () => cleanup(true);
            const onCancel = () => cleanup(false);
            const onBackdrop = e => { if (e.target === modal) cleanup(false); };

            $("confirmAcceptBtn").addEventListener("click", onAccept);
            $("confirmCancelBtn").addEventListener("click", onCancel);
            $("confirmCloseX").addEventListener("click", onCancel);
            modal.addEventListener("click", onBackdrop);
        });
    }

    // =====================================================
    // SIDEBAR & VIEW NAVIGATION
    // =====================================================

    function closeMobileDrawer() {
        $("appContainer").classList.remove("mobile-nav-open");
        $("sidebarBackdrop").hidden = true;
    }

    function openMobileDrawer() {
        $("appContainer").classList.add("mobile-nav-open");
        $("sidebarBackdrop").hidden = false;
    }

    $("mobileNavBtn").addEventListener("click", openMobileDrawer);
    $("sidebarMobileCloseBtn").addEventListener("click", closeMobileDrawer);
    $("sidebarBackdrop").addEventListener("click", closeMobileDrawer);
    $("sidebarCollapseBtn").addEventListener("click", () => {
        $("appContainer").classList.toggle("sidebar-collapsed");
    });

    function navigateTo(target) {
        activeNav = target || "dashboard";
        const meta = VIEW_META[activeNav] || VIEW_META.dashboard;
        $("topbarTitle").textContent = meta.title;
        $("topbarSubtitle").textContent = meta.subtitle;

        let activeSectionId = "dashboardSection";
        if (activeNav === "projects") activeSectionId = "projectsSection";
        else if (activeNav === "project-details") activeSectionId = "projectDetails";
        else if (activeNav === "tasks" || activeNav === "kanban" || activeNav === "calendar") {
            activeSectionId = "tasksSection";
            if (activeNav === "kanban") taskViewMode = "kanban";
            else if (activeNav === "calendar") taskViewMode = "calendar";
            else taskViewMode = "list";
            $("tasksViewHeading").textContent = meta.title;
        } else if (activeNav === "ai") {
            activeSectionId = "recoverySection";
        } else if (activeNav === "notifications") {
            activeSectionId = "notificationsSection";
        } else if (activeNav === "insights") {
            activeSectionId = "insightsSection";
        } else if (activeNav === "settings") {
            activeSectionId = "settingsSection";
        }

        document.querySelectorAll(".view-section").forEach(sec => {
            sec.hidden = sec.id !== activeSectionId;
        });

        document.querySelectorAll(".nav-item[data-nav]").forEach(btn => {
            btn.classList.toggle("active", btn.dataset.nav === activeNav);
        });

        if (activeSectionId === "tasksSection") {
            renderTasks();
        } else if (activeSectionId === "insightsSection") {
            renderInsights();
        } else if (activeSectionId === "recoverySection") {
            renderAiContextCards();
        } else if (activeSectionId === "settingsSection") {
            renderSettingsSummary();
        }

        closeMobileDrawer();
    }

    document.addEventListener("click", event => {
        const navEl = event.target.closest("[data-nav]");
        if (!navEl) return;
        if (navEl.getAttribute("aria-disabled") === "true" || navEl.disabled) {
            event.preventDefault();
            return;
        }
        event.preventDefault();
        navigateTo(navEl.dataset.nav);
    });

    $("topbarNotifBtn").addEventListener("click", () => navigateTo("notifications"));
    $("topbarQuickTaskBtn").addEventListener("click", () => openTaskModal());
    $("dashboardQuickNewTaskBtn").addEventListener("click", () => openTaskModal());
    $("dashboardQuickNewProjectBtn").addEventListener("click", () => openProjectModal());
    $("openNewProjectModalBtn").addEventListener("click", () => openProjectModal());

    // =====================================================
    // AUTHENTICATION
    // =====================================================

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

    function openProjectModal(project = null) {
        $("projectFormStatus").textContent = "";
        $("projectFormStatus").classList.remove("error");
        if (project) {
            editingProjectId = project.id;
            $("projectModalHeading").textContent = "Edit Project";
            $("projectName").value = project.name;
            $("projectDescription").value = project.description || "";
            $("projectCategory").value = project.category || "Personal";
            $("projectPriority").value = project.priority || "Medium";
            $("projectStatus").value = project.status || "Not Started";
            $("projectStartDate").value = project.startDate || "";
            $("projectDeadline").value = project.deadline || "";
            $("projectNotes").value = project.notes || "";
            $("addProjectBtn").textContent = "Save Changes";
            $("cancelEditProjectBtn").hidden = false;
        } else {
            resetProjectForm();
            $("projectModalHeading").textContent = "New Project";
        }
        $("projectModal").hidden = false;
        $("projectName").focus();
    }

    function closeProjectModal() {
        $("projectModal").hidden = true;
        resetProjectForm();
    }

    $("closeProjectModalX").addEventListener("click", closeProjectModal);
    $("closeProjectModalBtn").addEventListener("click", closeProjectModal);
    $("projectModal").addEventListener("click", event => {
        if (event.target === $("projectModal")) closeProjectModal();
    });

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
        $("projectFormStatus").textContent = "";
    }

    function resetWorkspaceState() {
        projects = [];
        tasks = [];
        notifications = [];
        recoveryHistory = [];
        recoveryStreak = 0;
        currentUser = null;
        selectedProjectId = null;
        projectFilter = "active";
        taskViewMode = "list";
        taskFilters = { search: "", projectId: "", priority: "", category: "", status: "", due: "", sortBy: "order" };
        selectedCalendarDate = getTodayDateKey();
        editingTaskId = null;
        modalSubtasks = [];
        draggedTaskId = null;
        notifiedTaskIds.clear();

        if (reminderIntervalId) {
            clearInterval(reminderIntervalId);
            reminderIntervalId = null;
        }

        resetProjectForm();
        $("projectModal").hidden = true;
        $("projectDetails").hidden = true;
        $("taskModal").hidden = true;
        $("confirmModal").hidden = true;
        $("taskInput").value = "";
        $("taskSearchInput").value = "";
        $("taskFilterProject").value = "";
        $("taskFilterPriority").value = "";
        $("taskFilterCategory").value = "";
        $("taskFilterStatus").value = "";
        $("taskFilterDue").value = "";
        $("taskSortBy").value = "order";
        $("recoveryInput").value = "";
        $("recoveryCharCount").textContent = "0 / 500";
        $("recoveryStatus").textContent = "";
        $("recoveryResults").textContent = "";
        $("recoverySkeleton").hidden = true;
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
        currentUser = user || null;
        $("authSection").hidden = true;
        $("appContainer").hidden = false;
        const displayName = user?.username || user?.email || "Friend";
        $("userGreeting").textContent = displayName;
        $("sidebarUserEmail").textContent = user?.email || "ReStart Workspace";
        $("sidebarUserAvatar").textContent = displayName.slice(0, 1).toUpperCase();
        $("dashboardUserName").textContent = displayName;
        $("dashboardDate").textContent = new Date().toLocaleDateString(undefined, {
            weekday: "long",
            month: "short",
            day: "numeric",
            year: "numeric"
        });
        navigateTo(activeNav === "project-details" && !selectedProjectId ? "dashboard" : activeNav);
    }

    function showAuth(message = "", isSuccess = false) {
        $("appContainer").hidden = true;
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
                `Server returned non-JSON response (HTTP ${response.status}). Make sure "node server.js" is running and open the app at the Express server URL.`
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
        notifications = Array.isArray(data.notifications) ? data.notifications : [];
        recoveryHistory = Array.isArray(data.recoveryHistory) ? data.recoveryHistory : [];
        recoveryStreak = Number(data.summary?.recoveryStreak) || 0;
        if (!selectedCalendarDate) selectedCalendarDate = getTodayDateKey();

        setAuthSession(getToken(), data.user);
        showApp(data.user);
        renderAll();
        startReminderLoop();
    }

    async function refreshNotifications() {
        if (!getToken()) return;
        try {
            const data = await authFetch("/api/notifications");
            if (Array.isArray(data.notifications)) {
                notifications = data.notifications;
                renderTaskReminders();
                updateNavBadges();
            }
        } catch {
            // Ignore background sync failure
        }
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
            activeNav = "dashboard";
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
            activeNav = "dashboard";
            await loadDashboard();
        } catch (error) {
            setAuthStatus(error.message || "Unable to create account. Please try again.");
        } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = "Create Account";
        }
    });

    function performLogout() {
        clearAuthSession();
        resetWorkspaceState();
        switchAuthTab("login");
        showAuth("You have been logged out.", true);
    }

    $("logoutBtn").addEventListener("click", performLogout);
    $("settingsLogoutBtn").addEventListener("click", performLogout);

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

    // =====================================================
    // DATE, PROGRESS & DOMAIN HELPERS
    // =====================================================

    function priorityClass(priority) {
        if (priority === "High") return "priority-high";
        if (priority === "Low") return "priority-low";
        return "priority-medium";
    }

    function taskPriorityClass(priority) {
        if (priority === "Urgent") return "priority-urgent";
        if (priority === "High") return "priority-high";
        if (priority === "Low") return "priority-low";
        return "priority-medium";
    }

    function taskStatusLabel(status) {
        if (status === "in-progress") return "In Progress";
        if (status === "done") return "Completed";
        return "To Do";
    }

    function getTodayDateKey() {
        const now = new Date();
        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, "0");
        const dd = String(now.getDate()).padStart(2, "0");
        return `${yyyy}-${mm}-${dd}`;
    }

    function addDaysToKey(dateKey, days) {
        const [y, m, d] = dateKey.split("-").map(Number);
        const dt = new Date(Date.UTC(y, m - 1, d + days));
        return dt.toISOString().slice(0, 10);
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
        if (diffDays === 0) return { label: "Due today", tone: "timeline-soon" };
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
        const linkedTasks = tasks.filter(t => t.projectId === project.id);
        const doneTasks = linkedTasks.filter(t => t.completed).length;

        if (milestones.length) {
            const done = milestones.filter(m => m.completed).length;
            return {
                done,
                total: milestones.length,
                pct: Math.round((done / milestones.length) * 100),
                label: `${done}/${milestones.length} milestones`,
                tasksLabel: `${doneTasks}/${linkedTasks.length} tasks`
            };
        }

        const pct = linkedTasks.length ? Math.round((doneTasks / linkedTasks.length) * 100) : 0;
        return {
            done: doneTasks,
            total: linkedTasks.length,
            pct,
            label: `${doneTasks}/${linkedTasks.length} tasks`,
            tasksLabel: `${doneTasks}/${linkedTasks.length} tasks`
        };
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

    function replaceProjectInState(updatedProject) {
        const idx = projects.findIndex(p => p.id === updatedProject.id);
        if (idx !== -1) projects[idx] = updatedProject;
        else projects.push(updatedProject);
    }

    // =====================================================
    // GLOBAL RENDER & SIDEBAR COUNTS
    // =====================================================

    function updateNavBadges() {
        const activeProjects = projects.filter(p => !p.archived).length;
        const pendingTasks = tasks.filter(t => !t.completed && t.status !== "done").length;
        const unreadNotifs = notifications.filter(n => !n.read).length;

        $("navProjectCount").textContent = activeProjects;
        $("navTaskCount").textContent = pendingTasks;
        $("navUnreadCount").textContent = unreadNotifs;
        $("navUnreadCount").hidden = unreadNotifs === 0;
        $("topbarNotifDot").hidden = unreadNotifs === 0;
    }

    function renderAll() {
        updateNavBadges();
        renderProjects();
        renderTasks();
        renderDashboard();
        renderAiContextCards();
        if (activeNav === "insights") renderInsights();
        if (activeNav === "settings") renderSettingsSummary();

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

    // =====================================================
    // DASHBOARD
    // =====================================================

    function renderDashboard() {
        const activeProjects = projects.filter(p => !p.archived);
        const completed = tasks.filter(t => t.completed || t.status === "done").length;
        const pending = tasks.length - completed;
        const completionPct = tasks.length ? Math.round((completed / tasks.length) * 100) : 0;

        const todayKey = getTodayDateKey();
        const weekAheadKey = addDaysToKey(todayKey, 7);
        const upcomingTasksCount = tasks.filter(t =>
            !t.completed && t.status !== "done" && t.dueDate && t.dueDate.slice(0, 10) <= weekAheadKey
        ).length;
        const upcomingProjCount = activeProjects.filter(p =>
            p.status !== "Completed" && p.deadline && p.deadline <= weekAheadKey
        ).length;

        $("projectCount").textContent = activeProjects.length;
        $("dashboardCompletedCount").textContent = completed;
        $("pendingCount").textContent = pending;
        $("upcomingDeadlineCount").textContent = upcomingTasksCount + upcomingProjCount;
        $("recoveryStreak").textContent = `${recoveryStreak} ${recoveryStreak === 1 ? "day" : "days"}`;
        $("statProjectsMeta").textContent = `${projects.length - activeProjects.length} archived`;
        $("statCompletedMeta").textContent = `${completionPct}% completion rate`;
        $("dashboardCompletionRate").textContent = `${completionPct}% done`;

        renderWeeklyCompletionChart();
        renderTaskReminders();
        renderDashboardProjects(activeProjects);
        renderDashboardTasks();
        renderDashboardTimelines(activeProjects);
        renderRecentActivity();
        renderRecentRecoveries();
    }

    function renderWeeklyCompletionChart() {
        const chart = $("weeklyCompletionChart");
        if (!chart) return;
        chart.innerHTML = "";

        const days = [];
        for (let offset = -6; offset <= 0; offset++) {
            const dt = new Date();
            dt.setDate(dt.getDate() + offset);
            const key = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`;
            const label = dt.toLocaleDateString(undefined, { weekday: "short" });
            const count = tasks.filter(t => {
                if (!t.completed && t.status !== "done") return false;
                const ts = t.updatedAt || t.createdAt || "";
                return ts.slice(0, 10) === key;
            }).length;
            days.push({ key, label, count });
        }

        const maxCount = Math.max(1, ...days.map(d => d.count));
        days.forEach(day => {
            const col = document.createElement("div");
            col.className = "weekly-bar-col";
            const heightPct = day.count ? Math.max(14, Math.round((day.count / maxCount) * 100)) : 4;
            col.innerHTML = `
                <span class="weekly-bar-count">${day.count}</span>
                <div class="weekly-bar-track">
                    <div class="weekly-bar-fill" style="height: ${heightPct}%" title="${escapeHTML(day.key)}: ${day.count} completed"></div>
                </div>
                <span class="weekly-bar-label">${escapeHTML(day.label)}</span>`;
            chart.appendChild(col);
        });
    }

    function renderRecentActivity() {
        const container = $("dashboardRecentActivity");
        if (!container) return;
        container.innerHTML = "";

        const items = [];
        projects.slice().sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || "")).slice(0, 2).forEach(p => {
            items.push({
                label: p.name,
                meta: `Project · ${p.status}`,
                time: p.updatedAt || p.createdAt,
                projectId: p.id
            });
        });
        tasks.filter(t => t.completed || t.status === "done")
            .sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""))
            .slice(0, 2)
            .forEach(t => {
                items.push({
                    label: t.title || t.text,
                    meta: "Completed task",
                    time: t.updatedAt || t.createdAt,
                    taskId: t.id
                });
            });

        items.sort((a, b) => (b.time || "").localeCompare(a.time || ""));

        if (!items.length) {
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = "Recent project updates and completed tasks will appear here.";
            container.appendChild(empty);
            return;
        }

        items.slice(0, 4).forEach(item => {
            const row = document.createElement("div");
            row.className = "task-item";
            row.innerHTML = `
                <span><strong>${escapeHTML(item.label)}</strong><br><small style="color:var(--text-muted)">${escapeHTML(item.meta)}${item.time ? ` · ${escapeHTML(new Date(item.time).toLocaleDateString())}` : ""}</small></span>
                ${item.projectId ? `<button type="button" class="btn btn-ghost btn-sm" data-dashboard-open="${escapeHTML(item.projectId)}">Open</button>` : ""}`;
            container.appendChild(row);
        });
    }

    // =====================================================
    // NOTIFICATIONS & REMINDERS
    // =====================================================

    function renderTaskReminders() {
        const panel = $("taskRemindersPanel");
        const summaryEl = $("remindersSummaryText");
        const listEl = $("remindersList");
        const unreadBadge = $("unreadNotificationBadge");
        const markAllBtn = $("markAllReadBtn");
        listEl.innerHTML = "";

        const items = Array.isArray(notifications) ? notifications : [];
        const unreadCount = items.filter(n => !n.read).length;
        const overdueCount = items.filter(n => n.severity === "overdue").length;
        const todayCount = items.filter(n => n.severity === "today").length;
        const upcomingCount = items.filter(n => n.severity === "upcoming").length;

        unreadBadge.hidden = unreadCount === 0;
        unreadBadge.textContent = `${unreadCount} unread`;
        markAllBtn.hidden = unreadCount === 0;

        panel.classList.toggle("has-alerts", unreadCount > 0 && (overdueCount > 0 || todayCount > 0));
        updateNotificationButtonLabel();

        if (!items.length) {
            summaryEl.textContent = "All caught up! No overdue or approaching deadlines.";
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = "No active deadline reminders right now.";
            listEl.appendChild(empty);
            return;
        }

        const parts = [];
        if (overdueCount) parts.push(`${overdueCount} overdue`);
        if (todayCount) parts.push(`${todayCount} due today`);
        if (upcomingCount) parts.push(`${upcomingCount} upcoming`);
        summaryEl.textContent = `${parts.join(" · ")} (${unreadCount} unread)`;

        items.forEach(notif => {
            const toneClass = notif.severity === "overdue"
                ? "timeline-overdue"
                : (notif.severity === "today" ? "timeline-soon" : "timeline-ontrack");
            const row = document.createElement("div");
            row.className = `reminder-item ${notif.read ? "notification-read" : "notification-unread"}`;
            const isProject = notif.entityType === "project";
            row.innerHTML = `
                <div class="reminder-item-info">
                    <strong>${escapeHTML(notif.title)}</strong>
                    <span class="pill-badge">${isProject ? "Project" : "Task"}</span>
                    <span class="timeline-status-pill ${toneClass}">${escapeHTML(notif.message)}</span>
                </div>
                <div class="attachment-actions">
                    ${!notif.read ? `<button type="button" class="btn btn-ghost btn-sm" data-notif-read="${escapeHTML(notif.id)}">Mark Read</button>` : `<span class="pill-badge">Read</span>`}
                    ${isProject
                        ? `<button type="button" class="btn btn-secondary btn-sm" data-notif-open-project="${escapeHTML(notif.entityId)}">Open Project</button>`
                        : `<button type="button" class="btn btn-ghost btn-sm" data-reminder-edit="${escapeHTML(notif.entityId)}">Edit</button>
                           <button type="button" class="btn btn-primary btn-sm" data-reminder-done="${escapeHTML(notif.entityId)}">Mark Done</button>`}
                </div>`;
            listEl.appendChild(row);
        });
    }

    function updateNotificationButtonLabel() {
        const btn = $("enableNotificationsBtn");
        if (!("Notification" in window)) {
            btn.textContent = "Browser Alerts Unsupported";
            btn.disabled = true;
            return;
        }

        if (Notification.permission === "granted") {
            btn.textContent = "Browser Reminders On";
        } else if (Notification.permission === "denied") {
            btn.textContent = "Notifications Blocked";
        } else {
            btn.textContent = "Enable Browser Reminders";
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
                new Notification("ReStart AI Task Reminder", {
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

    $("markAllReadBtn").addEventListener("click", async () => {
        const btn = $("markAllReadBtn");
        btn.disabled = true;
        try {
            const data = await authFetch("/api/notifications/read-all", {
                method: "PATCH",
                body: JSON.stringify({})
            });
            notifications = Array.isArray(data.notifications) ? data.notifications : [];
            renderTaskReminders();
            updateNavBadges();
            showToast("All notifications marked as read.", "success");
        } catch (error) {
            if (!error.isAuthError) {
                showToast(error.message || "Could not mark notifications as read.", "error");
            }
        } finally {
            btn.disabled = false;
        }
    });

    $("remindersList").addEventListener("click", async event => {
        const readBtn = event.target.closest("button[data-notif-read]");
        if (readBtn) {
            const id = readBtn.dataset.notifRead;
            readBtn.disabled = true;
            try {
                const data = await authFetch(`/api/notifications/${encodeURIComponent(id)}/read`, {
                    method: "PATCH",
                    body: JSON.stringify({ read: true })
                });
                const idx = notifications.findIndex(n => n.id === id);
                if (idx !== -1 && data.notification) {
                    notifications[idx] = data.notification;
                }
                renderTaskReminders();
                updateNavBadges();
            } catch (error) {
                readBtn.disabled = false;
                if (!error.isAuthError) {
                    showToast(error.message || "Could not mark notification as read.", "error");
                }
            }
            return;
        }

        const openProjBtn = event.target.closest("button[data-notif-open-project]");
        if (openProjBtn) {
            openProject(openProjBtn.dataset.notifOpenProject);
            return;
        }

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
            showToast("Task marked completed.", "success");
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
            empty.textContent = "No active projects yet. Create one to start tracking progress.";
            container.appendChild(empty);
            return;
        }

        activeProjects.slice(0, 4).forEach(project => {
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
                    <button type="button" class="btn btn-ghost btn-sm" data-dashboard-open="${escapeHTML(project.id)}">Open</button>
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
            empty.textContent = "No tasks yet. Add your first task to see priorities here.";
            container.appendChild(empty);
            return;
        }

        const prioRank = { Urgent: 0, High: 1, Medium: 2, Low: 3 };
        const ordered = [...tasks].sort((a, b) => {
            if (Boolean(a.completed) !== Boolean(b.completed)) {
                return Number(a.completed) - Number(b.completed);
            }
            const aDue = a.dueDate || "9999-99-99";
            const bDue = b.dueDate || "9999-99-99";
            if (aDue !== bDue) return aDue.localeCompare(bDue);
            return (prioRank[a.priority] ?? 2) - (prioRank[b.priority] ?? 2);
        });

        ordered.slice(0, 6).forEach(task => {
            const project = projects.find(p => p.id === task.projectId);
            const due = getTaskDueInfo(task);
            const item = document.createElement("div");
            item.className = "task-item";
            item.innerHTML = `
                <input type="checkbox" data-task-check="${escapeHTML(task.id)}" ${task.completed ? "checked" : ""}>
                <span class="${task.completed ? "completed-task" : ""}">
                    <strong>${escapeHTML(task.title || task.text)}</strong>
                    <div class="badge-row" style="margin-top:4px;">
                        <span class="pill-badge ${taskPriorityClass(task.priority)}">${escapeHTML(task.priority || "Medium")}</span>
                        ${project ? `<span class="pill-badge">${escapeHTML(project.name)}</span>` : ""}
                        ${due ? `<span class="timeline-status-pill ${due.tone}">${escapeHTML(due.label)}</span>` : (task.dueDate ? `<span class="pill-badge">${escapeHTML(task.dueDate.slice(0, 10))}</span>` : "")}
                    </div>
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
            empty.textContent = "Add a project with a start date or deadline to track timelines here.";
            container.appendChild(empty);
            return;
        }

        const sorted = [...activeProjects].sort((a, b) => {
            if (!a.deadline && !b.deadline) return 0;
            if (!a.deadline) return 1;
            if (!b.deadline) return -1;
            return a.deadline.localeCompare(b.deadline);
        });

        sorted.slice(0, 4).forEach(project => {
            const timeline = getTimelineInfo(project);
            const progress = getProjectProgress(project);

            const card = document.createElement("div");
            card.className = "timeline-card";
            card.innerHTML = `
                <div class="timeline-card-top">
                    <strong>${escapeHTML(project.name)}</strong>
                    <span class="timeline-status-pill ${timeline.tone}">${escapeHTML(timeline.label)}</span>
                </div>
                <div class="timeline-dates">${escapeHTML(formatDateRange(project))}</div>
                <div class="mini-progress-bar">
                    <div class="mini-progress-fill" style="width: ${progress.pct}%"></div>
                </div>
                <div class="tracker-project-meta">
                    <span>${escapeHTML(progress.label)} · ${progress.pct}%</span>
                    <button type="button" class="btn btn-ghost btn-sm" data-timeline-open="${escapeHTML(project.id)}">Details</button>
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
            empty.textContent = "No AI recovery sessions yet. Open Magic Star AI to create your first plan.";
            container.appendChild(empty);
            return;
        }

        recoveryHistory.slice(0, 3).forEach(entry => {
            const project = projects.find(p => p.id === entry.projectId);
            const formattedDate = entry.createdAt ? new Date(entry.createdAt).toLocaleString() : "";

            const card = document.createElement("div");
            card.className = "recovery-session-card";
            card.innerHTML = `
                <div class="recovery-session-header">
                    <div>
                        <div class="recovery-session-prompt">“${escapeHTML(entry.prompt)}”</div>
                        <div class="recovery-session-meta">
                            ${escapeHTML(formattedDate)}${project ? ` · ${escapeHTML(project.name)}` : ""}
                        </div>
                    </div>
                    <div class="recovery-session-actions">
                        <button type="button" class="btn btn-ghost btn-sm" data-recovery-toggle="${escapeHTML(entry.id)}">Expand</button>
                        <button type="button" class="btn btn-ghost btn-sm" data-recovery-delete="${escapeHTML(entry.id)}">Delete</button>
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
    $("dashboardRecentActivity").addEventListener("click", event => {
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
            showToast("Recovery session deleted.", "success");
        } catch (error) {
            if (!error.isAuthError) {
                showToast(error.message || "Could not delete recovery session.", "error");
            }
        } finally {
            deleteBtn.disabled = false;
        }
    });

    // =====================================================
    // PROJECTS & DETAILS
    // =====================================================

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
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = isActiveTab
                ? "No active projects yet. Click + New Project to get started."
                : "No archived projects.";
            list.appendChild(empty);
        }

        filtered.forEach(project => {
            const timeline = getTimelineInfo(project);
            const progress = getProjectProgress(project);

            const card = document.createElement("article");
            card.className = "project-item";
            card.innerHTML = `
                <div class="tracker-project-top">
                    <h3>${escapeHTML(project.name)}</h3>
                    <span class="timeline-status-pill ${timeline.tone}">${escapeHTML(timeline.label)}</span>
                </div>
                <div class="badge-row">
                    <span class="pill-badge category-badge">${escapeHTML(project.category || "Personal")}</span>
                    <span class="pill-badge ${priorityClass(project.priority)}">${escapeHTML(project.priority || "Medium")}</span>
                    <span class="pill-badge">${escapeHTML(project.status)}</span>
                </div>
                <p>${escapeHTML(project.description || "No description added yet.")}</p>
                <div class="project-meta-line">
                    <span>${escapeHTML(formatDateRange(project))}</span>
                    <span>${escapeHTML(progress.tasksLabel)}</span>
                </div>
                <div class="mini-progress-bar">
                    <div class="mini-progress-fill" style="width: ${progress.pct}%"></div>
                </div>
                <div class="project-meta-line">
                    <span>${escapeHTML(progress.label)}</span>
                    <strong>${progress.pct}%</strong>
                </div>
                <div class="project-actions-row">
                    <button type="button" class="btn btn-primary btn-sm" data-action="open" data-id="${escapeHTML(project.id)}">Open</button>
                    <button type="button" class="btn btn-secondary btn-sm" data-action="edit" data-id="${escapeHTML(project.id)}">Edit</button>
                    <button type="button" class="btn btn-ghost btn-sm" data-action="archive" data-id="${escapeHTML(project.id)}">${project.archived ? "Restore" : "Archive"}</button>
                    <button type="button" class="btn btn-danger btn-sm" data-action="delete" data-id="${escapeHTML(project.id)}">Delete</button>
                </div>`;
            list.appendChild(card);
        });

        renderProjectDropdown();
    }

    function renderProjectDropdown(forcedModalProjectId = null) {
        const selects = [
            { el: $("taskProjectSelect"), defaultLabel: "General task (no project)", includeGeneral: false },
            { el: $("taskModalProjectSelect"), defaultLabel: "General task (no project)", includeGeneral: false, forcedId: forcedModalProjectId },
            { el: $("taskFilterProject"), defaultLabel: "All Projects", includeGeneral: true }
        ];
        selects.forEach(cfg => {
            const select = cfg.el;
            if (!select) return;
            const previous = cfg.forcedId !== undefined && cfg.forcedId !== null
                ? cfg.forcedId
                : select.value;

            select.innerHTML = `<option value="">${escapeHTML(cfg.defaultLabel)}</option>`;
            if (cfg.includeGeneral) {
                const generalOpt = document.createElement("option");
                generalOpt.value = "__general__";
                generalOpt.textContent = "General Tasks";
                select.appendChild(generalOpt);
            }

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

            if (previous === "__general__" && cfg.includeGeneral) {
                select.value = "__general__";
            } else if (projects.some(p => p.id === previous)) {
                select.value = previous;
            }
        });
    }

    function renderProjectDetails(project) {
        const timeline = getTimelineInfo(project);
        $("detailProjectName").textContent = project.name;
        $("detailProjectDescription").textContent = project.description || "No description added yet.";
        $("detailProjectTimeline").textContent = `Timeline: ${formatDateRange(project)}`;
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
        navigateTo("project-details");
    }

    function renderProjectMilestones(project) {
        const milestones = Array.isArray(project.milestones) ? project.milestones : [];
        const done = milestones.filter(m => m.completed).length;
        const pct = milestones.length ? Math.round((done / milestones.length) * 100) : 0;

        $("projectMilestoneProgressFill").style.width = `${pct}%`;
        $("projectMilestoneProgressText").textContent = `${done}/${milestones.length} milestones (${pct}%)`;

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
                <button type="button" class="btn btn-danger btn-sm" data-milestone-delete="${escapeHTML(milestone.id)}">Delete</button>`;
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
            const uploadedText = attachment.uploadedAt ? new Date(attachment.uploadedAt).toLocaleString() : "";
            const row = document.createElement("div");
            row.className = "attachment-item";
            row.innerHTML = `
                <div class="attachment-info">
                    <strong>${escapeHTML(attachment.name)}</strong>
                    <small>Uploaded ${escapeHTML(uploadedText)}</small>
                </div>
                <div class="attachment-actions">
                    <button type="button" class="btn btn-secondary btn-sm" data-attachment-download="${escapeHTML(attachment.id)}">Download</button>
                    <button type="button" class="btn btn-danger btn-sm" data-attachment-delete="${escapeHTML(attachment.id)}">Remove</button>
                </div>`;
            container.appendChild(row);
        });
    }

    function renderProjectTasks() {
        const container = $("projectTaskList");
        container.innerHTML = "";

        const related = tasks.filter(t => t.projectId === selectedProjectId);
        if (!related.length) {
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = "No tasks linked to this project yet.";
            container.appendChild(empty);
            return;
        }

        related.forEach(task => {
            const item = document.createElement("div");
            item.className = "task-item";
            item.innerHTML = `
                <input type="checkbox" data-task-check="${escapeHTML(task.id)}" ${task.completed ? "checked" : ""}>
                <span class="${task.completed ? "completed-task" : ""}">${escapeHTML(task.title || task.text)}</span>
                <button type="button" class="btn btn-ghost btn-sm" data-task-edit="${escapeHTML(task.id)}">Edit</button>
                <button type="button" class="btn btn-danger btn-sm" data-task-delete="${escapeHTML(task.id)}">Delete</button>`;
            container.appendChild(item);
        });
    }

    function startEditing(project) {
        openProjectModal(project);
    }

    $("cancelEditProjectBtn").addEventListener("click", closeProjectModal);

    $("addProjectBtn").addEventListener("click", async () => {
        const name = $("projectName").value.trim();
        const statusEl = $("projectFormStatus");
        const startDate = $("projectStartDate").value;
        const deadline = $("projectDeadline").value;

        statusEl.classList.remove("error");

        if (!name) {
            statusEl.classList.add("error");
            statusEl.textContent = "Please enter a project name.";
            return;
        }

        if (startDate && deadline && deadline < startDate) {
            statusEl.classList.add("error");
            statusEl.textContent = "Deadline cannot be earlier than start date.";
            return;
        }

        const payload = {
            name,
            description: $("projectDescription").value.trim(),
            category: $("projectCategory").value,
            priority: $("projectPriority").value,
            status: $("projectStatus").value,
            startDate,
            deadline,
            notes: $("projectNotes").value
        };

        const button = $("addProjectBtn");
        const wasEditing = Boolean(editingProjectId);
        button.disabled = true;
        statusEl.textContent = "Saving project...";

        try {
            if (editingProjectId) {
                const data = await authFetch(`/api/projects/${encodeURIComponent(editingProjectId)}`, {
                    method: "PUT",
                    body: JSON.stringify(payload)
                });
                replaceProjectInState(data.project);
            } else {
                const data = await authFetch("/api/projects", {
                    method: "POST",
                    body: JSON.stringify(payload)
                });
                projects.push(data.project);
            }

            closeProjectModal();
            renderAll();
            await refreshNotifications();
            showToast(wasEditing ? "Project updated." : "Project created.", "success");
        } catch (error) {
            if (!error.isAuthError) {
                statusEl.classList.add("error");
                statusEl.textContent = error.message || "Could not save project.";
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
            await refreshNotifications();
            showToast(data.project.archived ? "Project archived." : "Project restored.", "success");
        } catch (error) {
            if (!error.isAuthError) {
                showToast(error.message || "Could not update archive status.", "error");
            }
        }
    }

    $("projectList").addEventListener("click", async event => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;

        const project = projects.find(p => p.id === button.dataset.id);
        if (!project) return;

        if (button.dataset.action === "open") openProject(project.id);
        if (button.dataset.action === "edit") startEditing(project);
        if (button.dataset.action === "archive") toggleProjectArchive(project.id);

        if (button.dataset.action === "delete") {
            const ok = await confirmAction({
                title: "Delete Project",
                message: `Delete "${project.name}" and its attachments? Linked tasks will become general tasks.`,
                confirmLabel: "Delete Project"
            });
            if (ok) deleteProject(project.id);
        }
    });

    async function deleteProject(id) {
        try {
            await authFetch(`/api/projects/${encodeURIComponent(id)}`, { method: "DELETE" });

            projects = projects.filter(p => p.id !== id);
            tasks.forEach(t => { if (t.projectId === id) t.projectId = null; });

            if (selectedProjectId === id) {
                selectedProjectId = null;
                navigateTo("projects");
            }

            if (editingProjectId === id) closeProjectModal();

            renderAll();
            await refreshNotifications();
            showToast("Project deleted.", "success");
        } catch (error) {
            if (!error.isAuthError) {
                showToast(error.message || "Could not delete project.", "error");
            }
        }
    }

    $("closeProjectBtn").addEventListener("click", () => {
        selectedProjectId = null;
        navigateTo("projects");
    });

    $("editProjectBtn").addEventListener("click", () => {
        const project = projects.find(p => p.id === selectedProjectId);
        if (project) startEditing(project);
    });

    $("archiveCurrentProjectBtn").addEventListener("click", () => {
        if (selectedProjectId) toggleProjectArchive(selectedProjectId);
    });

    $("deleteCurrentProjectBtn").addEventListener("click", async () => {
        const project = projects.find(p => p.id === selectedProjectId);
        if (!project) return;
        const ok = await confirmAction({
            title: "Delete Project",
            message: `Delete "${project.name}" permanently?`,
            confirmLabel: "Delete Project"
        });
        if (ok) deleteProject(project.id);
    });

    async function handleAddMilestone() {
        if (!selectedProjectId) return;
        const input = $("newMilestoneInput");
        const title = input.value.trim();
        if (!title) return;

        const btn = $("addMilestoneBtn");
        btn.disabled = true;

        try {
            const data = await authFetch(`/api/projects/${encodeURIComponent(selectedProjectId)}/milestones`, {
                method: "POST",
                body: JSON.stringify({ title })
            });
            replaceProjectInState(data.project);
            input.value = "";
            renderAll();
            showToast("Milestone added.", "success");
        } catch (error) {
            if (!error.isAuthError) {
                showToast(error.message || "Could not add milestone.", "error");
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
                { method: "PUT", body: JSON.stringify({ completed }) }
            );
            replaceProjectInState(data.project);
            renderAll();
        } catch (error) {
            checkbox.checked = !completed;
            if (!error.isAuthError) {
                showToast(error.message || "Could not update milestone.", "error");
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
            showToast("Milestone removed.", "success");
        } catch (error) {
            if (!error.isAuthError) {
                showToast(error.message || "Could not delete milestone.", "error");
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
            const data = await authFetch(`/api/projects/${encodeURIComponent(selectedProjectId)}`, {
                method: "PUT",
                body: JSON.stringify({ notes })
            });
            replaceProjectInState(data.project);
            statusEl.textContent = "Notes saved ✓";
            showToast("Project notes saved.", "success");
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

            const data = await authFetch(`/api/projects/${encodeURIComponent(selectedProjectId)}/attachments`, {
                method: "POST",
                body: formData
            });
            replaceProjectInState(data.project);
            input.value = "";
            statusEl.textContent = "File uploaded ✓";
            renderAll();
            showToast("Attachment uploaded.", "success");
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
                const res = await fetch(att.url, { headers: { Authorization: `Bearer ${token}` } });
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
                showToast(error.message || "Download failed.", "error");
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
            showToast("Attachment removed.", "success");
        } catch (error) {
            if (!error.isAuthError) {
                showToast(error.message || "Could not remove attachment.", "error");
            }
        } finally {
            deleteBtn.disabled = false;
        }
    });

    // =====================================================
    // TASKS: LIST, KANBAN & CALENDAR
    // =====================================================

    function getFilteredTasks() {
        const query = taskFilters.search.trim().toLowerCase();
        const todayKey = getTodayDateKey();
        const soonDate = new Date();
        soonDate.setDate(soonDate.getDate() + 7);
        const soonKey = `${soonDate.getFullYear()}-${String(soonDate.getMonth() + 1).padStart(2, "0")}-${String(soonDate.getDate()).padStart(2, "0")}`;

        const filtered = tasks.filter(task => {
            if (query) {
                const hay = `${task.title || task.text} ${task.description || ""}`.toLowerCase();
                if (!hay.includes(query)) return false;
            }
            if (taskFilters.projectId === "__general__") {
                if (task.projectId) return false;
            } else if (taskFilters.projectId && task.projectId !== taskFilters.projectId) {
                return false;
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
            if (taskFilters.due) {
                const dueKey = task.dueDate ? task.dueDate.slice(0, 10) : "";
                if (taskFilters.due === "overdue") {
                    if (!dueKey || dueKey >= todayKey || task.completed || task.status === "done") return false;
                } else if (taskFilters.due === "today") {
                    if (dueKey !== todayKey) return false;
                } else if (taskFilters.due === "upcoming") {
                    if (!dueKey || dueKey < todayKey || dueKey > soonKey) return false;
                } else if (taskFilters.due === "none") {
                    if (dueKey) return false;
                }
            }
            return true;
        });

        const priorityRank = { Urgent: 0, High: 1, Medium: 2, Low: 3 };
        return [...filtered].sort((a, b) => {
            if (taskFilters.sortBy === "deadline-asc" || taskFilters.sortBy === "deadline-desc") {
                if (!a.dueDate && !b.dueDate) return (a.order ?? 0) - (b.order ?? 0);
                if (!a.dueDate) return 1;
                if (!b.dueDate) return -1;
                const cmp = a.dueDate.localeCompare(b.dueDate);
                return taskFilters.sortBy === "deadline-asc" ? cmp : -cmp;
            }
            if (taskFilters.sortBy === "priority") {
                const diff = (priorityRank[a.priority] ?? 2) - (priorityRank[b.priority] ?? 2);
                return diff !== 0 ? diff : (a.order ?? 0) - (b.order ?? 0);
            }
            if (taskFilters.sortBy === "created-desc") {
                return (b.createdAt || "").localeCompare(a.createdAt || "");
            }
            if (taskFilters.sortBy === "created-asc") {
                return (a.createdAt || "").localeCompare(b.createdAt || "");
            }
            return (a.order ?? 0) - (b.order ?? 0);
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
        const percentage = tasks.length ? Math.round((completed / tasks.length) * 100) : 0;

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
                ${project ? `<span class="pill-badge">${escapeHTML(project.name)}</span>` : ""}
                ${due ? `<span class="timeline-status-pill ${due.tone}">${escapeHTML(due.label)}</span>` : (task.dueDate ? `<span class="pill-badge">${escapeHTML(task.dueDate.slice(0, 10))}</span>` : "")}
                ${task.recurring && task.recurring !== "none" ? `<span class="pill-badge recurring-badge">${escapeHTML(task.recurring)}</span>` : ""}
                ${task.reminder ? `<span class="pill-badge">Reminder${task.reminderTime ? ` ${escapeHTML(task.reminderTime)}` : ""}</span>` : ""}
                ${subtasks.length ? `<span class="pill-badge">${subDone}/${subtasks.length} subtasks</span>` : ""}
            </div>`;
    }

    function renderTaskListView(filtered) {
        const list = $("taskList");
        list.innerHTML = "";

        if (!filtered.length) {
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = tasks.length
                ? "No tasks match your current search or filters."
                : "No tasks yet. Add your first task above.";
            list.appendChild(empty);
            return;
        }

        const allowDrag = taskFilters.sortBy === "order";
        filtered.forEach(task => {
            const subtasks = Array.isArray(task.subtasks) ? task.subtasks : [];
            const inlineSubtasksHtml = subtasks.length
                ? `<div class="inline-subtasks">
                    ${subtasks.map(sub => `
                        <label class="inline-subtask-item">
                            <input type="checkbox" data-inline-sub-task="${escapeHTML(task.id)}" data-inline-sub-id="${escapeHTML(sub.id)}" ${sub.completed ? "checked" : ""}>
                            <span class="${sub.completed ? "completed-task" : ""}">${escapeHTML(sub.title)}</span>
                        </label>
                    `).join("")}
                   </div>`
                : "";

            const item = document.createElement("div");
            item.className = "task-card";
            item.draggable = allowDrag;
            item.dataset.taskId = task.id;
            item.innerHTML = `
                ${allowDrag ? '<span class="drag-handle" title="Drag to reorder">⋮⋮</span>' : ""}
                <input type="checkbox" data-task-check="${escapeHTML(task.id)}" ${task.completed || task.status === "done" ? "checked" : ""}>
                <div class="task-card-body">
                    <div class="task-card-title ${task.completed || task.status === "done" ? "completed-task" : ""}">
                        ${escapeHTML(task.title || task.text)}
                    </div>
                    ${task.description ? `<div class="task-card-desc">${escapeHTML(task.description)}</div>` : ""}
                    ${renderTaskMetaBadges(task)}
                    ${inlineSubtasksHtml}
                </div>
                <div class="task-card-actions">
                    <button type="button" class="btn btn-ghost btn-sm" data-task-edit="${escapeHTML(task.id)}">Edit</button>
                    <button type="button" class="btn btn-danger btn-sm" data-task-delete="${escapeHTML(task.id)}">Delete</button>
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
                <select class="kanban-status-select" data-kanban-status-select="${escapeHTML(task.id)}" aria-label="Change task status">
                    <option value="todo" ${colKey === "todo" ? "selected" : ""}>To Do</option>
                    <option value="in-progress" ${colKey === "in-progress" ? "selected" : ""}>In Progress</option>
                    <option value="done" ${colKey === "done" ? "selected" : ""}>Completed</option>
                </select>
                <div class="kanban-card-actions">
                    <button type="button" class="btn btn-ghost btn-sm" data-task-edit="${escapeHTML(task.id)}">Edit</button>
                    <button type="button" class="btn btn-danger btn-sm" data-task-delete="${escapeHTML(task.id)}">Delete</button>
                </div>`;
            columns[colKey].appendChild(card);
        });

        Object.entries(columns).forEach(([key, col]) => {
            if (!counts[key]) {
                const empty = document.createElement("p");
                empty.className = "tracker-empty";
                empty.textContent = "No tasks in this column.";
                col.appendChild(empty);
            }
        });

        $("kanbanTodoCount").textContent = counts.todo;
        $("kanbanInProgressCount").textContent = counts["in-progress"];
        $("kanbanDoneCount").textContent = counts.done;
    }

    function renderCalendarSelectedDay(filtered, dateKey) {
        const labelEl = $("calendarSelectedDateLabel");
        const listEl = $("calendarSelectedDayList");
        if (!labelEl || !listEl) return;

        const targetKey = dateKey || getTodayDateKey();
        labelEl.textContent = `Scheduled for ${targetKey}`;
        listEl.innerHTML = "";

        const dayProjects = projects.filter(p => !p.archived && p.deadline === targetKey);
        const dayTasks = filtered.filter(t => t.dueDate && t.dueDate.slice(0, 10) === targetKey);

        if (!dayProjects.length && !dayTasks.length) {
            const empty = document.createElement("p");
            empty.className = "tracker-empty";
            empty.textContent = `No tasks or project deadlines scheduled for ${targetKey}.`;
            listEl.appendChild(empty);
            return;
        }

        dayProjects.forEach(project => {
            const row = document.createElement("div");
            row.className = "task-item";
            row.innerHTML = `
                <span><strong>${escapeHTML(project.name)}</strong> <small style="color:var(--text-muted)">· Project Deadline (${escapeHTML(project.priority || "Medium")})</small></span>
                <button type="button" class="btn btn-secondary btn-sm" data-calendar-project="${escapeHTML(project.id)}">Open Project</button>`;
            listEl.appendChild(row);
        });

        dayTasks.forEach(task => {
            const row = document.createElement("div");
            row.className = "task-item";
            row.innerHTML = `
                <input type="checkbox" data-task-check="${escapeHTML(task.id)}" ${task.completed || task.status === "done" ? "checked" : ""}>
                <span class="${task.completed || task.status === "done" ? "completed-task" : ""}">
                    ${escapeHTML(task.title || task.text)}
                </span>
                <span class="pill-badge ${taskPriorityClass(task.priority)}">${escapeHTML(task.priority || "Medium")}</span>
                <button type="button" class="btn btn-ghost btn-sm" data-calendar-task="${escapeHTML(task.id)}">Edit</button>`;
            listEl.appendChild(row);
        });
    }

    function renderTaskCalendarView(filtered) {
        const year = calendarCursor.getFullYear();
        const month = calendarCursor.getMonth();
        const monthPrefix = `${year}-${String(month + 1).padStart(2, "0")}`;
        const firstDay = new Date(year, month, 1);
        const startWeekday = firstDay.getDay();
        const gridStart = new Date(year, month, 1 - startWeekday);
        const todayKey = getTodayDateKey();
        if (!selectedCalendarDate) selectedCalendarDate = todayKey;

        $("calendarMonthLabel").textContent = firstDay.toLocaleDateString(undefined, {
            month: "long",
            year: "numeric"
        });

        const monthTasks = filtered.filter(t => t.dueDate && t.dueDate.startsWith(monthPrefix));
        const monthProjects = projects.filter(p => !p.archived && p.deadline && p.deadline.startsWith(monthPrefix));
        $("calendarMonthEmpty").hidden = monthTasks.length > 0 || monthProjects.length > 0;

        const grid = $("calendarGrid");
        grid.innerHTML = "";

        for (let i = 0; i < 42; i++) {
            const cellDate = new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i);
            const cellKey = `${cellDate.getFullYear()}-${String(cellDate.getMonth() + 1).padStart(2, "0")}-${String(cellDate.getDate()).padStart(2, "0")}`;
            const isOtherMonth = cellDate.getMonth() !== month;

            const cell = document.createElement("div");
            cell.className = `calendar-cell${isOtherMonth ? " other-month" : ""}${cellKey === todayKey ? " today" : ""}${cellKey === selectedCalendarDate ? " selected" : ""}`;
            cell.dataset.calendarSelectDay = cellKey;

            const top = document.createElement("div");
            top.className = "calendar-cell-top";
            top.innerHTML = `
                <span>${cellDate.getDate()}</span>
                <button type="button" class="calendar-add-day" data-calendar-add="${cellKey}" title="Add task on ${cellKey}">+</button>`;
            cell.appendChild(top);

            const dayProjects = projects.filter(p => !p.archived && p.deadline === cellKey);
            dayProjects.forEach(project => {
                const projPill = document.createElement("div");
                projPill.className = "calendar-project-pill";
                projPill.dataset.calendarProject = project.id;
                projPill.textContent = project.name;
                projPill.title = `Project deadline: ${project.name}`;
                cell.appendChild(projPill);
            });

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

        renderCalendarSelectedDay(filtered, selectedCalendarDate);
    }

    function replaceTaskInState(updatedTask) {
        const index = tasks.findIndex(t => t.id === updatedTask.id);
        if (index !== -1) tasks[index] = updatedTask;
        else tasks.push(updatedTask);
        tasks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }

    async function updateTaskOnServer(id, payload) {
        const data = await authFetch(`/api/tasks/${encodeURIComponent(id)}`, {
            method: "PUT",
            body: JSON.stringify(payload)
        });
        replaceTaskInState(data.task);
        if (data.nextTask) tasks.push(data.nextTask);
        tasks.sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
        renderAll();
        checkBrowserReminders();
        await refreshNotifications();
        return data;
    }

    async function persistTaskOrder(orderedIds, extraUpdates = null) {
        try {
            const body = extraUpdates ? { updates: extraUpdates } : { orderedIds };
            const data = await authFetch("/api/tasks/reorder", {
                method: "PUT",
                body: JSON.stringify(body)
            });
            if (Array.isArray(data.tasks)) tasks = data.tasks;
            renderAll();
        } catch (error) {
            if (!error.isAuthError) {
                showToast(error.message || "Could not reorder tasks.", "error");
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
            showToast("This task is already in your active task list.", "error");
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
            await refreshNotifications();
            showToast("Task added.", "success");
            return true;
        } catch (error) {
            if (!error.isAuthError) {
                showToast(error.message || "Could not save task.", "error");
            }
            return false;
        }
    }

    async function handleQuickAddTask() {
        const text = $("taskInput").value.trim();
        if (!text) {
            showToast("Please enter a task title first.", "error");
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
    }

    $("addTaskBtn").addEventListener("click", handleQuickAddTask);
    $("taskInput").addEventListener("keydown", event => {
        if (event.key === "Enter") {
            event.preventDefault();
            handleQuickAddTask();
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
                <button type="button" class="btn btn-danger btn-sm" data-modal-sub-delete="${idx}">Delete</button>`;
            list.appendChild(row);
        });
    }

    function openTaskModal(taskId = null, prefill = {}) {
        const task = taskId ? tasks.find(t => t.id === taskId) : null;
        if (taskId && !task) return;

        renderProjectDropdown(task ? (task.projectId || "") : (prefill.projectId || $("taskProjectSelect").value || ""));
        editingTaskId = taskId;

        if (task) {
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
            showToast("Please enter a task title.", "error");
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
                showToast("Task updated.", "success");
            } else {
                const data = await authFetch("/api/tasks", {
                    method: "POST",
                    body: JSON.stringify(payload)
                });
                tasks.push(data.task);
                renderAll();
                checkBrowserReminders();
                await refreshNotifications();
                showToast("Task created.", "success");
            }
            closeTaskModal();
        } catch (error) {
            if (!error.isAuthError) {
                showToast(error.message || "Could not save task.", "error");
            }
        } finally {
            saveBtn.disabled = false;
        }
    });

    $("taskSearchInput").addEventListener("input", event => {
        taskFilters.search = event.target.value;
        renderTasks();
    });
    $("taskFilterProject").addEventListener("change", event => {
        taskFilters.projectId = event.target.value;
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
    $("taskFilterDue").addEventListener("change", event => {
        taskFilters.due = event.target.value;
        renderTasks();
    });
    $("taskSortBy").addEventListener("change", event => {
        taskFilters.sortBy = event.target.value;
        renderTasks();
    });
    $("clearTaskFiltersBtn").addEventListener("click", () => {
        taskFilters = { search: "", projectId: "", priority: "", category: "", status: "", due: "", sortBy: "order" };
        $("taskSearchInput").value = "";
        $("taskFilterProject").value = "";
        $("taskFilterPriority").value = "";
        $("taskFilterCategory").value = "";
        $("taskFilterStatus").value = "";
        $("taskFilterDue").value = "";
        $("taskSortBy").value = "order";
        renderTasks();
    });

    $("taskViewListBtn").addEventListener("click", () => navigateTo("tasks"));
    $("taskViewKanbanBtn").addEventListener("click", () => navigateTo("kanban"));
    $("taskViewCalendarBtn").addEventListener("click", () => navigateTo("calendar"));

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
        selectedCalendarDate = getTodayDateKey();
        renderTasks();
    });
    $("calendarAddSelectedBtn").addEventListener("click", () => {
        openTaskModal(null, { dueDate: selectedCalendarDate || getTodayDateKey() });
    });
    $("calendarGrid").addEventListener("click", event => {
        const addBtn = event.target.closest("button[data-calendar-add]");
        if (addBtn) {
            selectedCalendarDate = addBtn.dataset.calendarAdd;
            openTaskModal(null, { dueDate: addBtn.dataset.calendarAdd });
            return;
        }
        const projPill = event.target.closest("[data-calendar-project]");
        if (projPill) {
            openProject(projPill.dataset.calendarProject);
            return;
        }
        const pill = event.target.closest("[data-calendar-task]");
        if (pill) {
            openTaskModal(pill.dataset.calendarTask);
            return;
        }
        const cell = event.target.closest(".calendar-cell[data-calendar-select-day]");
        if (cell) {
            selectedCalendarDate = cell.dataset.calendarSelectDay;
            renderTasks();
        }
    });
    $("calendarSelectedDayList").addEventListener("click", event => {
        const projBtn = event.target.closest("button[data-calendar-project]");
        if (projBtn) {
            openProject(projBtn.dataset.calendarProject);
            return;
        }
        const taskBtn = event.target.closest("button[data-calendar-task]");
        if (taskBtn) {
            openTaskModal(taskBtn.dataset.calendarTask);
        }
    });
    $("calendarSelectedDayList").addEventListener("change", handleTaskAction);

    async function handleTaskAction(event) {
        const inlineSubCheckbox = event.target.closest("input[data-inline-sub-task]");
        if (event.type === "change" && inlineSubCheckbox) {
            const taskId = inlineSubCheckbox.dataset.inlineSubTask;
            const subtaskId = inlineSubCheckbox.dataset.inlineSubId;
            const completed = inlineSubCheckbox.checked;
            inlineSubCheckbox.disabled = true;

            try {
                const data = await authFetch(
                    `/api/tasks/${encodeURIComponent(taskId)}/subtasks/${encodeURIComponent(subtaskId)}`,
                    { method: "PUT", body: JSON.stringify({ completed }) }
                );
                if (data.task) {
                    replaceTaskInState(data.task);
                    renderAll();
                }
            } catch (error) {
                inlineSubCheckbox.checked = !completed;
                if (!error.isAuthError) {
                    showToast(error.message || "Could not update subtask.", "error");
                }
            } finally {
                inlineSubCheckbox.disabled = false;
            }
            return;
        }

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
                    showToast(error.message || "Could not update task.", "error");
                }
            } finally {
                checkbox.disabled = false;
            }
        } else if (event.type === "click" && editButton) {
            openTaskModal(editButton.dataset.taskEdit);
        } else if (event.type === "click" && deleteButton) {
            const id = deleteButton.dataset.taskDelete;
            const taskObj = tasks.find(t => t.id === id);
            const ok = await confirmAction({
                title: "Delete Task",
                message: `Delete "${taskObj ? (taskObj.title || taskObj.text) : "this task"}"?`,
                confirmLabel: "Delete Task"
            });
            if (!ok) return;

            deleteButton.disabled = true;
            try {
                await authFetch(`/api/tasks/${encodeURIComponent(id)}`, { method: "DELETE" });
                tasks = tasks.filter(t => t.id !== id);
                renderAll();
                await refreshNotifications();
                showToast("Task deleted.", "success");
            } catch (error) {
                if (!error.isAuthError) {
                    showToast(error.message || "Could not delete task.", "error");
                }
            } finally {
                deleteButton.disabled = false;
            }
        }
    }

    $("taskList").addEventListener("change", handleTaskAction);
    $("taskList").addEventListener("click", handleTaskAction);
    $("taskKanbanView").addEventListener("click", handleTaskAction);
    $("taskKanbanView").addEventListener("change", async event => {
        const statusSelect = event.target.closest("select[data-kanban-status-select]");
        if (!statusSelect) return;

        const id = statusSelect.dataset.kanbanStatusSelect;
        const newStatus = statusSelect.value;
        statusSelect.disabled = true;
        try {
            await updateTaskOnServer(id, {
                status: newStatus,
                completed: newStatus === "done"
            });
            showToast(`Moved to ${taskStatusLabel(newStatus)}.`, "success");
        } catch (error) {
            renderTasks();
            if (!error.isAuthError) {
                showToast(error.message || "Could not update task status.", "error");
            }
        } finally {
            statusSelect.disabled = false;
        }
    });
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
                    showToast(error.message || "Could not move task.", "error");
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

    // =====================================================
    // MAGIC STAR AI WORKSPACE, INSIGHTS & SETTINGS
    // =====================================================

    function renderAiContextCards() {
        const container = $("aiContextCards");
        if (!container) return;
        container.innerHTML = "";

        const activeProjects = projects.filter(p => !p.archived);
        const pendingTasks = tasks.filter(t => !t.completed && t.status !== "done");

        const summaryRow = document.createElement("div");
        summaryRow.className = "tracker-project-item";
        summaryRow.innerHTML = `
            <div class="tracker-project-top">
                <strong>Saved Workspace Summary</strong>
                <span class="pill-badge badge-purple">Live Context</span>
            </div>
            <div class="tracker-project-meta">
                <span>${activeProjects.length} active projects · ${pendingTasks.length} pending tasks</span>
            </div>`;
        container.appendChild(summaryRow);

        activeProjects.slice(0, 3).forEach(project => {
            const progress = getProjectProgress(project);
            const card = document.createElement("div");
            card.className = "tracker-project-item";
            card.innerHTML = `
                <div class="tracker-project-top">
                    <strong>${escapeHTML(project.name)}</strong>
                    <span class="pill-badge ${priorityClass(project.priority)}">${escapeHTML(project.priority || "Medium")}</span>
                </div>
                <div class="tracker-project-meta">
                    <span>${escapeHTML(project.status)} · ${escapeHTML(progress.tasksLabel)}</span>
                    <span>${project.deadline ? `Due ${escapeHTML(project.deadline)}` : "No deadline"}</span>
                </div>`;
            container.appendChild(card);
        });
    }

    function renderInsights() {
        const container = $("insightsContent");
        if (!container) return;
        container.innerHTML = "";

        const activeProjects = projects.filter(p => !p.archived);
        const completedTasks = tasks.filter(t => t.completed || t.status === "done").length;
        const pct = tasks.length ? Math.round((completedTasks / tasks.length) * 100) : 0;

        const categories = ["Work", "Study", "Personal", "Coding", "Other"];
        const categoryRows = categories.map(cat => {
            const catTasks = tasks.filter(t => (t.category || "Personal") === cat);
            const catDone = catTasks.filter(t => t.completed || t.status === "done").length;
            const catPct = catTasks.length ? Math.round((catDone / catTasks.length) * 100) : 0;
            return `
                <div style="display:flex;flex-direction:column;gap:5px;">
                    <div class="tracker-project-meta"><strong>${escapeHTML(cat)}</strong><span>${catDone}/${catTasks.length} (${catPct}%)</span></div>
                    <div class="mini-progress-bar"><div class="mini-progress-fill" style="width:${catPct}%"></div></div>
                </div>`;
        }).join("");

        const leftCard = document.createElement("div");
        leftCard.className = "card panel-card";
        leftCard.innerHTML = `
            <h3>Completion by Category</h3>
            <p class="panel-sub">Overall task completion: ${completedTasks}/${tasks.length} (${pct}%)</p>
            <div class="tracker-list">${categoryRows}</div>`;

        const projectRows = activeProjects.length
            ? activeProjects.map(p => {
                const prog = getProjectProgress(p);
                return `
                    <div style="display:flex;flex-direction:column;gap:5px;">
                        <div class="tracker-project-meta"><strong>${escapeHTML(p.name)}</strong><span>${escapeHTML(prog.label)} · ${prog.pct}%</span></div>
                        <div class="mini-progress-bar"><div class="mini-progress-fill" style="width:${prog.pct}%"></div></div>
                    </div>`;
            }).join("")
            : '<p class="tracker-empty">No active projects to analyze yet.</p>';

        const rightCard = document.createElement("div");
        rightCard.className = "card panel-card";
        rightCard.innerHTML = `
            <h3>Project Momentum</h3>
            <p class="panel-sub">${activeProjects.length} active · ${projects.length - activeProjects.length} archived · ${recoveryHistory.length} AI sessions</p>
            <div class="tracker-list">${projectRows}</div>`;

        container.append(leftCard, rightCard);
    }

    function renderSettingsSummary() {
        const container = $("settingsAccountSummary");
        if (!container) return;
        const user = currentUser || JSON.parse(localStorage.getItem(USER_KEY) || "null") || {};
        container.innerHTML = `
            <div class="tracker-project-item">
                <div class="tracker-project-meta"><span>Username</span><strong>${escapeHTML(user.username || "—")}</strong></div>
                <div class="tracker-project-meta"><span>Email</span><strong>${escapeHTML(user.email || "—")}</strong></div>
            </div>`;
    }

    $("aiPromptChips").addEventListener("click", event => {
        const chip = event.target.closest("button[data-ai-prompt]");
        if (!chip) return;
        $("recoveryInput").value = chip.dataset.aiPrompt;
        $("recoveryCharCount").textContent = `${$("recoveryInput").value.length} / 500`;
        $("recoveryInput").focus();
    });

    $("recoveryInput").addEventListener("input", () => {
        $("recoveryCharCount").textContent = `${$("recoveryInput").value.length} / 500`;
    });

    function showSuggestedTasks(suggestions, projectId) {
        let container = $("suggestedTaskList");

        if (!container) {
            container = document.createElement("div");
            container.id = "suggestedTaskList";
            container.className = "tracker-list";
            $("recoveryResults").insertAdjacentElement("afterend", container);
        }

        container.innerHTML = "";
        if (!Array.isArray(suggestions) || !suggestions.length) return;

        const heading = document.createElement("h3");
        heading.textContent = "Suggested Next Tasks";
        container.appendChild(heading);

        suggestions.forEach(suggestion => {
            const text = typeof suggestion === "string" ? suggestion : suggestion.text;
            const reason = typeof suggestion === "object" && suggestion.reason ? suggestion.reason : "";
            if (!text || typeof text !== "string") return;

            const card = document.createElement("div");
            card.className = "task-item";

            const description = document.createElement("span");
            description.innerHTML = `<strong>${escapeHTML(text)}</strong>${reason ? `<br><small style="color:var(--text-muted)">${escapeHTML(reason)}</small>` : ""}`;

            const button = document.createElement("button");
            button.type = "button";
            button.className = "btn btn-secondary btn-sm";
            button.textContent = "+ Add to My Tasks";

            button.addEventListener("click", async () => {
                button.disabled = true;
                const added = await addTask(text, projectId);
                if (added) {
                    button.textContent = "✓ Added";
                } else {
                    button.disabled = false;
                }
            });

            card.append(description, button);
            container.appendChild(card);
        });
    }

    $("dashboardRecoverBtn").addEventListener("click", () => navigateTo("ai"));

    $("recoverBtn").addEventListener("click", async () => {
        const input = $("recoveryInput");
        const button = $("recoverBtn");
        const status = $("recoveryStatus");
        const results = $("recoveryResults");
        const skeleton = $("recoverySkeleton");
        const request = input.value.trim();

        status.classList.remove("error");

        if (!request) {
            status.classList.add("error");
            status.textContent = "Please describe your unfinished work first.";
            return;
        }

        if (!getToken()) {
            switchAuthTab("login");
            showAuth("Please log in to use AI Recovery.");
            return;
        }

        button.disabled = true;
        button.textContent = "Recovering...";
        status.textContent = "Magic Star is preparing your recovery plan...";
        results.textContent = "";
        skeleton.hidden = false;

        const oldSuggestions = $("suggestedTaskList");
        if (oldSuggestions) oldSuggestions.innerHTML = "";

        const matchingProject = projects.find(p =>
            !p.archived && request.toLowerCase().includes(p.name.toLowerCase())
        );

        const projectId = matchingProject?.id || $("taskProjectSelect").value || null;

        try {
            const data = await authFetch("/api/recover", {
                method: "POST",
                body: JSON.stringify({ task: request, projectId })
            });

            results.textContent = data.plan || "No recovery plan was returned.";

            if (data.recovery) recoveryHistory.unshift(data.recovery);
            if (typeof data.recoveryStreak === "number") recoveryStreak = data.recoveryStreak;
            renderDashboard();

            showSuggestedTasks(data.suggestedTasks, projectId);
            status.textContent = "Your recovery plan is ready.";
            showToast("Magic Star recovery plan generated.", "success");
        } catch (error) {
            if (!error.isAuthError) {
                console.error(error);
                status.classList.add("error");
                status.textContent = error.message || "Something went wrong. Please try again.";
            }
        } finally {
            skeleton.hidden = true;
            button.disabled = false;
            button.textContent = "Recover My Work";
        }
    });

    renderAll();
    initializeAuth();
});
