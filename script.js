
document.addEventListener("DOMContentLoaded", () => {
    const $ = id => document.getElementById(id);

    function makeId() {
        return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    }

    function loadData(newKey, oldKey) {
        try {
            const current = JSON.parse(localStorage.getItem(newKey));
            if (Array.isArray(current)) return current;
            const old = JSON.parse(localStorage.getItem(oldKey));
            return Array.isArray(old) ? old : [];
        } catch {
            return [];
        }
    }

    let projects = loadData("restart_projects", "projects");
    let tasks = loadData("restart_tasks", "tasks");
    let selectedProjectId = null;
    let editingProjectId = null;

    projects = projects.map(p =>
        typeof p === "string"
            ? { id: makeId(), name: p, description: "", status: "Not Started" }
            : p
    );

    tasks = tasks.map(t =>
        typeof t === "string"
            ? { id: makeId(), text: t, completed: false, projectId: null }
            : t
    );

    function saveData() {
        localStorage.setItem("restart_projects", JSON.stringify(projects));
        localStorage.setItem("restart_tasks", JSON.stringify(tasks));
    }

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, c => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;",
            '"': "&quot;", "'": "&#39;"
        })[c]);
    }

    function buildProjectContext() {
        return {
            summary: {
                totalProjects: projects.length,
                totalTasks: tasks.length,
                completedTasks: tasks.filter(t => t.completed).length,
                pendingTasks: tasks.filter(t => !t.completed).length
            },
            projects: projects.map(project => ({
                id: project.id,
                name: project.name,
                description: project.description,
                status: project.status,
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

    function renderProjects() {
        const list = $("projectList");
        list.innerHTML = "";

        if (!projects.length) {
            list.textContent = "No projects yet. Create your first project! ✨";
        }

        projects.forEach(project => {
            const card = document.createElement("article");
            card.className = "project-item";
            card.innerHTML = `
                <h3>${escapeHTML(project.name)}</h3>
                <p>${escapeHTML(project.description || "No description added yet.")}</p>
                <span class="project-status">${escapeHTML(project.status)}</span>
                <div>
                    <button data-action="open" data-id="${escapeHTML(project.id)}">Open</button>
                    <button data-action="edit" data-id="${escapeHTML(project.id)}">Edit</button>
                    <button data-action="delete" data-id="${escapeHTML(project.id)}">Delete</button>
                </div>`;
            list.appendChild(card);
        });

        $("projectCount").textContent = projects.length;
        renderProjectDropdown();
    }

    function renderProjectDropdown() {
        const select = $("taskProjectSelect");
        const previous = select.value;

        select.innerHTML = '<option value="">General task (no project)</option>';

        projects.forEach(project => {
            const option = document.createElement("option");
            option.value = project.id;
            option.textContent = project.name;
            select.appendChild(option);
        });

        if (projects.some(p => p.id === previous)) {
            select.value = previous;
        }
    }

    function renderTasks() {
        const list = $("taskList");
        list.innerHTML = "";

        if (!tasks.length) list.textContent = "No tasks yet. Add your first task!";

        tasks.forEach(task => {
            const project = projects.find(p => p.id === task.projectId);
            const item = document.createElement("div");
            item.className = "task-item";

            item.innerHTML = `
                <input type="checkbox" data-task-check="${escapeHTML(task.id)}" ${task.completed ? "checked" : ""}>
                <span class="${task.completed ? "completed-task" : ""}">
                    ${escapeHTML(task.text)}
                    ${project ? `<small> · ${escapeHTML(project.name)}</small>` : ""}
                </span>
                <button data-task-delete="${escapeHTML(task.id)}">Delete</button>`;

            list.appendChild(item);
        });

        const completed = tasks.filter(t => t.completed).length;
        const pending = tasks.length - completed;
        const percentage = tasks.length
            ? Math.round(completed / tasks.length * 100)
            : 0;

        $("totalTasks").textContent = tasks.length;
        $("completedTasks").textContent = completed;
        $("pendingTasks").textContent = pending;
        $("pendingCount").textContent = pending;
        $("progressFill").style.width = percentage + "%";
        $("progressText").textContent = percentage + "% Completed";
        $("progressBar").setAttribute("aria-valuenow", percentage);
    }

    function openProject(id) {
        const project = projects.find(p => p.id === id);
        if (!project) return;

        selectedProjectId = id;
        $("projectDetails").hidden = false;
        $("detailProjectName").textContent = project.name;
        $("detailProjectDescription").textContent =
            project.description || "No description added yet.";
        $("detailProjectStatus").textContent = project.status;

        renderProjectTasks();
        $("projectDetails").scrollIntoView({ behavior: "smooth" });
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
                <span class="${task.completed ? "completed-task" : ""}">${escapeHTML(task.text)}</span>
                <button data-task-delete="${escapeHTML(task.id)}">Delete</button>`;
            container.appendChild(item);
        });
    }

    function startEditing(project) {
        editingProjectId = project.id;
        $("projectName").value = project.name;
        $("projectDescription").value = project.description || "";
        $("projectStatus").value = project.status || "Not Started";
        $("addProjectBtn").textContent = "Save Project Changes";
        $("projectName").scrollIntoView({ behavior: "smooth", block: "center" });
        $("projectName").focus();
    }

    $("addProjectBtn").addEventListener("click", () => {
        const name = $("projectName").value.trim();

        if (!name) {
            alert("Please enter a project name.");
            return;
        }

        const description = $("projectDescription").value.trim();
        const status = $("projectStatus").value;

        if (editingProjectId) {
            const project = projects.find(p => p.id === editingProjectId);
            if (project) Object.assign(project, { name, description, status });
            editingProjectId = null;
            $("addProjectBtn").textContent = "+ Add Project";
        } else {
            projects.push({ id: makeId(), name, description, status });
        }

        $("projectName").value = "";
        $("projectDescription").value = "";
        $("projectStatus").value = "Not Started";

        saveData();
        renderProjects();
        if (selectedProjectId) openProject(selectedProjectId);
    });

    $("projectList").addEventListener("click", event => {
        const button = event.target.closest("button[data-action]");
        if (!button) return;

        const project = projects.find(p => p.id === button.dataset.id);
        if (!project) return;

        if (button.dataset.action === "open") openProject(project.id);
        if (button.dataset.action === "edit") startEditing(project);

        if (button.dataset.action === "delete" &&
            confirm(`Delete "${project.name}"?`)) {
            deleteProject(project.id);
        }
    });

    function deleteProject(id) {
        projects = projects.filter(p => p.id !== id);
        tasks.forEach(t => {
            if (t.projectId === id) t.projectId = null;
        });

        if (selectedProjectId === id) {
            selectedProjectId = null;
            $("projectDetails").hidden = true;
        }

        if (editingProjectId === id) {
            editingProjectId = null;
            $("addProjectBtn").textContent = "+ Add Project";
        }

        saveData();
        renderProjects();
        renderTasks();
    }

    $("closeProjectBtn").addEventListener("click", () => {
        $("projectDetails").hidden = true;
        selectedProjectId = null;
    });

    $("editProjectBtn").addEventListener("click", () => {
        const project = projects.find(p => p.id === selectedProjectId);
        if (project) startEditing(project);
    });

    $("deleteCurrentProjectBtn").addEventListener("click", () => {
        const project = projects.find(p => p.id === selectedProjectId);
        if (project && confirm(`Delete "${project.name}"?`)) {
            deleteProject(project.id);
        }
    });

    function addTask(text, projectId = null) {
        const cleanText = String(text || "").trim();
        if (!cleanText) return false;

        const duplicate = tasks.some(t =>
            t.text.toLowerCase() === cleanText.toLowerCase() &&
            t.projectId === projectId
        );

        if (duplicate) {
            alert("This task is already in your task list.");
            return false;
        }

        tasks.push({
            id: makeId(),
            text: cleanText,
            completed: false,
            projectId
        });

        saveData();
        renderTasks();
        if (selectedProjectId) renderProjectTasks();
        return true;
    }

    $("addTaskBtn").addEventListener("click", () => {
        const text = $("taskInput").value.trim();

        if (!text) {
            alert("Please enter a task first.");
            return;
        }

        if (addTask(text, $("taskProjectSelect").value || null)) {
            $("taskInput").value = "";
        }
    });

    function handleTaskAction(event) {
        const checkbox = event.target.closest("input[data-task-check]");
        const deleteButton = event.target.closest("button[data-task-delete]");

        if (event.type === "change" && checkbox) {
            const task = tasks.find(t => t.id === checkbox.dataset.taskCheck);
            if (task) task.completed = checkbox.checked;
        } else if (event.type === "click" && deleteButton) {
            tasks = tasks.filter(t => t.id !== deleteButton.dataset.taskDelete);
        } else {
            return;
        }

        saveData();
        renderTasks();
        if (selectedProjectId) renderProjectTasks();
    }

    $("taskList").addEventListener("change", handleTaskAction);
    $("taskList").addEventListener("click", handleTaskAction);
    $("projectTaskList").addEventListener("change", handleTaskAction);
    $("projectTaskList").addEventListener("click", handleTaskAction);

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

            button.addEventListener("click", () => {
                if (addTask(text, projectId)) {
                    button.textContent = "✓ Added!";
                    button.disabled = true;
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

        button.disabled = true;
        button.textContent = "Recovering your work...";
        status.textContent = "Magic Star is preparing your plan...";
        results.textContent = "";

        const oldSuggestions = $("suggestedTaskList");
        if (oldSuggestions) oldSuggestions.innerHTML = "";

        const matchingProject = projects.find(p =>
            request.toLowerCase().includes(p.name.toLowerCase())
        );

        const projectId =
            matchingProject?.id ||
            $("taskProjectSelect").value ||
            null;

        try {
            const response = await fetch("/api/recover", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    task: request,
                    context: buildProjectContext()
                })
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "Recovery failed.");

            results.textContent = data.plan || "No recovery plan was returned.";

            showSuggestedTasks(data.suggestedTasks, projectId);
            status.textContent = "Your recovery plan is ready! ✨";
        } catch (error) {
            console.error(error);
            status.textContent =
                error.message || "Something went wrong. Please try again.";
        } finally {
            button.disabled = false;
            button.textContent = "Recover My Work";
        }
    });

    saveData();
    renderProjects();
    renderTasks();
});
