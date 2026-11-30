
"use strict";

const LOCAL_TASK_PREFIX = "taskverse.tasks.v1:";
let tasks = [];
let currentUser = null;
let supabaseClient = null;
let saveQueue = Promise.resolve();
let authMode = "login";
let currentFilter = "all";
let searchTerm = "";
let toastTimer;

const $ = (id) => document.getElementById(id);
const list = $("list");
const form = $("form");
const input = $("text");

function localKey() { return `${LOCAL_TASK_PREFIX}${currentUser?.id || "guest"}`; }

function normalizeTasks(parsed) {
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(task => task && (typeof task.id === "string" || typeof task.id === "number") &&
    typeof task.text === "string" && typeof task.done === "boolean").map(task => ({
      id: task.id, text: task.text, done: task.done,
      priority: ["high", "normal", "low"].includes(task.priority) ? task.priority : "normal",
      dueDate: typeof task.dueDate === "string" ? task.dueDate : "",
      createdAt: Number(task.createdAt) || Date.now()
    }));
}

function loadLocal() {
  try { return normalizeTasks(JSON.parse(localStorage.getItem(localKey()) || "[]")); }
  catch (error) { console.warn("Invalid local task cache; starting empty.", error); return []; }
}

async function load() {
  if (currentUser && supabaseClient) {
    try {
      const { data, error } = await supabaseClient.from("taskverse_data")
        .select("tasks").eq("user_id", currentUser.id).maybeSingle();
      if (error) throw error;
      if (data && Array.isArray(data.tasks)) {
        tasks = normalizeTasks(data.tasks);
        localStorage.setItem(localKey(), JSON.stringify(tasks));
        return;
      }
      tasks = loadLocal();
      if (tasks.length) await save();
      return;
    } catch (error) {
      console.error("Cloud task loading failed:", error);
      tasks = loadLocal();
      showToast("Cloud sync unavailable. Showing this device's saved tasks.");
      return;
    }
  }
  tasks = loadLocal();
}

function save() {
  try { localStorage.setItem(localKey(), JSON.stringify(tasks)); }
  catch (error) { console.error("Local task cache could not be saved:", error); }
  if (!currentUser || !supabaseClient) return Promise.resolve(true);
  const snapshot = JSON.parse(JSON.stringify(tasks));
  saveQueue = saveQueue.catch(() => {}).then(async () => {
    const { error } = await supabaseClient.from("taskverse_data").upsert(
      { user_id: currentUser.id, tasks: snapshot, updated_at: new Date().toISOString() },
      { onConflict: "user_id" }
    );
    if (error) {
      console.error("Cloud task save failed:", error);
      showToast("Could not sync to cloud. Your device copy is saved.");
      return false;
    }
    return true;
  });
  return saveQueue;
}

