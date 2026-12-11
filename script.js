
/* =========================================
   ReStart AI - Main JavaScript
   Version 2.0
========================================= */

document.addEventListener("DOMContentLoaded", () => {

    // =====================================
    // 1. SAFE LOCAL STORAGE
    // =====================================

    function loadData(key, fallback = []) {
        try {
            const saved = localStorage.getItem(key);
            return saved ? JSON.parse(saved) : fallback;
        } catch (error) {
            console.error("Storage loading error:", key);
            return fallback;
        }
    }

    function saveData(key, data) {
        try {
            localStorage.setItem(key, JSON.stringify(data));
        } catch (error) {
            console.error("Storage saving error:", key);
            alert("Unable to save data in this browser.");
        }
    }


    // =====================================
    // 2. RESTART MY WORK BUTTON
    // =====================================

    const startBtn = document.getElementById("startBtn");
    const recoveryInput = document.getElementById("recoveryInput");

    if (startBtn) {
        startBtn.addEventListener("click", () => {

            if (recoveryInput) {
                recoveryInput.scrollIntoView({
                    behavior: "smooth",
                    block: "center"
                });

                recoveryInput.focus();
            } else {
                alert("Welcome back! Let's continue your work.");
            }

        });
    }


    // =====================================
    // 3. PROJECT MANAGEMENT
    // =====================================

    const projectName = document.getElementById("projectName");
    const addProjectBtn = document.getElementById("addProjectBtn");
    const projectList = document.getElementById("projectList");

    let projects = loadData("projects");

    if (!Array.isArray(projects)) {
        projects = [];
    }

    function displayProjects() {

        if (!projectList) return;

        projectList.innerHTML = "";

        if (projects.length === 0) {
            projectList.textContent = "No projects added yet.";
            return;
        }

        projects.forEach((project, index) => {

            const item = document.createElement("div");
            item.className = "card";

            const name = document.createElement("span");
            name.textContent = project;

            const deleteBtn = document.createElement("button");
            deleteBtn.textContent = "Delete";

            deleteBtn.addEventListener("click", () => {

                projects.splice(index, 1);

                saveData("projects", projects);
                displayProjects();

            });

            item.appendChild(name);
            item.appendChild(deleteBtn);

            projectList.appendChild(item);

        });
    }

    function addProject() {

        if (!projectName) return;

        const name = projectName.value.trim();

        if (!name) {
            alert("Please enter a project name.");
            return;
        }

        if (projects.includes(name)) {
            alert("This project already exists.");
            return;
        }

        projects.push(name);

        saveData("projects", projects);

        projectName.value = "";

        displayProjects();
    }

    if (addProjectBtn) {
        addProjectBtn.addEventListener("click", addProject);
    }

    if (projectName) {
        projectName.addEventListener("keydown", event => {
            if (event.key === "Enter") addProject();
        });
    }

    displayProjects();


    // =====================================
    // 4. TASK MANAGEMENT
    // =====================================

    const taskInput = document.getElementById("taskInput");
    const addTaskBtn = document.getElementById("addTaskBtn");
    const taskList = document.getElementById("taskList");

    const totalTasks = document.getElementById("totalTasks");
    const completedTasks = document.getElementById("completedTasks");
    const pendingTasks = document.getElementById("pendingTasks");
    const progressFill = document.getElementById("progressFill");
    const progressText = document.getElementById("progressText");

    let tasks = loadData("tasks");

    if (!Array.isArray(tasks)) {
        tasks = [];
    }

    // Support tasks saved by the previous version
    tasks = tasks.map(task => {
        if (typeof task === "string") {
            return { name: task, completed: false };
        }

        return {
            name: task.name || "",
            completed: Boolean(task.completed)
        };
    });

    function updateProgress() {

        const total = tasks.length;

        const completed = tasks.filter(
            task => task.completed
        ).length;

        const pending = total - completed;

        const percentage = total === 0
            ? 0
            : Math.round((completed / total) * 100);

        if (totalTasks) totalTasks.textContent = total;

        if (completedTasks) {
            completedTasks.textContent = completed;
        }

        if (pendingTasks) pendingTasks.textContent = pending;

        if (progressFill) {
            progressFill.style.width = percentage + "%";
        }

        if (progressText) {
            progressText.textContent =
                percentage + "% Completed";
        }
    }

    function displayTasks() {

        if (!taskList) {
            updateProgress();
            return;
        }

        taskList.innerHTML = "";

        if (tasks.length === 0) {
            taskList.textContent = "No tasks yet. Add your first task!";
        }

        tasks.forEach((task, index) => {

            const item = document.createElement("div");
            item.className = "task-item";

            const checkbox = document.createElement("input");
            checkbox.type = "checkbox";
            checkbox.checked = task.completed;

            checkbox.addEventListener("change", () => {

                tasks[index].completed = checkbox.checked;

                saveData("tasks", tasks);

                displayTasks();

            });

            const label = document.createElement("span");
            label.textContent = task.name;

            if (task.completed) {
                label.style.textDecoration = "line-through";
                label.style.opacity = "0.6";
            }

            const deleteBtn = document.createElement("button");
            deleteBtn.textContent = "Delete";

            deleteBtn.addEventListener("click", () => {

                tasks.splice(index, 1);

                saveData("tasks", tasks);

                displayTasks();

            });

            item.appendChild(checkbox);
            item.appendChild(label);
            item.appendChild(deleteBtn);

            taskList.appendChild(item);

        });

        updateProgress();
    }

    function addTask() {

        if (!taskInput) return;

        const name = taskInput.value.trim();

        if (!name) {
            alert("Please enter a task.");
            return;
        }

        tasks.push({
            name: name,
            completed: false
        });

        saveData("tasks", tasks);

        taskInput.value = "";

        displayTasks();
    }

    if (addTaskBtn) {
        addTaskBtn.addEventListener("click", addTask);
    }

    if (taskInput) {
        taskInput.addEventListener("keydown", event => {
            if (event.key === "Enter") addTask();
        });
    }

    displayTasks();


    // =====================================
    // 5. OLOSTEP AI CONTEXT RECOVERY
    // =====================================

    const recoverBtn = document.getElementById("recoverBtn");

    const recoveryStatus = document.getElementById("recoveryStatus");

    const recoveryResults = document.getElementById("recoveryResults");


    function showStatus(message, isError = false) {

        if (!recoveryStatus) return;

        recoveryStatus.textContent = message;

        recoveryStatus.style.color = isError
            ? "#ff7777"
            : "#b8a7ff";
    }


    function displayResources(resources) {

        if (!recoveryResults) return;

        recoveryResults.innerHTML = "";

        if (!Array.isArray(resources) || resources.length === 0) {

            recoveryResults.textContent =
                "No resources found. Try describing your unfinished work differently.";

            return;
        }

        resources.forEach(resource => {

            const card = document.createElement("div");

            card.className = "card";

            const title = document.createElement("h3");

            title.textContent =
                resource.title || "Useful Resource";

            const description = document.createElement("p");

            description.textContent =
                resource.description || "Explore this resource.";

            card.appendChild(title);
            card.appendChild(description);

            if (resource.url) {

                try {

                    const url = new URL(resource.url);

                    if (
                        url.protocol === "https:" ||
                        url.protocol === "http:"
                    ) {

                        const link = document.createElement("a");

                        link.href = url.href;
                        link.textContent = "Open Resource";
                        link.target = "_blank";
                        link.rel = "noopener noreferrer";

                        card.appendChild(link);

                    }

                } catch (error) {

                    console.warn("Invalid resource URL.");

                }
            }

            recoveryResults.appendChild(card);

        });
    }


    async function recoverWork() {

        if (!recoveryInput) {
            showStatus("Recovery input field was not found.", true);
            return;
        }

        const task = recoveryInput.value.trim();

        if (!task) {
            showStatus("Please describe your unfinished work.", true);
            recoveryInput.focus();
            return;
        }

        if (task.length > 500) {
            showStatus("Please keep your description under 500 characters.", true);
            return;
        }

        recoverBtn.disabled = true;

        if (recoveryResults) {
            recoveryResults.innerHTML = "";
        }

        showStatus("ReStart AI is recovering your work...");

        const controller = new AbortController();

        const timeout = setTimeout(() => {
            controller.abort();
        }, 35000);

        try {

            const response = await fetch("/api/recover", {

                method: "POST",

                headers: {
                    "Content-Type": "application/json"
                },

                body: JSON.stringify({
                    task: task
                }),

                signal: controller.signal

            });

            // Read response as text first.
            // This avoids Unexpected end of JSON input.

            const rawResponse = await response.text();

            let data;

            try {

                data = JSON.parse(rawResponse);

            } catch (error) {

                throw new Error(
                    "The server returned an invalid response. Check the backend terminal."
                );

            }

            if (!response.ok || !data.success) {

                throw new Error(
                    data.error || "Work recovery failed."
                );

            }

            showStatus(
                data.message || "Your recovery resources are ready!"
            );

            displayResources(data.resources);

        } catch (error) {

            console.error("Recovery error:", error);

            if (error.name === "AbortError") {

                showStatus(
                    "The recovery request timed out. Please try again.",
                    true
                );

            } else {

                showStatus(
                    error.message || "Unable to recover your work.",
                    true
                );

            }

        } finally {

            clearTimeout(timeout);

            if (recoverBtn) {
                recoverBtn.disabled = false;
            }

        }
    }

    if (recoverBtn) {
        recoverBtn.addEventListener("click", recoverWork);
    }

    console.log("ReStart AI JavaScript loaded successfully!");

});
