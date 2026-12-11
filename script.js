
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

    projects = projects.map(project =>
        typeof project === "string"
            ? { id: makeId(), name: project, description: "", status: "Not Started" }
            : project
    );

    tasks = tasks.map(task =>
        typeof task === "string"
            ? { id: makeId(), text: task, completed: false, projectId: null }
            : task
    );

    function saveData() {
        localStorage.setItem("restart_projects", JSON.stringify(projects));
        localStorage.setItem("restart_tasks", JSON.stringify(tasks));
    }

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, char => ({
            "&": "&amp;", "<": "&lt;", ">": "&gt;",
            '"': "&quot;", "'": "&#39;"
        })[char]);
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
                    <button class="open-btn" data-action="open" data-id="${escapeHTML(project.id)}">Open</button>
                    <button class="edit-btn" data-action="edit" data-id="${escapeHTML(project.id)}">Edit</button>
                    <button class="delete-btn" data-action="delete" data-id="${escapeHTML(project.id)}">Delete</button>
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

        if (projects.some(project => project.id === previous)) {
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
                <button class="delete-btn" data-task-delete="${escapeHTML(task.id)}">Delete</button>`;
            list.appendChild(item);
        });

        const completed = tasks.filter(t => t.completed).length;
        const pending = tasks.length - completed;
        const percentage = tasks.length ? Math.round(completed / tasks.length * 100) : 0;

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
        $("detailProjectDescription").textContent = project.description || "No description added yet.";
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
                <button class="delete-btn" data-task-delete="${escapeHTML(task.id)}">Delete</button>`;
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

        if (button.dataset.action === "delete") {
            if (!confirm(`Delete "${project.name}"?`)) return;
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

    $("addTaskBtn").addEventListener("click", () => {
        const text = $("taskInput").value.trim();
        if (!text) {
            alert("Please enter a task first.");
            return;
        }

        tasks.push({
            id: makeId(),
            text,
            completed: false,
            projectId: $("taskProjectSelect").value || null
        });

        $("taskInput").value = "";
        saveData();
        renderTasks();
        if (selectedProjectId) renderProjectTasks();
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
        const task = input.value.trim();

        if (!task) {
            status.textContent = "Please describe your unfinished work first.";
            return;
        }

        button.disabled = true;
        button.textContent = "Recovering your work...";
        status.textContent = "Magic Star is working on your recovery plan...";
        results.textContent = "";

        try {
            const response = await fetch("/api/recover", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ task })
            });

            const data = await response.json();
            if (!response.ok) throw new Error(data.error || "Recovery failed.");

            results.textContent = data.plan || "No recovery plan was returned.";
            status.textContent = "Your recovery plan is ready! ✨";
        } catch (error) {
            console.error(error);
            status.textContent = error.message || "Something went wrong. Please try again.";
        } finally {
            button.disabled = false;
            button.textContent = "Recover My Work";
        }
    });

    saveData();
    renderProjects();
    renderTasks();
});