function makeId() {
  return (window.crypto && crypto.randomUUID)
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function formatDueDate(value) {
  if (!value) return "";
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

function getDueClass(value, done) {
  if (!value || done) return "";
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(`${value}T00:00:00`);
  if (due < today) return "overdue";
  if (due.getTime() === today.getTime()) return "today";
  return "";
}

function visibleTasks() {
  return tasks.filter(task => {
    const matchesFilter = currentFilter === "all" ||
      (currentFilter === "active" && !task.done) ||
      (currentFilter === "done" && task.done);
    const matchesSearch = task.text.toLowerCase().includes(searchTerm);
    return matchesFilter && matchesSearch;
  }).sort((a, b) => Number(a.done) - Number(b.done) || b.createdAt - a.createdAt);
}

function render() {
  list.replaceChildren();
  const shown = visibleTasks();
  const fragment = document.createDocumentFragment();

  shown.forEach(task => {
    const li = document.createElement("li");
    li.className = `task-item${task.done ? " is-done" : ""}`;
    li.dataset.id = String(task.id);

    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.className = "task-check";
    checkbox.checked = task.done;
    checkbox.dataset.action = "toggle";
    checkbox.setAttribute("aria-label", task.done ? "Mark task active" : "Mark task complete");

    const main = document.createElement("div");
    main.className = "task-main";
    const label = document.createElement("div");
    label.className = "task-text";
    label.textContent = task.text;

    const meta = document.createElement("div");
    meta.className = "task-meta";
    const priority = document.createElement("span");
    priority.className = `priority-tag ${task.priority}`;
    priority.textContent = `${task.priority.toUpperCase()} PRIORITY`;
    meta.append(priority);

    if (task.dueDate) {
      const due = document.createElement("span");
      due.className = `due-tag ${getDueClass(task.dueDate, task.done)}`;
      const dueClass = getDueClass(task.dueDate, task.done);
      due.textContent = `${dueClass === "overdue" ? "OVERDUE · " : dueClass === "today" ? "DUE TODAY · " : "DUE · "}${formatDueDate(task.dueDate)}`;
      meta.append(due);
    }
    main.append(label, meta);

    const actions = document.createElement("div");
    actions.className = "task-actions";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "task-action";
    toggle.dataset.action = "toggle";
    toggle.textContent = task.done ? "Undo" : "Done";
    toggle.setAttribute("aria-label", task.done ? "Undo completion" : "Complete task");

    const del = document.createElement("button");
    del.type = "button";
    del.className = "task-action delete";
    del.dataset.action = "delete";
    del.textContent = "Delete";
    del.setAttribute("aria-label", `Delete ${task.text}`);
    actions.append(toggle, del);
    li.append(checkbox, main, actions);
    fragment.append(li);
  });

  list.append(fragment);
  const total = tasks.length;
  const completed = tasks.filter(t => t.done).length;
  const active = total - completed;
  const rate = total ? Math.round((completed / total) * 100) : 0;

  $("totalStat").textContent = total;
  $("activeStat").textContent = active;
  $("doneStat").textContent = completed;
  $("rateStat").textContent = `${rate}%`;
  $("remainingLabel").textContent = `${active} remaining`;
  $("allNavCount").textContent = total;
  $("activeNavCount").textContent = active;
  $("doneNavCount").textContent = completed;
  $("allTabCount").textContent = total;
  $("activeTabCount").textContent = active;
  $("doneTabCount").textContent = completed;
  $("focusProgress").style.width = `${rate}%`;
  $("focusPercent").textContent = `${rate}%`;
  $("miniRing").style.background = `conic-gradient(#a99aff ${rate}%, #34334f ${rate}% 100%)`;
  $("miniRing").style.border = "0";
  $("listSummary").textContent = searchTerm
    ? `Showing ${shown.length} matching task${shown.length === 1 ? "" : "s"}`
    : `Showing ${currentFilter === "all" ? "all" : currentFilter} tasks`;

  const empty = shown.length === 0;
  $("emptyState").classList.toggle("visible", empty);
  if (empty) {
    if (searchTerm) {
      $("emptyTitle").textContent = "No matches found.";
      $("emptyCopy").textContent = "Try another search term to find what you're looking for.";
    } else if (currentFilter === "active" && total) {
      $("emptyTitle").textContent = "All caught up!";
      $("emptyCopy").textContent = "You've completed every task. Enjoy the breathing room.";
    } else if (currentFilter === "done" && total) {
      $("emptyTitle").textContent = "Your wins are waiting.";
      $("emptyCopy").textContent = "Complete a task and it will show up here.";
    } else {
      $("emptyTitle").textContent = "A fresh start.";
      $("emptyCopy").textContent = "Your space is clear. Add a task above and turn intention into action.";
    }
  }

  document.querySelectorAll("[data-filter]").forEach(button => {
    button.classList.toggle("selected", button.classList.contains("filter-tab") && button.dataset.filter === currentFilter);
    button.classList.toggle("active", button.classList.contains("nav-item") && button.dataset.filter === currentFilter);
    if (button.classList.contains("filter-tab")) button.setAttribute("aria-pressed", String(button.dataset.filter === currentFilter));
  });
}

function showToast(message) {
  const toast = $("toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2300);
}

form.addEventListener("submit", event => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) {
    showToast("Add a task name first.");
    input.focus();
    return;
  }
  tasks.push({
    id: makeId(),
    text,
    done: false,
    priority: $("priority").value,
    dueDate: $("dueDate").value,
    createdAt: Date.now()
  });
  save();
  form.reset();
  $("priority").value = "normal";
  currentFilter = "all";
  searchTerm = "";
  $("search").value = "";
  render();
  input.focus();
  showToast("Task added to your universe.");
});

list.addEventListener("click", event => {
  const control = event.target.closest("[data-action]");
  if (!control) return;
  const item = control.closest("li[data-id]");
  if (!item) return;
  const id = item.dataset.id;
  const task = tasks.find(t => String(t.id) === id);
  if (!task) return;

  if (control.dataset.action === "delete") {
    tasks = tasks.filter(t => String(t.id) !== id);
    showToast("Task removed.");
  } else if (control.dataset.action === "toggle" && control.type !== "checkbox") {
    task.done = !task.done;
    showToast(task.done ? "Another win. Nicely done!" : "Task moved back to active.");
  }
  save();
  render();
});

list.addEventListener("change", event => {
  const control = event.target.closest('[data-action="toggle"]');
  if (!control || control.type !== "checkbox") return;
  const item = control.closest("li[data-id]");
  const task = tasks.find(t => String(t.id) === item?.dataset.id);
  if (!task) return;
  task.done = control.checked;
  save();
  render();
  showToast(task.done ? "Another win. Nicely done!" : "Task moved back to active.");
});

document.querySelectorAll("[data-filter]").forEach(button => {
  button.addEventListener("click", () => {
    currentFilter = button.dataset.filter;
    render();
  });
});

$("search").addEventListener("input", event => {
  searchTerm = event.target.value.trim().toLowerCase();
  render();
});

$("clearCompleted").addEventListener("click", () => {
  const completed = tasks.filter(t => t.done).length;
  if (!completed) {
    showToast("No completed tasks to clear.");
    return;
  }
  tasks = tasks.filter(t => !t.done);
  save();
  render();
  showToast(`${completed} completed task${completed === 1 ? "" : "s"} cleared.`);
});

$("themeToggle").addEventListener("click", () => {
  document.body.classList.toggle("light");
  const isLight = document.body.classList.contains("light");
  $("themeToggle").textContent = isLight ? "☾" : "☼";
  try { localStorage.setItem("taskverse.theme", isLight ? "light" : "dark"); } catch (_) {}
});

function setDate() {
  const now = new Date();
  $("todayLabel").textContent = now.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" }).toUpperCase();
  $("dateNumber").textContent = now.getDate();
  $("dateMonth").textContent = now.toLocaleDateString(undefined, { month: "long", year: "numeric" }).toUpperCase();
}

function setAuthMessage(message, type = "") {
  const el = $("authMessage"); el.textContent = message; el.className = `auth-message ${type}`;
}

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === "signup";
  $("authTitle").innerHTML = signup ? 'Create your account<span>.</span>' : 'Welcome back<span>.</span>';
  $("authSubtitle").textContent = signup ? "A more focused day starts here." : "Log in to continue your momentum.";
  $("nameField").hidden = !signup;
  $("authName").required = signup;
  $("authPassword").autocomplete = signup ? "new-password" : "current-password";
  $("forgotPassword").hidden = signup;
  $("authSubmit").innerHTML = signup ? 'Create account <span>→</span>' : 'Log in <span>→</span>';
  document.querySelectorAll("[data-auth-mode]").forEach(tab => tab.classList.toggle("active", tab.dataset.authMode === mode));
  setAuthMessage("");
}

function showAuth(mode = "login") {
  setAuthMode(mode);
  $("authOverlay").hidden = false;
  $("authEmail").focus();
  closeAccountMenu();
}
function hideAuth() { $("authOverlay").hidden = true; $("authForm").reset(); setAuthMessage(""); }
function closeAccountMenu() { $("accountMenu").hidden = true; $("accountTrigger").setAttribute("aria-expanded", "false"); }

function updateAccountUI(user) {
  currentUser = user || null;
  const email = user?.email || "Not signed in";
  const initial = user?.user_metadata?.full_name?.trim()?.[0] || user?.email?.[0] || "?";
  $("accountAvatar").textContent = initial.toUpperCase();
  $("menuAvatar").textContent = initial.toUpperCase();
  $("accountTriggerLabel").textContent = user ? (user.user_metadata?.full_name || email) : "Account";
  $("menuEmail").textContent = email;
  $("menuStatus").textContent = user ? (user.email_confirmed_at ? "Verified account" : "Check your email to verify") : "Guest session";
  $("menuAuthAction").hidden = !!user;
  $("logoutButton").hidden = !user;
  $("form").querySelectorAll("input,select,button").forEach(el => el.disabled = !user);
  $("search").disabled = !user;
  $("clearCompleted").disabled = !user;
  $("emptyTitle").textContent = user ? "A fresh start." : "Sign in to get started.";
  if (!user) {
    tasks = [];
    render();
    $("emptyCopy").textContent = "Create an account or log in to keep your tasks private and synced.";
  }
}

async function handleAuthSubmit(event) {
  event.preventDefault();
  if (!supabaseClient) { setAuthMessage("Authentication is not configured yet. Add your Supabase URL and anon key to config.js.", "error"); return; }
  const button = $("authSubmit"); button.disabled = true;
  setAuthMessage(authMode === "signup" ? "Creating your account…" : "Signing you in…");
  try {
    const email = $("authEmail").value.trim();
    const password = $("authPassword").value;
    let result;
    if (authMode === "signup") {
      result = await supabaseClient.auth.signUp({
        email, password,
        options: { data: { full_name: $("authName").value.trim() } }
      });
      if (result.error) throw result.error;
      if (result.data.session) {
        setAuthMessage("Account created. You're signed in!", "success");
      } else {
        setAuthMessage("Account created. Check your inbox to verify your email, then log in.", "success");
        return;
      }
    } else {
      result = await supabaseClient.auth.signInWithPassword({ email, password });
      if (result.error) throw result.error;
      setAuthMessage("Login successful.", "success");
    }
    hideAuth();
  } catch (error) {
    setAuthMessage(error.message || "Authentication failed. Please try again.", "error");
  } finally { button.disabled = false; }
}

async function startApp() {
  try {
    if (localStorage.getItem("taskverse.theme") === "light") {
      document.body.classList.add("light"); $("themeToggle").textContent = "☾";
    }
  } catch (_) {}
  setDate();
  if (window.supabase && window.TASKVERSE_SUPABASE_URL && window.TASKVERSE_SUPABASE_ANON_KEY &&
      !window.TASKVERSE_SUPABASE_URL.includes("YOUR_") && !window.TASKVERSE_SUPABASE_ANON_KEY.includes("YOUR_")) {
    supabaseClient = window.supabase.createClient(window.TASKVERSE_SUPABASE_URL, window.TASKVERSE_SUPABASE_ANON_KEY);
    const { data: { session } } = await supabaseClient.auth.getSession();
    updateAccountUI(session?.user || null);
    if (session?.user) { await load(); render(); }
    supabaseClient.auth.onAuthStateChange(async (_event, sessionNow) => {
      const nextUser = sessionNow?.user || null;
      const changed = currentUser?.id !== nextUser?.id;
      updateAccountUI(nextUser);
      if (nextUser && changed) { await load(); render(); }
      if (!nextUser) showToast("You have been logged out.");
    });
  } else {
    updateAccountUI(null);
    setAuthMessage("Set up Supabase in config.js to enable real authentication.", "error");
  }
  render();
}

$("accountTrigger").addEventListener("click", () => {
  const open = $("accountMenu").hidden;
  $("accountMenu").hidden = !open;
  $("accountTrigger").setAttribute("aria-expanded", String(open));
});
$("menuAuthAction").addEventListener("click", () => showAuth("login"));
$("logoutButton").addEventListener("click", async () => {
  if (!supabaseClient) return;
  const { error } = await supabaseClient.auth.signOut();
  closeAccountMenu();
  if (error) showToast(error.message);
});
$("authClose").addEventListener("click", hideAuth);
$("authOverlay").addEventListener("click", event => { if (event.target === $("authOverlay")) hideAuth(); });
$("authForm").addEventListener("submit", handleAuthSubmit);
document.querySelectorAll("[data-auth-mode]").forEach(tab => tab.addEventListener("click", () => setAuthMode(tab.dataset.authMode)));
$("togglePassword").addEventListener("click", () => {
  const field = $("authPassword"); const show = field.type === "password";
  field.type = show ? "text" : "password"; $("togglePassword").textContent = show ? "Hide" : "Show";
});
$("forgotPassword").addEventListener("click", async () => {
  if (!supabaseClient) { setAuthMessage("Configure Supabase first.", "error"); return; }
  const email = $("authEmail").value.trim();
  if (!email) { setAuthMessage("Enter your email address first.", "error"); return; }
  const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: window.location.origin });
  setAuthMessage(error ? error.message : "Password reset link sent. Check your email.", error ? "error" : "success");
});

document.addEventListener("click", event => {
  if (!$("accountWrap").contains(event.target)) closeAccountMenu();
});
startApp();
