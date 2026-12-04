let editTargetId = null;
let editTaskId = null;
let selectedCardColor = '#ffffff';
let selectedTextColor = '';
let existingImageUrl = '';
let existingDrawingData = '';
let hasDrawn = false;

let activeWorkspace = 'notes'; // 'notes' | 'tasks'
let currentCategory = 'all';
let activeTagFilter = '';
let activeViewCard = null;
let pendingConfirmAction = null;

let bulkMode = false;
const selectedNoteIds = new Set();

let tasksList = [];
let taskViewMode = 'kanban'; // 'kanban' | 'list'
let draggedTaskId = null;
let selectedCalendarDate = '';

let quill = null;
let editorMode = 'rich'; // 'rich' | 'markdown'
let autosaveTimer = null;
let isLoadingEditor = false;
let pendingRecoveredDraft = null;

const DRAFT_STORAGE_KEY = 'notex_unsaved_draft_v2';
const FIRED_REMINDERS_KEY = 'notex_fired_reminders_v1';

// === THEME ENGINE (Defaults to Neon Dark) ===
function applySavedTheme() {
    const savedTheme = localStorage.getItem('notex_theme');
    const useDark = savedTheme ? savedTheme === 'dark' : true;
    document.body.classList.toggle('dark', useDark);
}

function toggleDark() {
    const isDark = document.body.classList.toggle('dark');
    localStorage.setItem('notex_theme', isDark ? 'dark' : 'light');
    applyEditorPreviewColor();
    showToast(isDark ? 'Neon Dark mode enabled' : 'Light mode enabled', 'info');
}

applySavedTheme();

// === DATE & ESCAPE HELPERS ===
function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function toLocalDatetimeValue(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function toLocalDateKey(dateInput) {
    if (!dateInput) return '';
    const d = new Date(dateInput);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatShortDateTime(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// === QUILL 2 INITIALIZATION ===
function initQuillEditor() {
    const editorEl = document.getElementById('quillEditor');
    if (!editorEl || typeof Quill === 'undefined') return;

    quill = new Quill('#quillEditor', {
        theme: 'snow',
        placeholder: 'Write with H1–H3, lists, code blocks, tables, or switch to Markdown...',
        modules: {
            toolbar: '#quillToolbar',
            history: { delay: 800, maxStack: 100, userOnly: true },
            table: true,
        },
    });

    quill.on('text-change', () => {
        if (isLoadingEditor) return;
        updateEditorMetrics();
        scheduleAutosave();
    });
}

// === TOAST NOTIFICATIONS ===
function showToast(message, type = 'info') {
    const container = document.getElementById('toastContainer');
    if (!container) return;
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.innerText = message;
    container.appendChild(toast);

    setTimeout(() => {
        toast.style.opacity = '0';
        toast.style.transform = 'translateX(20px)';
        toast.style.transition = '0.25s ease';
        setTimeout(() => toast.remove(), 250);
    }, 3200);
}

// === CUSTOM CONFIRM DIALOG ===
function openConfirm(title, message, onConfirm, okLabel = 'Confirm') {
    document.getElementById('confirmTitle').innerText = title;
    document.getElementById('confirmMessage').innerText = message;
    const okBtn = document.getElementById('confirmOkBtn');
    if (okBtn) okBtn.innerText = okLabel;
    pendingConfirmAction = onConfirm;
    document.getElementById('confirmDialog').classList.add('open');
}

function closeConfirm() {
    document.getElementById('confirmDialog')?.classList.remove('open');
    pendingConfirmAction = null;
}

const confirmOkBtn = document.getElementById('confirmOkBtn');
if (confirmOkBtn) {
    confirmOkBtn.addEventListener('click', async () => {
        if (typeof pendingConfirmAction === 'function') {
            await pendingConfirmAction();
        }
        closeConfirm();
    });
}

// === SHORTCUTS MODAL & MOBILE DRAWER ===
function openShortcutsModal() {
    document.getElementById('shortcutsModal')?.classList.add('open');
}
function closeShortcutsModal() {
    document.getElementById('shortcutsModal')?.classList.remove('open');
}
function toggleMobileSidebar() {
    document.getElementById('appSidebar')?.classList.toggle('open');
    document.getElementById('drawerOverlay')?.classList.toggle('open');
}

// === WORKSPACE SWITCHER & GLOBAL SEARCH ===
function switchWorkspace(mode) {
    activeWorkspace = mode;
    const notesWs = document.getElementById('notesWorkspace');
    const tasksWs = document.getElementById('tasksWorkspace');
    if (!notesWs || !tasksWs) return;

    notesWs.style.display = mode === 'notes' ? 'block' : 'none';
    tasksWs.style.display = mode === 'tasks' ? 'block' : 'none';

    document.getElementById('wsNotesBtn')?.classList.toggle('active', mode === 'notes');
    document.getElementById('wsTasksBtn')?.classList.toggle('active', mode === 'tasks');

    if (mode === 'tasks') {
        renderTasksWorkspace();
    } else {
        applyFilters();
    }
}

function handleGlobalSearch() {
    applyFilters();
    renderTasksWorkspace();
}

// === INITIAL PAGE BOOT ===
window.addEventListener('DOMContentLoaded', () => {
    initQuillEditor();

    const tasksJsonEl = document.getElementById('initialTasksData');
    if (tasksJsonEl) {
        try {
            tasksList = JSON.parse(tasksJsonEl.textContent || '[]');
        } catch {
            tasksList = [];
        }
    }

    syncNotificationBellUI();

    const sk = document.getElementById('skeletonGrid');
    const grid = document.getElementById('notesBox');
    if (sk && grid) {
        setTimeout(() => {
            sk.style.display = 'none';
            grid.style.display = 'grid';
            recalculateStats();
            applyFilters();
            renderTasksWorkspace();
            renderUpcomingReminders();
            renderCalendar();
            checkDueReminders();
        }, 180);
    } else {
        renderCalendar();
    }

    // Check due reminders every 30 seconds
    setInterval(checkDueReminders, 30000);
});

// === AUTH TABS ===
function switchAuth(mode) {
    const loginForm = document.getElementById('loginForm');
    const regForm = document.getElementById('registerForm');
    if (!loginForm || !regForm) return;

    document.getElementById('loginTabBtn').classList.toggle('active', mode === 'login');
    document.getElementById('regTabBtn').classList.toggle('active', mode === 'register');
    loginForm.style.display = mode === 'login' ? 'flex' : 'none';
    regForm.style.display = mode === 'register' ? 'flex' : 'none';
}

// === INTERACTIVE CALENDAR (SYNCED WITH TASKS & REMINDERS) ===
function collectEventsByDate() {
    const map = {};
    const addEvent = (dateIso, item) => {
        const key = toLocalDateKey(dateIso);
        if (!key) return;
        if (!map[key]) map[key] = [];
        map[key].push(item);
    };

    tasksList.forEach((t) => {
        if (t.due_date) addEvent(t.due_date, { type: 'task', title: t.title, status: t.status, id: t.id });
        else if (t.reminder_at) addEvent(t.reminder_at, { type: 'task', title: t.title, status: t.status, id: t.id });
    });

    document.querySelectorAll('.card').forEach((card) => {
        if (card.dataset.trashed === 'true') return;
        if (card.dataset.reminder) {
            addEvent(card.dataset.reminder, {
                type: 'note',
                title: card.querySelector('.title')?.innerText || 'Note',
                id: card.dataset.id,
            });
        }
    });

    return map;
}

function renderCalendar() {
    const cal = document.getElementById('calendar-grid');
    if (!cal) return;
    const monthYear = document.getElementById('month-year');
    const date = new Date();
    const year = date.getFullYear();
    const month = date.getMonth();
    const today = date.getDate();

    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    monthYear.innerText = `${monthNames[month]} ${year}`;

    const firstDay = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const eventsMap = collectEventsByDate();
    const pad = (n) => String(n).padStart(2, '0');

    let html =
        '<div class="day-name">Su</div><div class="day-name">Mo</div><div class="day-name">Tu</div><div class="day-name">We</div><div class="day-name">Th</div><div class="day-name">Fr</div><div class="day-name">Sa</div>';

    for (let i = 0; i < firstDay; i++) html += '<div></div>';

    for (let i = 1; i <= daysInMonth; i++) {
        const key = `${year}-${pad(month + 1)}-${pad(i)}`;
        const classes = ['day'];
        if (i === today) classes.push('today');
        if (eventsMap[key]?.length) classes.push('has-event');
        if (selectedCalendarDate === key) classes.push('selected-day');
        html += `<div class="${classes.join(' ')}" onclick="selectCalendarDay('${key}')">${i}</div>`;
    }

    cal.innerHTML = html;
}

function selectCalendarDay(dateKey) {
    selectedCalendarDate = selectedCalendarDate === dateKey ? '' : dateKey;
    renderCalendar();

    const summaryEl = document.getElementById('calendarDaySummary');
    const chip = document.getElementById('calendarDateFilterChip');
    const chipLbl = document.getElementById('calendarDateFilterLabel');

    if (!selectedCalendarDate) {
        if (summaryEl) summaryEl.style.display = 'none';
        if (chip) chip.style.display = 'none';
        renderTasksWorkspace();
        return;
    }

    const eventsMap = collectEventsByDate();
    const items = eventsMap[selectedCalendarDate] || [];

    if (chip && chipLbl) {
        chipLbl.innerText = `Date: ${selectedCalendarDate}`;
        chip.style.display = 'inline-flex';
    }

    if (summaryEl) {
        summaryEl.style.display = 'flex';
        if (items.length === 0) {
            summaryEl.innerHTML = `<span>No tasks or reminders on <strong>${selectedCalendarDate}</strong>.</span>`;
        } else {
            const listHtml = items
                .slice(0, 4)
                .map((ev) => `<div>${ev.type === 'task' ? '☑' : '⏰'} ${escapeHtml(ev.title)}</div>`)
                .join('');
            summaryEl.innerHTML = `<strong>${selectedCalendarDate} (${items.length})</strong>${listHtml}<button type="button" class="btn-small" style="margin-top:4px; width:fit-content;" onclick="switchWorkspace('tasks')">View in Tasks</button>`;
        }
    }

    renderTasksWorkspace();
}

function clearCalendarDateFilter() {
    selectedCalendarDate = '';
    const chip = document.getElementById('calendarDateFilterChip');
    const summaryEl = document.getElementById('calendarDaySummary');
    if (chip) chip.style.display = 'none';
    if (summaryEl) summaryEl.style.display = 'none';
    renderCalendar();
    renderTasksWorkspace();
}

// === SMART REMINDERS & BROWSER PUSH NOTIFICATIONS ===
function syncNotificationBellUI() {
    const btn = document.getElementById('notifBellBtn');
    if (!btn || !('Notification' in window)) return;
    btn.classList.toggle('notif-active', Notification.permission === 'granted');
    btn.title =
        Notification.permission === 'granted'
            ? 'Browser Reminder Alerts Active'
            : 'Click to Enable Browser Reminder Alerts';
}

async function requestNotificationPermission() {
    if (!('Notification' in window)) {
        showToast('Browser notifications are not supported on this device.', 'error');
        return;
    }
    if (Notification.permission === 'granted') {
        showToast('Browser reminder notifications are already enabled!', 'success');
        return;
    }
    const perm = await Notification.requestPermission();
    syncNotificationBellUI();
    if (perm === 'granted') {
        showToast('Reminder alerts enabled! You will be notified on due time.', 'success');
        checkDueReminders();
    } else {
        showToast('Notifications blocked. In-app alerts will still work.', 'info');
    }
}

function getAllActiveReminders() {
    const items = [];

    document.querySelectorAll('.card').forEach((card) => {
        if (card.dataset.trashed === 'true' || !card.dataset.reminder) return;
        const ts = new Date(card.dataset.reminder).getTime();
        if (Number.isNaN(ts)) return;
        items.push({
            key: `note-${card.dataset.id}-${ts}`,
            id: card.dataset.id,
            source: 'note',
            title: card.querySelector('.title')?.innerText || 'Untitled Note',
            reminder_at: card.dataset.reminder,
            ts,
        });
    });

    tasksList.forEach((task) => {
        if (task.status === 'completed' || !task.reminder_at) return;
        const ts = new Date(task.reminder_at).getTime();
        if (Number.isNaN(ts)) return;
        items.push({
            key: `task-${task.id}-${ts}`,
            id: task.id,
            source: 'task',
            title: task.title,
            reminder_at: task.reminder_at,
            ts,
        });
    });

    return items.sort((a, b) => a.ts - b.ts);
}

function renderUpcomingReminders() {
    const listEl = document.getElementById('upcomingRemindersList');
    const badgeEl = document.getElementById('reminderCountBadge');
    if (!listEl) return;

    const reminders = getAllActiveReminders();
    if (badgeEl) badgeEl.innerText = reminders.length;

    if (reminders.length === 0) {
        listEl.innerHTML = '<p class="reminder-empty">No upcoming reminders set.</p>';
        return;
    }

    const now = Date.now();
    listEl.innerHTML = '';

    reminders.slice(0, 8).forEach((rem) => {
        const isDue = rem.ts <= now;
        const div = document.createElement('div');
        div.className = `reminder-item ${isDue ? 'due-now' : ''}`;
        div.onclick = () => {
            if (rem.source === 'note') {
                openLinkedNote(rem.id);
            } else {
                switchWorkspace('tasks');
                openTaskModal(rem.id);
            }
        };

        div.innerHTML = `
            <div class="reminder-item-title">${rem.source === 'task' ? '☑' : '📝'} ${escapeHtml(rem.title)}</div>
            <div class="reminder-item-time">
                <span>${formatShortDateTime(rem.reminder_at)}</span>
                <span>${isDue ? 'Due now!' : rem.source.toUpperCase()}</span>
            </div>
        `;
        listEl.appendChild(div);
    });
}

function checkDueReminders() {
    const reminders = getAllActiveReminders();
    const now = Date.now();
    let fired = {};
    try {
        fired = JSON.parse(localStorage.getItem(FIRED_REMINDERS_KEY) || '{}');
    } catch {
        fired = {};
    }

    let changed = false;

    reminders.forEach((rem) => {
        // Trigger if due now (and within past 24 hours) and not fired yet
        if (rem.ts <= now && now - rem.ts < 24 * 60 * 60 * 1000 && !fired[rem.key]) {
            fired[rem.key] = true;
            changed = true;

            showToast(`⏰ Reminder: ${rem.title}`, 'info');

            if ('Notification' in window && Notification.permission === 'granted') {
                try {
                    new Notification('NoteX Reminder ⏰', {
                        body: `${rem.source === 'task' ? 'Task' : 'Note'}: ${rem.title}`,
                    });
                } catch {
                    // Ignore OS notification errors
                }
            }
        }
    });

    if (changed) {
        try {
            localStorage.setItem(FIRED_REMINDERS_KEY, JSON.stringify(fired));
        } catch {
            // Ignore storage errors
        }
        renderUpcomingReminders();
    }
}

// === TASK MANAGER & KANBAN BOARD ===
function setTaskViewMode(mode) {
    taskViewMode = mode;
    document.getElementById('taskViewKanbanBtn')?.classList.toggle('active', mode === 'kanban');
    document.getElementById('taskViewListBtn')?.classList.toggle('active', mode === 'list');
    document.getElementById('kanbanBoard').style.display = mode === 'kanban' ? 'grid' : 'none';
    document.getElementById('taskListView').style.display = mode === 'list' ? 'flex' : 'none';
    renderTasksWorkspace();
}

function getFilteredTasks() {
    const query = (document.getElementById('searchBox')?.value || '').trim().toLowerCase();
    const priorityFilter = document.getElementById('taskPriorityFilter')?.value || 'all';

    return tasksList.filter((t) => {
        const matchesQuery =
            !query ||
            (t.title || '').toLowerCase().includes(query) ||
            (t.linked_note_title || '').toLowerCase().includes(query) ||
            (t.priority || '').toLowerCase().includes(query);

        const matchesPriority = priorityFilter === 'all' || t.priority === priorityFilter;

        let matchesDate = true;
        if (selectedCalendarDate) {
            const dueKey = toLocalDateKey(t.due_date);
            const remKey = toLocalDateKey(t.reminder_at);
            matchesDate = dueKey === selectedCalendarDate || remKey === selectedCalendarDate;
        }

        return matchesQuery && matchesPriority && matchesDate;
    });
}

function buildTaskCardElement(task) {
    const card = document.createElement('div');
    card.className = `task-card ${task.status === 'completed' ? 'done-card' : ''}`;
    card.draggable = true;
    card.dataset.taskId = task.id;
    card.ondragstart = (e) => onKanbanDragStart(e, task.id);
    card.ondragend = onKanbanDragEnd;

    const now = Date.now();
    const isOverdue = task.due_date && task.status !== 'completed' && new Date(task.due_date).getTime() < now;

    const dueHtml = task.due_date
        ? `<span class="task-due ${isOverdue ? 'overdue' : ''}">📅 ${formatShortDateTime(task.due_date)}</span>`
        : '';
    const remHtml = task.reminder_at
        ? `<span class="task-due">⏰ ${formatShortDateTime(task.reminder_at)}</span>`
        : '';
    const linkHtml =
        task.note_id && task.linked_note_title
            ? `<button type="button" class="task-note-link" onclick="openLinkedNote(${task.note_id})">🔗 ${escapeHtml(task.linked_note_title)}</button>`
            : '';

    card.innerHTML = `
        <div class="task-card-top">
            <div class="task-card-title">${escapeHtml(task.title)}</div>
            <div style="display:flex; gap:4px; flex-shrink:0;">
                <button type="button" class="circle-action" title="Edit Task" onclick="openTaskModal(${task.id})">
                    <svg class="icon-svg-sm" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                </button>
                <button type="button" class="circle-action danger" title="Delete Task" onclick="requestDeleteTask(${task.id})">
                    <svg class="icon-svg-sm" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>
            </div>
        </div>
        <div class="task-card-meta">
            <span class="priority-badge p-${task.priority || 'medium'}">${task.priority || 'medium'}</span>
            ${dueHtml}
            ${remHtml}
        </div>
        ${linkHtml}
        <div class="task-card-actions">
            <span class="time">Move to:</span>
            <select class="task-status-select" onchange="updateTaskStatus(${task.id}, this.value)">
                <option value="todo" ${task.status === 'todo' ? 'selected' : ''}>To Do</option>
                <option value="in_progress" ${task.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
                <option value="completed" ${task.status === 'completed' ? 'selected' : ''}>Completed</option>
            </select>
        </div>
    `;
    return card;
}

function renderTasksWorkspace() {
    const todoBox = document.getElementById('kanbanTodo');
    const progBox = document.getElementById('kanbanProgress');
    const doneBox = document.getElementById('kanbanDone');
    const listBox = document.getElementById('taskListView');
    if (!todoBox || !progBox || !doneBox || !listBox) return;

    const filtered = getFilteredTasks();
    const totalAll = tasksList.length;
    const doneAll = tasksList.filter((t) => t.status === 'completed').length;
    const pct = totalAll > 0 ? Math.round((doneAll / totalAll) * 100) : 0;

    const pctEl = document.getElementById('taskOverallPercent');
    const fillEl = document.getElementById('taskOverallFill');
    if (pctEl) pctEl.innerText = `${pct}% (${doneAll}/${totalAll})`;
    if (fillEl) fillEl.style.width = `${pct}%`;

    todoBox.innerHTML = '';
    progBox.innerHTML = '';
    doneBox.innerHTML = '';
    listBox.innerHTML = '';

    let cTodo = 0;
    let cProg = 0;
    let cDone = 0;

    filtered.forEach((task) => {
        const cardEl = buildTaskCardElement(task);
        if (task.status === 'in_progress') {
            progBox.appendChild(cardEl);
            cProg++;
        } else if (task.status === 'completed') {
            doneBox.appendChild(cardEl);
            cDone++;
        } else {
            todoBox.appendChild(cardEl);
            cTodo++;
        }

        // List view row
        const row = document.createElement('div');
        row.className = 'task-list-row';
        const isDone = task.status === 'completed';
        row.innerHTML = `
            <div class="task-list-left">
                <input type="checkbox" ${isDone ? 'checked' : ''} onchange="updateTaskStatus(${task.id}, this.checked ? 'completed' : 'todo')" style="width:18px;height:18px;accent-color:var(--accent);cursor:pointer;">
                <div>
                    <div class="task-card-title" style="${isDone ? 'text-decoration:line-through;opacity:0.6;' : ''}">${escapeHtml(task.title)}</div>
                    <div class="task-card-meta" style="margin-top:5px;">
                        <span class="priority-badge p-${task.priority || 'medium'}">${task.priority || 'medium'}</span>
                        ${task.due_date ? `<span class="task-due">📅 ${formatShortDateTime(task.due_date)}</span>` : ''}
                        ${task.note_id && task.linked_note_title ? `<button type="button" class="task-note-link" onclick="openLinkedNote(${task.note_id})">🔗 ${escapeHtml(task.linked_note_title)}</button>` : ''}
                    </div>
                </div>
            </div>
            <div class="task-list-right">
                <select class="task-status-select" onchange="updateTaskStatus(${task.id}, this.value)">
                    <option value="todo" ${task.status === 'todo' ? 'selected' : ''}>To Do</option>
                    <option value="in_progress" ${task.status === 'in_progress' ? 'selected' : ''}>In Progress</option>
                    <option value="completed" ${task.status === 'completed' ? 'selected' : ''}>Completed</option>
                </select>
                <button type="button" class="circle-action" onclick="openTaskModal(${task.id})" title="Edit">
                    <svg class="icon-svg-sm" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                </button>
                <button type="button" class="circle-action danger" onclick="requestDeleteTask(${task.id})" title="Delete">
                    <svg class="icon-svg-sm" viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/></svg>
                </button>
            </div>
        `;
        listBox.appendChild(row);
    });

    if (filtered.length === 0) {
        listBox.innerHTML = `<div class="empty-state"><h3>No tasks found</h3><p>Add a task with priority, due date, and reminder to organize your work.</p><button type="button" class="btn-primary" onclick="openTaskModal()">+ Add Task</button></div>`;
    }

    document.getElementById('kanbanCountTodo').innerText = cTodo;
    document.getElementById('kanbanCountProgress').innerText = cProg;
    document.getElementById('kanbanCountDone').innerText = cDone;
}

// KANBAN DRAG & DROP
function onKanbanDragStart(event, taskId) {
    draggedTaskId = taskId;
    event.dataTransfer.setData('text/plain', String(taskId));
    event.currentTarget.classList.add('dragging');
}

function onKanbanDragEnd(event) {
    event.currentTarget.classList.remove('dragging');
    document.querySelectorAll('.kanban-col.drag-over').forEach((c) => c.classList.remove('drag-over'));
}

function onKanbanDragOver(event) {
    event.preventDefault();
    event.currentTarget.classList.add('drag-over');
}

function onKanbanDragLeave(event) {
    event.currentTarget.classList.remove('drag-over');
}

function onKanbanDrop(event, targetStatus) {
    event.preventDefault();
    event.currentTarget.classList.remove('drag-over');
    const id = draggedTaskId || parseInt(event.dataTransfer.getData('text/plain'), 10);
    if (id) {
        updateTaskStatus(id, targetStatus);
    }
    draggedTaskId = null;
}

function openTaskModal(taskId = null) {
    editTaskId = taskId;
    const form = document.getElementById('taskForm');
    if (!form) return;
    form.reset();

    if (taskId) {
        const task = tasksList.find((t) => String(t.id) === String(taskId));
        if (!task) return;
        document.getElementById('taskModalTitle').innerText = 'Edit Task';
        document.getElementById('taskTitleInput').value = task.title || '';
        document.getElementById('taskStatusInput').value = task.status || 'todo';
        document.getElementById('taskPriorityInput').value = task.priority || 'medium';
        document.getElementById('taskDueInput').value = toLocalDatetimeValue(task.due_date);
        document.getElementById('taskReminderInput').value = toLocalDatetimeValue(task.reminder_at);
        document.getElementById('taskNoteLinkInput').value = task.note_id || '';
    } else {
        document.getElementById('taskModalTitle').innerText = 'New Task';
        document.getElementById('taskStatusInput').value = 'todo';
        document.getElementById('taskPriorityInput').value = 'medium';
    }

    document.getElementById('taskModal').classList.add('open');
    setTimeout(() => document.getElementById('taskTitleInput')?.focus(), 70);
}

function closeTaskModal() {
    document.getElementById('taskModal')?.classList.remove('open');
    editTaskId = null;
}

async function saveTask(e) {
    e.preventDefault();
    const title = document.getElementById('taskTitleInput').value.trim();
    if (!title) return showToast('Enter a task title.', 'error');

    const payload = {
        title,
        status: document.getElementById('taskStatusInput').value,
        priority: document.getElementById('taskPriorityInput').value,
        due_date: document.getElementById('taskDueInput').value || null,
        reminder_at: document.getElementById('taskReminderInput').value || null,
        note_id: document.getElementById('taskNoteLinkInput').value || null,
    };

    const btn = document.getElementById('taskSaveBtn');
    btn.disabled = true;
    btn.innerText = 'Saving...';

    try {
        const url = editTaskId ? `/api/tasks/${editTaskId}` : '/api/tasks';
        const method = editTaskId ? 'PUT' : 'POST';

        const res = await fetch(url, {
            method,
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });

        if (res.ok) {
            const saved = await res.json();
            if (editTaskId) {
                tasksList = tasksList.map((t) => (String(t.id) === String(editTaskId) ? saved : t));
            } else {
                tasksList.unshift(saved);
            }
            closeTaskModal();
            recalculateStats();
            renderTasksWorkspace();
            renderUpcomingReminders();
            renderCalendar();
            showToast(editTaskId ? 'Task updated!' : 'Task created!', 'success');
        } else {
            const err = await res.json();
            showToast(err.error || 'Could not save task.', 'error');
        }
    } catch {
        showToast('Network error saving task.', 'error');
    } finally {
        btn.disabled = false;
        btn.innerText = 'Save Task';
    }
}

async function updateTaskStatus(taskId, newStatus) {
    const task = tasksList.find((t) => String(t.id) === String(taskId));
    if (!task || task.status === newStatus) return;

    const oldStatus = task.status;
    task.status = newStatus;
    recalculateStats();
    renderTasksWorkspace();
    renderUpcomingReminders();

    try {
        const res = await fetch(`/api/tasks/${taskId}/status`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: newStatus }),
        });
        if (!res.ok) throw new Error();
        if (newStatus === 'completed') showToast('Task completed! 🎉', 'success');
    } catch {
        task.status = oldStatus;
        recalculateStats();
        renderTasksWorkspace();
        showToast('Failed to update task status.', 'error');
    }
}

function requestDeleteTask(taskId) {
    const task = tasksList.find((t) => String(t.id) === String(taskId));
    openConfirm(
        'Delete Task?',
        `Delete "${task ? task.title : 'this task'}" permanently?`,
        async () => {
            const res = await fetch(`/api/tasks/${taskId}`, { method: 'DELETE' });
            if (res.ok) {
                tasksList = tasksList.filter((t) => String(t.id) !== String(taskId));
                recalculateStats();
                renderTasksWorkspace();
                renderUpcomingReminders();
                renderCalendar();
                showToast('Task deleted', 'info');
            } else {
                showToast('Failed to delete task', 'error');
            }
        },
        'Delete'
    );
}

function openLinkedNote(noteId) {
    const card = document.querySelector(`.card[data-id="${noteId}"]`);
    if (!card) {
        showToast('Linked note not found.', 'error');
        return;
    }
    switchWorkspace('notes');
    openNoteView(card, { target: card });
}

// === EDITABLE FOCUS TIMER ===
let customDurationMin = parseInt(localStorage.getItem('notex_timer_min'), 10);
if (isNaN(customDurationMin) || customDurationMin < 1 || customDurationMin > 180) {
    customDurationMin = 25;
}
let timeLeft = customDurationMin * 60;
let timerId = null;

function updateTimerUI() {
    const disp = document.getElementById('timerDisplay');
    const inp = document.getElementById('customMinutes');
    const btn = document.getElementById('timerBtn');
    if (!disp) return;

    const m = String(Math.floor(timeLeft / 60)).padStart(2, '0');
    const s = String(timeLeft % 60).padStart(2, '0');
    disp.innerText = `${m}:${s}`;

    if (inp && document.activeElement !== inp && !timerId) {
        inp.value = customDurationMin;
    }
    if (btn) {
        btn.innerText = timerId ? '⏸ Pause' : '▶ Start';
    }
}
updateTimerUI();

function setCustomTimer() {
    const inp = document.getElementById('customMinutes');
    if (!inp) return;
    let val = parseInt(inp.value, 10);
    if (isNaN(val) || val < 1) val = 1;
    if (val > 180) val = 180;
    inp.value = val;
    customDurationMin = val;
    localStorage.setItem('notex_timer_min', String(val));
    resetTimer();
    showToast(`Focus timer set to ${val} min`, 'info');
}

function toggleTimer() {
    if (timerId) {
        clearInterval(timerId);
        timerId = null;
        updateTimerUI();
    } else {
        timerId = setInterval(() => {
            if (timeLeft > 0) {
                timeLeft--;
                updateTimerUI();
            } else {
                clearInterval(timerId);
                timerId = null;
                updateTimerUI();
                showToast('Focus session complete! Great work.', 'success');
            }
        }, 1000);
        updateTimerUI();
    }
}

function resetTimer() {
    if (timerId) {
        clearInterval(timerId);
        timerId = null;
    }
    timeLeft = customDurationMin * 60;
    updateTimerUI();
}

// === SCRATCHPAD (600ms Debounced Auto-Save) ===
const scratchpad = document.getElementById('scratchpad');
let scratchTimeout = null;
if (scratchpad) {
    scratchpad.addEventListener('input', () => {
        const statusEl = document.getElementById('scratchStatus');
        statusEl.innerText = 'Saving...';
        clearTimeout(scratchTimeout);
        scratchTimeout = setTimeout(async () => {
            try {
                const res = await fetch('/api/scratchpad', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ content: scratchpad.value }),
                });
                statusEl.innerText = res.ok ? 'Synced' : 'Retry';
            } catch {
                statusEl.innerText = 'Offline';
            }
        }, 600);
    });
}

// === IMAGE PREVIEW & TOUCH-READY SKETCH CANVAS ===
function previewImage(event) {
    const file = event.target.files[0];
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
        showToast('Image must be under 5MB.', 'error');
        event.target.value = '';
        return;
    }
    const reader = new FileReader();
    reader.onload = function (e) {
        document.getElementById('imgPreview').src = e.target.result;
        document.getElementById('imgPreviewBox').style.display = 'flex';
    };
    reader.readAsDataURL(file);
}

function removeImage() {
    existingImageUrl = '';
    const inp = document.getElementById('imageInput');
    if (inp) inp.value = '';
    const box = document.getElementById('imgPreviewBox');
    if (box) box.style.display = 'none';
}

const canvas = document.getElementById('drawCanvas');
const ctx = canvas ? canvas.getContext('2d') : null;
let drawing = false;

if (canvas) {
    function getPos(e) {
        const rect = canvas.getBoundingClientRect();
        const clientX = e.touches ? e.touches[0].clientX : e.clientX;
        const clientY = e.touches ? e.touches[0].clientY : e.clientY;
        return {
            x: (clientX - rect.left) * (canvas.width / rect.width),
            y: (clientY - rect.top) * (canvas.height / rect.height),
        };
    }

    const startDraw = (e) => {
        drawing = true;
        hasDrawn = true;
        const pos = getPos(e);
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y);
    };

    const moveDraw = (e) => {
        if (!drawing) return;
        const pos = getPos(e);
        ctx.lineWidth = 3;
        ctx.lineCap = 'round';
        ctx.strokeStyle = document.getElementById('penColor').value;
        ctx.lineTo(pos.x, pos.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(pos.x, pos.y);
    };

    const endDraw = () => {
        drawing = false;
        if (ctx) ctx.beginPath();
    };

    canvas.addEventListener('mousedown', startDraw);
    canvas.addEventListener('mousemove', moveDraw);
    window.addEventListener('mouseup', endDraw);

    canvas.addEventListener('touchstart', (e) => { e.preventDefault(); startDraw(e); }, { passive: false });
    canvas.addEventListener('touchmove', (e) => { e.preventDefault(); moveDraw(e); }, { passive: false });
    window.addEventListener('touchend', endDraw);
}

function toggleCanvas() {
    const box = document.getElementById('drawBox');
    box.style.display = box.style.display === 'none' ? 'block' : 'none';
}

function clearCanvas() {
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    hasDrawn = false;
    existingDrawingData = '';
}

// === HTML <-> MARKDOWN & SANITIZE HELPERS ===
function sanitizeHtml(html) {
    if (typeof DOMPurify !== 'undefined') {
        return DOMPurify.sanitize(html || '');
    }
    return html || '';
}

function normalizeToHtml(raw) {
    const text = (raw || '').trim();
    if (!text) return '';
    if (/<[a-z][\s\S]*>/i.test(text)) {
        return sanitizeHtml(text);
    }
    return text
        .split('\n')
        .map((line) => `<p>${escapeHtml(line) || '<br>'}</p>`)
        .join('');
}

function htmlToPlainText(html) {
    const div = document.createElement('div');
    div.innerHTML = html || '';
    return (div.textContent || div.innerText || '').trim();
}

function htmlToMarkdown(html) {
    const container = document.createElement('div');
    container.innerHTML = sanitizeHtml(html);

    function walk(node) {
        if (node.nodeType === 3) return node.textContent;
        if (node.nodeType !== 1) return '';

        const tag = node.tagName.toLowerCase();
        const children = Array.from(node.childNodes).map(walk).join('');

        if (tag === 'h1') return `# ${children.trim()}\n\n`;
        if (tag === 'h2') return `## ${children.trim()}\n\n`;
        if (tag === 'h3') return `### ${children.trim()}\n\n`;
        if (tag === 'strong' || tag === 'b') return `**${children}**`;
        if (tag === 'em' || tag === 'i') return `*${children}*`;
        if (tag === 'u') return `<u>${children}</u>`;
        if (tag === 's' || tag === 'del') return `~~${children}~~`;
        if (tag === 'code') return node.parentElement?.tagName.toLowerCase() === 'pre' ? children : `\`${children}\``;
        if (tag === 'pre') return `\`\`\`\n${node.textContent.trim()}\n\`\`\`\n\n`;
        if (tag === 'blockquote') return `> ${children.trim()}\n\n`;
        if (tag === 'br') return '\n';
        if (tag === 'ul') return Array.from(node.children).map((li) => `- ${walk(li).trim()}`).join('\n') + '\n\n';
        if (tag === 'ol') return Array.from(node.children).map((li, idx) => `${idx + 1}. ${walk(li).trim()}`).join('\n') + '\n\n';
        if (tag === 'table') {
            const rows = Array.from(node.querySelectorAll('tr'));
            if (!rows.length) return '';
            const lines = rows.map((tr, rIdx) => {
                const cells = Array.from(tr.children).map((c) => c.textContent.trim() || ' ');
                const rowStr = `| ${cells.join(' | ')} |`;
                if (rIdx === 0) return `${rowStr}\n| ${cells.map(() => '---').join(' | ')} |`;
                return rowStr;
            });
            return lines.join('\n') + '\n\n';
        }
        if (tag === 'p' || tag === 'div') {
            if (node.classList?.contains('ql-code-block-container')) {
                return `\`\`\`\n${node.textContent.trim()}\n\`\`\`\n\n`;
            }
            return children.trim() ? `${children.trim()}\n\n` : '';
        }
        return children;
    }

    return walk(container).replace(/\n{3,}/g, '\n\n').trim();
}

function getEditorHtmlContent() {
    if (editorMode === 'markdown') {
        const md = document.getElementById('markdownInput')?.value || '';
        if (!md.trim()) return '';
        const parsed = typeof marked !== 'undefined' ? marked.parse(md) : normalizeToHtml(md);
        return sanitizeHtml(parsed);
    }
    if (quill) {
        const html = quill.getSemanticHTML ? quill.getSemanticHTML() : quill.root.innerHTML;
        const plain = htmlToPlainText(html);
        if (!plain && !/<table|<img/i.test(html)) return '';
        return sanitizeHtml(html);
    }
    return '';
}

function setEditorHtmlContent(rawContent) {
    isLoadingEditor = true;
    const html = normalizeToHtml(rawContent);
    if (quill) {
        quill.setContents([]);
        if (html) quill.clipboard.dangerouslyPasteHTML(html);
        quill.history.clear();
    }
    const mdInput = document.getElementById('markdownInput');
    if (mdInput) mdInput.value = htmlToMarkdown(html);
    isLoadingEditor = false;
    updateEditorMetrics();
}

function switchEditorMode(mode) {
    if (editorMode === mode) return;
    const toolbar = document.getElementById('quillToolbar');
    const qEl = document.getElementById('quillEditor');
    const mdEl = document.getElementById('markdownInput');

    if (mode === 'markdown') {
        mdEl.value = htmlToMarkdown(getEditorHtmlContent());
        toolbar.style.display = 'none';
        qEl.style.display = 'none';
        mdEl.style.display = 'block';
    } else {
        const mdVal = mdEl.value || '';
        const html = typeof marked !== 'undefined' ? sanitizeHtml(marked.parse(mdVal)) : normalizeToHtml(mdVal);
        isLoadingEditor = true;
        if (quill) {
            quill.setContents([]);
            if (html) quill.clipboard.dangerouslyPasteHTML(html);
        }
        isLoadingEditor = false;
        toolbar.style.display = 'block';
        qEl.style.display = 'block';
        mdEl.style.display = 'none';
    }

    editorMode = mode;
    document.getElementById('modeRichBtn')?.classList.toggle('active', mode === 'rich');
    document.getElementById('modeMdBtn')?.classList.toggle('active', mode === 'markdown');
    updateEditorMetrics();
}

function onMarkdownInput() {
    updateEditorMetrics();
    scheduleAutosave();
}

function editorUndo() {
    if (editorMode === 'markdown') {
        document.getElementById('markdownInput')?.focus();
        document.execCommand('undo');
    } else if (quill) {
        quill.history.undo();
    }
}

function editorRedo() {
    if (editorMode === 'markdown') {
        document.getElementById('markdownInput')?.focus();
        document.execCommand('redo');
    } else if (quill) {
        quill.history.redo();
    }
}

function insertEditorTable() {
    if (editorMode === 'markdown') {
        const mdEl = document.getElementById('markdownInput');
        if (!mdEl) return;
        const snippet = '\n| Column 1 | Column 2 | Column 3 |\n| --- | --- | --- |\n| Value 1 | Value 2 | Value 3 |\n| Value 4 | Value 5 | Value 6 |\n';
        const pos = mdEl.selectionStart || mdEl.value.length;
        mdEl.value = mdEl.value.slice(0, pos) + snippet + mdEl.value.slice(pos);
        mdEl.focus();
        onMarkdownInput();
        return;
    }

    if (quill) {
        quill.focus();
        const tableMod = quill.getModule('table');
        if (tableMod) {
            tableMod.insertTable(3, 3);
            updateEditorMetrics();
            scheduleAutosave();
        } else {
            showToast('Switch to Markdown mode to insert custom tables.', 'info');
        }
    }
}

// === WORD COUNT & READING TIME ===
function computeReadingMetrics(text) {
    const words = (text || '').trim().split(/\s+/).filter(Boolean).length;
    const mins = words === 0 ? 0 : Math.max(1, Math.ceil(words / 200));
    return { words, mins };
}

function updateEditorMetrics() {
    const el = document.getElementById('editorMetrics');
    if (!el) return;
    const plain =
        editorMode === 'markdown'
            ? document.getElementById('markdownInput')?.value || ''
            : htmlToPlainText(quill ? quill.root.innerHTML : '');
    const { words, mins } = computeReadingMetrics(plain);
    el.innerText = `${words} ${words === 1 ? 'word' : 'words'} • ${mins} min read`;
}

// === AUTOSAVE + LOCAL FAILURE RECOVERY ===
function setAutosaveBadge(text, state = '') {
    const badge = document.getElementById('autosaveStatus');
    if (!badge) return;
    badge.innerText = text;
    badge.className = `autosave-pill ${state}`.trim();
}

function collectEditorChecklist() {
    const list = [];
    document.querySelectorAll('.check-input-row').forEach((r) => {
        const text = r.querySelector('.check-item-input').value.trim();
        const done = r.querySelector('.check-item-done').checked;
        if (text) list.push({ text, done });
    });
    return list;
}

function saveLocalDraftBackup() {
    const draft = {
        targetId: editTargetId || 'new',
        noteType: document.getElementById('noteType')?.value || 'text',
        title: document.getElementById('titleInput')?.value || '',
        category: document.getElementById('catInput')?.value || 'Work',
        font: document.getElementById('fontInput')?.value || 'Plus Jakarta Sans',
        tags: document.getElementById('tagsInput')?.value || '',
        reminder: document.getElementById('noteReminderInput')?.value || '',
        color: selectedCardColor,
        textColor: selectedTextColor,
        content: getEditorHtmlContent(),
        checklist: collectEditorChecklist(),
        savedAt: Date.now(),
    };
    try {
        localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(draft));
    } catch {
        // Ignore storage quota issues
    }
    return draft;
}

function clearLocalDraftBackup() {
    localStorage.removeItem(DRAFT_STORAGE_KEY);
    pendingRecoveredDraft = null;
    const banner = document.getElementById('recoveryBanner');
    if (banner) banner.style.display = 'none';
}

function checkDraftRecovery(expectedTargetId) {
    const banner = document.getElementById('recoveryBanner');
    if (!banner) return;
    banner.style.display = 'none';
    pendingRecoveredDraft = null;

    try {
        const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
        if (!raw) return;
        const draft = JSON.parse(raw);
        if (!draft || draft.targetId !== (expectedTargetId || 'new')) return;
        if (!draft.title && !draft.content && (!draft.checklist || draft.checklist.length === 0)) return;

        pendingRecoveredDraft = draft;
        banner.style.display = 'flex';
    } catch {
        clearLocalDraftBackup();
    }
}

function applyRecoveredDraft() {
    if (!pendingRecoveredDraft) return;
    const d = pendingRecoveredDraft;
    document.getElementById('titleInput').value = d.title || '';
    document.getElementById('catInput').value = d.category || 'Work';
    document.getElementById('fontInput').value = d.font || 'Plus Jakarta Sans';
    document.getElementById('tagsInput').value = d.tags || '';
    document.getElementById('noteReminderInput').value = d.reminder || '';
    changeEditorFont(d.font || 'Plus Jakarta Sans');
    pickColor(d.color || '#ffffff');
    pickTextColor(d.textColor || '');

    if (d.noteType === 'checklist') {
        document.getElementById('checklistItemsContainer').innerHTML = '';
        (d.checklist || []).forEach((item) => addChecklistItem(item.text, item.done));
        if (!d.checklist || d.checklist.length === 0) addChecklistItem();
    } else {
        setEditorHtmlContent(d.content || '');
    }

    document.getElementById('recoveryBanner').style.display = 'none';
    showToast('Draft restored!', 'success');
}

function dismissRecoveredDraft() {
    clearLocalDraftBackup();
    showToast('Saved draft discarded', 'info');
}

function syncAutosavedCardDom(draft) {
    const card = document.querySelector(`.card[data-id="${editTargetId}"]`);
    if (!card) return;

    const titleEl = card.querySelector('.title');
    if (titleEl) titleEl.innerText = draft.title;
    card.dataset.title = draft.title.toLowerCase();
    card.dataset.cat = draft.category;
    card.dataset.font = draft.font;
    card.dataset.bg = draft.color;
    card.dataset.txt = draft.textColor;
    card.dataset.reminder = draft.reminder ? new Date(draft.reminder).toISOString() : '';
    card.dataset.updated = String(Date.now());

    const tagEl = card.querySelector('.card-bottom .tag');
    if (tagEl) tagEl.innerText = draft.category;

    const rawBox = card.querySelector('.note-raw-content');
    if (rawBox) rawBox.value = draft.content;

    const previewEl = card.querySelector('.text');
    if (previewEl) previewEl.innerText = htmlToPlainText(draft.content);

    renderUpcomingReminders();
    renderCalendar();
}

function scheduleAutosave() {
    if (isLoadingEditor) return;
    const draft = saveLocalDraftBackup();

    if (!editTargetId) {
        setAutosaveBadge('Draft saved locally', 'saved');
        return;
    }

    setAutosaveBadge('Saving...', 'saving');
    clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(async () => {
        if (!draft.title.trim()) {
            setAutosaveBadge('Add title to sync', 'error');
            return;
        }
        try {
            const res = await fetch(`/api/notes/${editTargetId}/autosave`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    title: draft.title,
                    category: draft.category,
                    content: draft.content,
                    checklist: draft.checklist,
                    tags: draft.tags,
                    reminder_at: draft.reminder || null,
                    color: draft.color,
                    text_color: draft.textColor,
                    font_style: draft.font,
                }),
            });

            if (res.ok) {
                clearLocalDraftBackup();
                syncAutosavedCardDom(draft);
                setAutosaveBadge('Saved ✓', 'saved');
            } else {
                setAutosaveBadge('Sync failed (local backup kept)', 'error');
            }
        } catch {
            setAutosaveBadge('Offline (backup saved)', 'error');
        }
    }, 1500);
}

// === FONT & COLOR STUDIO ===
function changeEditorFont(fontName) {
    const cleanFont = fontName || 'Plus Jakarta Sans';
    const fontCss = `'${cleanFont}', sans-serif`;
    const titleEl = document.getElementById('titleInput');
    const selectEl = document.getElementById('fontInput');
    const qEl = document.querySelector('#quillEditor .ql-editor');

    if (titleEl) titleEl.style.fontFamily = fontCss;
    if (selectEl) selectEl.style.fontFamily = fontCss;
    if (qEl) qEl.style.fontFamily = fontCss;

    document.querySelectorAll('.check-item-input').forEach((inp) => {
        inp.style.fontFamily = fontCss;
    });
}

function pickColor(colorCode) {
    selectedCardColor = colorCode || '#ffffff';
    const picker = document.getElementById('customBgColor');
    if (picker && selectedCardColor.startsWith('#')) picker.value = selectedCardColor;
    applyEditorPreviewColor();
}

function pickTextColor(colorCode) {
    selectedTextColor = colorCode || '';
    const picker = document.getElementById('customTextColor');
    if (picker && selectedTextColor.startsWith('#')) picker.value = selectedTextColor;
    const activeTxt = selectedTextColor || 'var(--text)';
    const titleEl = document.getElementById('titleInput');
    const qEl = document.querySelector('#quillEditor .ql-editor');
    if (titleEl) titleEl.style.color = activeTxt;
    if (qEl) qEl.style.color = activeTxt;

    document.querySelectorAll('.check-item-input').forEach((inp) => {
        inp.style.color = activeTxt;
    });
}

function resetNoteColors() {
    pickColor('#ffffff');
    pickTextColor('');
    const txtPicker = document.getElementById('customTextColor');
    if (txtPicker) txtPicker.value = document.body.classList.contains('dark') ? '#f8fafc' : '#0f172a';
}

function applyEditorPreviewColor() {
    const modalBox = document.getElementById('editorModalBox');
    if (!modalBox) return;
    const isDark = document.body.classList.contains('dark');

    if (selectedCardColor === '#ffffff' || selectedCardColor === 'white') {
        modalBox.style.background = isDark ? '#0f172a' : '#ffffff';
    } else if (isDark) {
        modalBox.style.background = `linear-gradient(145deg, color-mix(in srgb, ${selectedCardColor} 45%, #0f172a), #0f172a)`;
    } else {
        modalBox.style.background = selectedCardColor;
    }
}

// === DROPDOWN & NOTE EDITOR MODAL ===
function toggleDropdown(e) {
    e.stopPropagation();
    document.getElementById('noteMenu')?.classList.toggle('show');
}
window.addEventListener('click', () => {
    document.getElementById('noteMenu')?.classList.remove('show');
});

function addChecklistItem(val = '', done = false) {
    const container = document.getElementById('checklistItemsContainer');
    const div = document.createElement('div');
    div.className = 'check-input-row';

    const currentFont = document.getElementById('fontInput')?.value || 'Plus Jakarta Sans';
    const activeTxt = selectedTextColor || 'var(--text)';

    const check = document.createElement('input');
    check.type = 'checkbox';
    check.className = 'check-item-done';
    check.checked = Boolean(done);
    check.onchange = () => scheduleAutosave();

    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = 'Write task...';
    input.className = 'check-item-input';
    input.value = val;
    input.style.fontFamily = `'${currentFont}', sans-serif`;
    input.style.color = activeTxt;
    input.oninput = () => scheduleAutosave();

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'remove-task-btn';
    removeBtn.innerText = '✕';
    removeBtn.onclick = () => {
        div.remove();
        scheduleAutosave();
    };

    div.append(check, input, removeBtn);
    container.appendChild(div);
}

function showFormError(msg) {
    const errBox = document.getElementById('formError');
    if (!errBox) return;
    errBox.innerText = msg;
    errBox.style.display = msg ? 'block' : 'none';
}

function openPopup(type = 'text') {
    editTargetId = null;
    clearTimeout(autosaveTimer);
    document.getElementById('noteForm').reset();
    showFormError('');
    removeImage();
    clearCanvas();

    if (editorMode !== 'rich') switchEditorMode('rich');
    setEditorHtmlContent('');
    setAutosaveBadge('Ready');

    document.getElementById('fontInput').value = 'Plus Jakarta Sans';
    document.getElementById('tagsInput').value = '';
    document.getElementById('noteReminderInput').value = '';
    changeEditorFont('Plus Jakarta Sans');
    resetNoteColors();

    document.getElementById('drawBox').style.display = 'none';
    document.getElementById('noteType').value = type;
    document.getElementById('popupTitle').innerText = type === 'checklist' ? 'New Checklist' : 'New Rich Note';

    if (type === 'checklist') {
        document.getElementById('richEditorWrap').style.display = 'none';
        document.getElementById('checklistArea').style.display = 'block';
        document.getElementById('checklistItemsContainer').innerHTML = '';
        addChecklistItem();
    } else {
        document.getElementById('richEditorWrap').style.display = 'flex';
        document.getElementById('checklistArea').style.display = 'none';
    }

    checkDraftRecovery('new');
    document.getElementById('popup').classList.add('open');
    setTimeout(() => document.getElementById('titleInput')?.focus(), 80);
}

function closePopup() {
    clearTimeout(autosaveTimer);
    document.getElementById('popup')?.classList.remove('open');
}

async function saveNote(e) {
    e.preventDefault();
    clearTimeout(autosaveTimer);
    showFormError('');

    const title = document.getElementById('titleInput').value.trim();
    const noteType = document.getElementById('noteType').value;
    const content = noteType === 'text' ? getEditorHtmlContent() : '';
    const tags = document.getElementById('tagsInput').value.trim();
    const reminderAt = document.getElementById('noteReminderInput').value || '';
    const fileInput = document.getElementById('imageInput');
    const hasImage = (fileInput && fileInput.files[0]) || existingImageUrl;
    const finalDrawing = hasDrawn ? canvas.toDataURL() : existingDrawingData;

    if (!title) return showFormError('Please enter a note title.');

    const checklist = noteType === 'checklist' ? collectEditorChecklist() : [];
    if (noteType === 'checklist' && checklist.length === 0) {
        return showFormError('Please add at least one task.');
    }
    if (noteType === 'text' && !content && !hasImage && !finalDrawing) {
        return showFormError('Note content cannot be empty.');
    }

    const saveBtn = document.getElementById('saveBtn');
    saveBtn.disabled = true;
    saveBtn.innerText = 'Saving...';
    setAutosaveBadge('Saving...', 'saving');

    try {
        const formData = new FormData();
        formData.append('title', title);
        formData.append('category', document.getElementById('catInput').value);
        formData.append('font_style', document.getElementById('fontInput').value || 'Plus Jakarta Sans');
        formData.append('note_type', noteType);
        formData.append('tags', tags);
        formData.append('reminder_at', reminderAt);
        formData.append('color', selectedCardColor);
        formData.append('text_color', selectedTextColor);
        formData.append('content', content);
        formData.append('existing_image', existingImageUrl);
        formData.append('drawing_data', finalDrawing);

        if (fileInput.files[0]) formData.append('image', fileInput.files[0]);
        if (noteType === 'checklist') formData.append('checklist', JSON.stringify(checklist));

        const url = editTargetId ? `/api/notes/${editTargetId}` : '/api/notes';
        const method = editTargetId ? 'PUT' : 'POST';

        const res = await fetch(url, { method, body: formData });
        if (res.ok) {
            clearLocalDraftBackup();
            setAutosaveBadge('Saved ✓', 'saved');
            showToast(editTargetId ? 'Note updated!' : 'Note created!', 'success');
            setTimeout(() => window.location.reload(), 220);
        } else {
            const data = await res.json();
            saveLocalDraftBackup();
            setAutosaveBadge('Save failed', 'error');
            showFormError(data.error || 'Failed to save note.');
        }
    } catch {
        saveLocalDraftBackup();
        setAutosaveBadge('Offline — draft kept', 'error');
        showFormError('Network error. Your draft is safely backed up locally.');
    } finally {
        saveBtn.disabled = false;
        saveBtn.innerText = 'Save Note (Ctrl + S)';
    }
}

function editNote(btn) {
    const card = btn.closest('.card');
    editTargetId = card.dataset.id;
    clearTimeout(autosaveTimer);

    const type = card.dataset.type || 'text';
    const font = card.dataset.font || 'Plus Jakarta Sans';
    const bg = card.dataset.bg || '#ffffff';
    const txt = card.dataset.txt || '';
    const tags = card.dataset.tags || '';
    const reminder = card.dataset.reminder || '';

    showFormError('');
    if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    hasDrawn = false;
    existingDrawingData = card.dataset.draw || '';
    document.getElementById('drawBox').style.display = 'none';

    if (editorMode !== 'rich') switchEditorMode('rich');
    setAutosaveBadge('Synced', 'saved');

    document.getElementById('popupTitle').innerText = 'Edit Note';
    document.getElementById('noteType').value = type;
    document.getElementById('titleInput').value = card.querySelector('.title').innerText;
    document.getElementById('catInput').value = card.dataset.cat;
    document.getElementById('fontInput').value = font;
    document.getElementById('tagsInput').value = tags;
    document.getElementById('noteReminderInput').value = toLocalDatetimeValue(reminder);
    changeEditorFont(font);

    pickColor(bg);
    pickTextColor(txt);

    existingImageUrl = card.dataset.img || '';
    if (existingImageUrl) {
        document.getElementById('imgPreview').src = existingImageUrl;
        document.getElementById('imgPreviewBox').style.display = 'flex';
    } else {
        removeImage();
    }

    if (type === 'checklist') {
        document.getElementById('richEditorWrap').style.display = 'none';
        document.getElementById('checklistArea').style.display = 'block';
        document.getElementById('checklistItemsContainer').innerHTML = '';
        card.querySelectorAll('.todo-list label').forEach((lbl) => {
            const done = lbl.querySelector('input').checked;
            const text = lbl.querySelector('.task-text').innerText;
            addChecklistItem(text, done);
        });
    } else {
        document.getElementById('richEditorWrap').style.display = 'flex';
        document.getElementById('checklistArea').style.display = 'none';
        const rawContent = card.querySelector('.note-raw-content')?.value || card.querySelector('.text')?.innerText || '';
        setEditorHtmlContent(rawContent);
    }

    checkDraftRecovery(editTargetId);
    document.getElementById('popup').classList.add('open');
}

// === NOTE LIFECYCLE ACTIONS ===
async function toggleFavorite(btn) {
    const card = btn.closest('.card');
    const nextFav = card.dataset.fav !== 'true';
    const res = await fetch(`/api/notes/${card.dataset.id}/favorite`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_favorite: nextFav }),
    });
    if (res.ok) {
        card.dataset.fav = String(nextFav);
        btn.classList.toggle('active', nextFav);
        recalculateStats();
        applyFilters();
        showToast(nextFav ? 'Added to Favorites ★' : 'Removed from Favorites', 'info');
    }
}

async function pinNote(btn) {
    const card = btn.closest('.card');
    const newPinned = card.dataset.pin !== 'true';
    const res = await fetch(`/api/notes/${card.dataset.id}/pin`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinned: newPinned }),
    });
    if (res.ok) {
        card.dataset.pin = String(newPinned);
        btn.classList.toggle('active', newPinned);
        recalculateStats();
        applyFilters();
        showToast(newPinned ? 'Note pinned to top' : 'Note unpinned', 'info');
    }
}

async function duplicateNote(btn) {
    const card = btn.closest('.card');
    const res = await fetch(`/api/notes/${card.dataset.id}/duplicate`, { method: 'POST' });
    if (res.ok) {
        showToast('Note duplicated!', 'success');
        setTimeout(() => window.location.reload(), 240);
    } else {
        showToast('Could not duplicate note.', 'error');
    }
}

async function toggleArchive(btn) {
    const card = btn.closest('.card');
    const nextArchived = card.dataset.archived !== 'true';
    const res = await fetch(`/api/notes/${card.dataset.id}/archive`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_archived: nextArchived }),
    });
    if (res.ok) {
        card.dataset.archived = String(nextArchived);
        card.dataset.trashed = 'false';
        if (nextArchived) {
            card.dataset.pin = 'false';
            card.querySelector('.pin-btn')?.classList.remove('active');
        }
        btn.title = nextArchived ? 'Unarchive' : 'Archive';
        recalculateStats();
        applyFilters();
        showToast(nextArchived ? 'Note archived' : 'Note moved back to workspace', 'info');
    }
}

async function moveToTrash(btn) {
    const card = btn.closest('.card');
    const res = await fetch(`/api/notes/${card.dataset.id}/trash`, { method: 'PATCH' });
    if (res.ok) {
        card.dataset.trashed = 'true';
        card.dataset.archived = 'false';
        card.dataset.pin = 'false';
        card.querySelector('.pin-btn')?.classList.remove('active');
        recalculateStats();
        applyFilters();
        renderUpcomingReminders();
        renderCalendar();
        showToast('Moved to Trash (restore anytime)', 'info');
    } else {
        showToast('Failed to move note to Trash', 'error');
    }
}

async function restoreNote(btn) {
    const card = btn.closest('.card');
    const res = await fetch(`/api/notes/${card.dataset.id}/restore`, { method: 'PATCH' });
    if (res.ok) {
        card.dataset.trashed = 'false';
        card.dataset.archived = 'false';
        recalculateStats();
        applyFilters();
        renderUpcomingReminders();
        renderCalendar();
        showToast('Note restored to workspace!', 'success');
    }
}

function requestPermanentDelete(btn) {
    const card = btn.closest('.card');
    const title = card.querySelector('.title')?.innerText || 'this note';
    openConfirm(
        'Delete Forever?',
        `Permanently delete "${title}"? This cannot be undone.`,
        async () => {
            const res = await fetch(`/api/notes/${card.dataset.id}`, { method: 'DELETE' });
            if (res.ok) {
                selectedNoteIds.delete(card.dataset.id);
                card.remove();
                recalculateStats();
                updateBulkBarUI();
                applyFilters();
                renderUpcomingReminders();
                renderCalendar();
                showToast('Note permanently deleted', 'info');
            } else {
                showToast('Failed to delete note', 'error');
            }
        },
        'Delete Forever'
    );
}

// === BULK SELECT & BULK ACTIONS ===
function toggleBulkMode(forceState) {
    bulkMode = typeof forceState === 'boolean' ? forceState : !bulkMode;
    document.body.classList.toggle('bulk-mode', bulkMode);
    document.getElementById('bulkToggleBtn')?.classList.toggle('active', bulkMode);

    if (!bulkMode) {
        selectedNoteIds.clear();
        document.querySelectorAll('.card.bulk-selected').forEach((c) => c.classList.remove('bulk-selected'));
        document.querySelectorAll('.bulk-check').forEach((cb) => (cb.checked = false));
    }
    updateBulkBarUI();
}

function toggleCardSelection(checkbox) {
    const card = checkbox.closest('.card');
    if (!card) return;
    const id = card.dataset.id;
    if (checkbox.checked) {
        selectedNoteIds.add(id);
        card.classList.add('bulk-selected');
    } else {
        selectedNoteIds.delete(id);
        card.classList.remove('bulk-selected');
    }
    updateBulkBarUI();
}

function selectAllVisible() {
    document.querySelectorAll('.card').forEach((card) => {
        if (card.style.display === 'none') return;
        const cb = card.querySelector('.bulk-check');
        if (cb) cb.checked = true;
        selectedNoteIds.add(card.dataset.id);
        card.classList.add('bulk-selected');
    });
    updateBulkBarUI();
}

function updateBulkBarUI() {
    const bar = document.getElementById('bulkBar');
    if (!bar) return;
    bar.style.display = bulkMode ? 'flex' : 'none';
    document.getElementById('bulkSelectedCount').innerText = selectedNoteIds.size;

    const isTrashView = currentCategory === 'trashed';
    const isArchiveView = currentCategory === 'archived';
    document.getElementById('bulkArchiveBtn').style.display = isTrashView || isArchiveView ? 'none' : 'inline-block';
    document.getElementById('bulkRestoreBtn').style.display = isTrashView || isArchiveView ? 'inline-block' : 'none';
    document.getElementById('bulkTrashBtn').style.display = isTrashView ? 'none' : 'inline-block';
    document.getElementById('bulkDeleteBtn').style.display = isTrashView ? 'inline-block' : 'none';
}

function runBulkAction(action) {
    const ids = Array.from(selectedNoteIds);
    if (ids.length === 0) {
        showToast('Select at least one note first.', 'error');
        return;
    }

    const execute = async () => {
        const res = await fetch('/api/notes/bulk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, ids }),
        });

        if (!res.ok) {
            showToast('Bulk action failed.', 'error');
            return;
        }

        ids.forEach((id) => {
            const card = document.querySelector(`.card[data-id="${id}"]`);
            if (!card) return;
            if (action === 'delete') {
                card.remove();
            } else if (action === 'trash') {
                card.dataset.trashed = 'true';
                card.dataset.archived = 'false';
                card.dataset.pin = 'false';
                card.querySelector('.pin-btn')?.classList.remove('active');
            } else if (action === 'archive') {
                card.dataset.archived = 'true';
                card.dataset.trashed = 'false';
                card.dataset.pin = 'false';
                card.querySelector('.pin-btn')?.classList.remove('active');
            } else if (action === 'restore') {
                card.dataset.trashed = 'false';
                card.dataset.archived = 'false';
            }
        });

        toggleBulkMode(false);
        recalculateStats();
        applyFilters();
        renderUpcomingReminders();
        renderCalendar();
        showToast(`Updated ${ids.length} ${ids.length === 1 ? 'note' : 'notes'}`, 'success');
    };

    if (action === 'delete') {
        openConfirm(
            'Delete Selected Notes Forever?',
            `Permanently delete ${ids.length} selected notes? This cannot be undone.`,
            execute,
            'Delete Forever'
        );
    } else {
        execute();
    }
}

// === CHECKLIST LIVE BAR ===
async function updateBar(checkbox) {
    checkbox.parentElement.classList.toggle('done', checkbox.checked);
    const card = checkbox.closest('.card');

    const checklist = [];
    card.querySelectorAll('.todo-list label').forEach((lbl) => {
        checklist.push({
            text: lbl.querySelector('.task-text').innerText,
            done: lbl.querySelector('input').checked,
        });
    });

    const total = checklist.length;
    const checked = checklist.filter((i) => i.done).length;
    const percent = total > 0 ? Math.round((checked / total) * 100) + '%' : '0%';
    card.querySelector('.percent').innerText = percent;
    card.querySelector('.bar-fill').style.width = percent;

    recalculateStats();

    await fetch(`/api/notes/${card.dataset.id}/checklist`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ checklist }),
    });

    if (total > 0 && checked === total) {
        showToast('Checklist 100% completed!', 'success');
    }
}

// === LIVE STATS (NOTES + CHECKLISTS + KANBAN TASKS) ===
function recalculateStats() {
    let active = 0;
    let pinned = 0;
    let fav = 0;
    let archived = 0;
    let trashed = 0;
    let done = 0;
    let pending = 0;

    document.querySelectorAll('.card').forEach((card) => {
        const isTrashed = card.dataset.trashed === 'true';
        const isArchived = card.dataset.archived === 'true';

        if (isTrashed) {
            trashed++;
            return;
        }
        if (isArchived) {
            archived++;
            return;
        }

        active++;
        if (card.dataset.pin === 'true') pinned++;
        if (card.dataset.fav === 'true') fav++;

        card.querySelectorAll('.todo-list input[type="checkbox"]').forEach((cb) => {
            if (cb.checked) done++;
            else pending++;
        });
    });

    tasksList.forEach((task) => {
        if (task.status === 'completed') done++;
        else pending++;
    });

    const setTxt = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.innerText = val;
    };

    setTxt('totalCount', active);
    setTxt('wsNotesCount', active);
    setTxt('wsTasksCount', tasksList.length);
    setTxt('statTotalNotes', active);
    setTxt('statTasksDone', done);
    setTxt('statTasksPending', pending);
    setTxt('tabCountPinned', pinned);
    setTxt('pinnedCountBadge', `${pinned} Pinned`);
    setTxt('tabCountFav', fav);
    setTxt('tabCountArchive', archived);
    setTxt('tabCountTrash', trashed);
}

function filterNotes(category, btn) {
    currentCategory = category;
    document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
    btn.classList.add('active');
    if (bulkMode) toggleBulkMode(false);
    applyFilters();
}

function filterByTag(tag, event) {
    if (event) event.stopPropagation();
    activeTagFilter = tag.toLowerCase();
    const badge = document.getElementById('activeTagBadge');
    const lbl = document.getElementById('activeTagLabel');
    if (badge && lbl) {
        lbl.innerText = `#${tag}`;
        badge.style.display = 'inline-flex';
    }
    applyFilters();
}

function clearTagFilter() {
    activeTagFilter = '';
    const badge = document.getElementById('activeTagBadge');
    if (badge) badge.style.display = 'none';
    applyFilters();
}

function applyFilters() {
    const grid = document.getElementById('notesBox');
    if (!grid) return;

    const searchEl = document.getElementById('searchBox');
    const query = searchEl ? searchEl.value.trim().toLowerCase() : '';
    const sortBy = document.getElementById('sortSelect')?.value || 'updated';

    const cards = Array.from(grid.querySelectorAll('.card'));

    cards.sort((a, b) => {
        if (currentCategory !== 'trashed' && currentCategory !== 'archived') {
            const pinDiff = (b.dataset.pin === 'true' ? 1 : 0) - (a.dataset.pin === 'true' ? 1 : 0);
            if (pinDiff !== 0) return pinDiff;
        }
        if (sortBy === 'az') return (a.dataset.title || '').localeCompare(b.dataset.title || '');
        if (sortBy === 'za') return (b.dataset.title || '').localeCompare(a.dataset.title || '');
        if (sortBy === 'created') return Number(b.dataset.created || 0) - Number(a.dataset.created || 0);
        return Number(b.dataset.updated || 0) - Number(a.dataset.updated || 0);
    });

    let visibleCount = 0;

    cards.forEach((card) => {
        grid.appendChild(card);

        const isTrashed = card.dataset.trashed === 'true';
        const isArchived = card.dataset.archived === 'true';

        let matchesView = false;
        if (currentCategory === 'trashed') {
            matchesView = isTrashed;
        } else if (currentCategory === 'archived') {
            matchesView = isArchived && !isTrashed;
        } else if (!isTrashed && !isArchived) {
            if (currentCategory === 'all') matchesView = true;
            else if (currentCategory === 'pinned') matchesView = card.dataset.pin === 'true';
            else if (currentCategory === 'favorites') matchesView = card.dataset.fav === 'true';
            else matchesView = card.dataset.cat === currentCategory;
        }

        const cardTags = (card.dataset.tags || '').toLowerCase().split(',').filter(Boolean);
        const matchesTag = !activeTagFilter || cardTags.includes(activeTagFilter);

        const title = (card.querySelector('.title')?.innerText || '').toLowerCase();
        const bodyText = (card.querySelector('.text')?.innerText || '').toLowerCase();
        const tasksText = Array.from(card.querySelectorAll('.task-text')).map((t) => t.innerText.toLowerCase()).join(' ');
        const catText = (card.dataset.cat || '').toLowerCase();
        const tagsText = cardTags.join(' ');

        const matchesSearch =
            !query ||
            title.includes(query) ||
            bodyText.includes(query) ||
            tasksText.includes(query) ||
            catText.includes(query) ||
            tagsText.includes(query.replace(/^#/, ''));

        const show = matchesView && matchesTag && matchesSearch;
        card.style.display = show ? 'flex' : 'none';
        if (show) visibleCount++;
    });

    const emptyBox = document.getElementById('emptyState');
    if (emptyBox) {
        emptyBox.style.display = visibleCount === 0 ? 'flex' : 'none';
        const titleEl = document.getElementById('emptyTitle');
        const descEl = document.getElementById('emptyDesc');
        const actionsEl = document.getElementById('emptyActions');

        if (currentCategory === 'trashed') {
            titleEl.innerText = 'Trash is empty';
            descEl.innerText = 'Deleted notes appear here so you can restore or permanently remove them.';
            if (actionsEl) actionsEl.style.display = 'none';
        } else if (currentCategory === 'archived') {
            titleEl.innerText = 'No archived notes';
            descEl.innerText = 'Archive notes you want to keep out of your main workspace.';
            if (actionsEl) actionsEl.style.display = 'none';
        } else if (query || activeTagFilter || currentCategory !== 'all') {
            titleEl.innerText = 'No matching notes';
            descEl.innerText = 'Try another search keyword, clear tag filter, or switch tabs.';
            if (actionsEl) actionsEl.style.display = 'flex';
        } else {
            titleEl.innerText = 'Your workspace is ready';
            descEl.innerText = 'Create your first rich text note or interactive checklist to get started.';
            if (actionsEl) actionsEl.style.display = 'flex';
        }
    }
}

function toggleView() {
    document.getElementById('notesBox')?.classList.toggle('list');
}

// === FULL NOTE READER POPUP ===
function openNoteView(card, event) {
    if (event && event.target && event.target !== card && event.target.closest('button, input, label, .actions, .card-img, .mini-tag')) {
        return;
    }

    if (bulkMode && event && event.target !== card) {
        const cb = card.querySelector('.bulk-check');
        if (cb) {
            cb.checked = !cb.checked;
            toggleCardSelection(cb);
        }
        return;
    }

    activeViewCard = card;
    const modalBox = document.getElementById('viewModalBox');
    const title = card.querySelector('.title')?.innerText || '';
    const cat = card.dataset.cat || 'Work';
    const time = card.querySelector('.time')?.innerText || '';
    const font = card.dataset.font || 'Plus Jakarta Sans';
    const bg = card.dataset.bg || '#ffffff';
    const txt = card.dataset.txt || '';
    const imgUrl = card.dataset.img || '';
    const drawUrl = card.dataset.draw || '';
    const type = card.dataset.type || 'text';
    const isTrashed = card.dataset.trashed === 'true';

    const editBtn = document.getElementById('viewEditBtn');
    if (editBtn) editBtn.style.display = isTrashed ? 'none' : 'inline-block';

    const isDark = document.body.classList.contains('dark');
    modalBox.style.fontFamily = `'${font}', sans-serif`;
    modalBox.style.color = txt || 'var(--text)';
    if (bg === '#ffffff' || bg === 'white') {
        modalBox.style.background = isDark ? '#0f172a' : '#ffffff';
    } else if (isDark) {
        modalBox.style.background = `linear-gradient(145deg, color-mix(in srgb, ${bg} 45%, #0f172a), #0f172a)`;
    } else {
        modalBox.style.background = bg;
    }

    document.getElementById('viewCat').innerText = cat;
    document.getElementById('viewDate').innerText = time;
    document.getElementById('viewTitle').innerText = title;

    const tagsWrap = document.getElementById('viewTags');
    tagsWrap.innerHTML = '';
    const tagsArr = (card.dataset.tags || '').split(',').filter(Boolean);
    tagsArr.forEach((tg) => {
        const chip = document.createElement('span');
        chip.className = 'mini-tag';
        chip.innerText = `#${tg}`;
        tagsWrap.appendChild(chip);
    });

    const mediaBox = document.getElementById('viewMedia');
    mediaBox.innerHTML = '';
    if (imgUrl) {
        const img = document.createElement('img');
        img.src = imgUrl;
        img.alt = 'Note Image';
        img.onclick = (e) => openImageLightbox(imgUrl, e);
        mediaBox.appendChild(img);
    }
    if (drawUrl) {
        const draw = document.createElement('img');
        draw.src = drawUrl;
        draw.alt = 'Note Sketch';
        draw.onclick = (e) => openImageLightbox(drawUrl, e);
        mediaBox.appendChild(draw);
    }

    const bodyBox = document.getElementById('viewBody');
    const readTimeEl = document.getElementById('viewReadTime');
    bodyBox.innerHTML = '';

    if (type === 'checklist') {
        if (readTimeEl) readTimeEl.innerText = '';
        const progressEl = card.querySelector('.progress-box');
        if (progressEl) bodyBox.appendChild(progressEl.cloneNode(true));

        const listWrap = document.createElement('div');
        listWrap.style.marginTop = '12px';

        card.querySelectorAll('.todo-list label').forEach((lbl) => {
            const done = lbl.querySelector('input').checked;
            const text = lbl.querySelector('.task-text').innerText;

            const row = document.createElement('div');
            row.style.cssText = `display:flex; gap:10px; align-items:center; padding:6px 0; ${done ? 'text-decoration:line-through; opacity:0.6;' : ''}`;

            const icon = document.createElement('span');
            icon.innerText = done ? '✅' : '⬜';

            const labelText = document.createElement('span');
            labelText.innerText = text;

            row.append(icon, labelText);
            listWrap.appendChild(row);
        });
        bodyBox.appendChild(listWrap);
    } else {
        const rawContent = card.querySelector('.note-raw-content')?.value || card.querySelector('.text')?.innerText || '';
        const safeHtml = normalizeToHtml(rawContent);
        bodyBox.innerHTML = safeHtml;

        const { words, mins } = computeReadingMetrics(htmlToPlainText(safeHtml));
        if (readTimeEl) readTimeEl.innerText = `• ${words} words (${mins} min read)`;
    }

    document.getElementById('viewPopup').classList.add('open');
}

function closeNoteView() {
    document.getElementById('viewPopup')?.classList.remove('open');
}

function editFromView() {
    if (!activeViewCard) return;
    const cardToEdit = activeViewCard;
    closeNoteView();
    const editBtn = cardToEdit.querySelector('.actions-normal button[title="Edit"]');
    if (editBtn) editNote(editBtn);
}

function openImageLightbox(src, event) {
    if (event) event.stopPropagation();
    document.getElementById('lightboxImg').src = src;
    document.getElementById('imageLightbox').classList.add('open');
}

function closeImageLightbox() {
    document.getElementById('imageLightbox')?.classList.remove('open');
}

// === GLOBAL KEYBOARD SHORTCUTS ===
window.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;

    // Ctrl + K -> Instant Search
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        const searchBox = document.getElementById('searchBox');
        if (searchBox) {
            searchBox.focus();
            searchBox.select();
        }
        return;
    }

    // Ctrl + S -> Save open Note Editor
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        if (document.getElementById('popup')?.classList.contains('open')) {
            e.preventDefault();
            document.getElementById('noteForm')?.requestSubmit();
        }
        return;
    }

    // N -> New Rich Note | T -> New Task (only when not typing and no modal open)
    if (!isTyping && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const anyOpen = document.querySelector('.popup-bg.open, .view-popup-bg.open, .confirm-bg.open, .lightbox-bg.open');
        if (!anyOpen && document.getElementById('popup')) {
            if (e.key.toLowerCase() === 'n') {
                e.preventDefault();
                openPopup('text');
                return;
            }
            if (e.key.toLowerCase() === 't') {
                e.preventDefault();
                openTaskModal();
                return;
            }
        }
    }

    // Esc -> Close topmost modal/drawer
    if (e.key === 'Escape') {
        if (document.getElementById('imageLightbox')?.classList.contains('open')) return closeImageLightbox();
        if (document.getElementById('confirmDialog')?.classList.contains('open')) return closeConfirm();
        if (document.getElementById('shortcutsModal')?.classList.contains('open')) return closeShortcutsModal();
        if (document.getElementById('taskModal')?.classList.contains('open')) return closeTaskModal();
        if (document.getElementById('viewPopup')?.classList.contains('open')) return closeNoteView();
        if (document.getElementById('popup')?.classList.contains('open')) return closePopup();
        if (document.getElementById('appSidebar')?.classList.contains('open')) return toggleMobileSidebar();
    }
});
// =========================================================
// PHASE 4: CONNECTED NOTES, BACKLINKS & HYBRID AI ASSISTANT
// =========================================================

let noteLinksList = [];
let lastAiOutput = null;

window.addEventListener('DOMContentLoaded', () => {
    const linksEl = document.getElementById('initialLinksData');
    if (linksEl) {
        try {
            noteLinksList = JSON.parse(linksEl.textContent || '[]');
        } catch {
            noteLinksList = [];
        }
    }
    updateCardLinkBadges();
});

function updateCardLinkBadges() {
    document.querySelectorAll('[data-link-badge]').forEach((badge) => {
        const id = parseInt(badge.dataset.linkBadge, 10);
        const count = noteLinksList.filter(
            (l) => Number(l.source_note_id) === id || Number(l.target_note_id) === id
        ).length;
        const span = badge.querySelector('span');
        if (span) span.innerText = count;
        badge.style.display = count > 0 ? 'inline-flex' : 'none';
    });
}

function populateLinkTargetDropdown(currentNoteId, outgoingIds) {
    const select = document.getElementById('linkTargetSelect');
    if (!select) return;

    select.innerHTML = '<option value="">Connect to another note...</option>';
    const blocked = new Set([String(currentNoteId), ...outgoingIds.map(String)]);

    document.querySelectorAll('.card').forEach((card) => {
        if (card.dataset.trashed === 'true' || card.dataset.archived === 'true') return;
        const id = card.dataset.id;
        if (blocked.has(String(id))) return;

        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = card.querySelector('.title')?.innerText || `Note #${id}`;
        select.appendChild(opt);
    });
}

function renderConnectionChips(containerEl, items, mode, sourceId) {
    if (!containerEl) return;
    containerEl.innerHTML = '';

    if (!items || items.length === 0) {
        const empty = document.createElement('span');
        empty.className = 'conn-empty';
        empty.innerText =
            mode === 'outgoing'
                ? 'No linked notes yet.'
                : mode === 'backlink'
                ? 'No other notes link here yet.'
                : 'Add matching #tags or categories to see suggestions.';
        containerEl.appendChild(empty);
        return;
    }

    items.forEach((item) => {
        const chip = document.createElement('div');
        chip.className = 'conn-chip';
        chip.onclick = () => openLinkedNote(item.id);

        const label = document.createElement('span');
        label.innerText = mode === 'backlink' ? `↩ ${item.title}` : item.title;
        chip.appendChild(label);

        if (mode === 'outgoing') {
            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.className = 'conn-chip-unlink';
            removeBtn.title = 'Unlink Note';
            removeBtn.innerText = '✕';
            removeBtn.onclick = (e) => unlinkNote(sourceId, item.id, e);
            chip.appendChild(removeBtn);
        } else if (mode === 'related') {
            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'conn-chip-add';
            addBtn.title = 'Connect Note';
            addBtn.innerText = '+ Link';
            addBtn.onclick = (e) => {
                e.stopPropagation();
                connectCurrentNote(item.id);
            };
            chip.appendChild(addBtn);
        }

        containerEl.appendChild(chip);
    });
}

async function loadNoteConnections(noteId) {
    const panel = document.getElementById('noteConnectionsPanel');
    if (!panel) return;

    if (activeViewCard && activeViewCard.dataset.trashed === 'true') {
        panel.style.display = 'none';
        return;
    }
    panel.style.display = 'block';

    const outEl = document.getElementById('outgoingLinksList');
    const backEl = document.getElementById('backlinksList');
    const relEl = document.getElementById('relatedNotesList');
    if (outEl) outEl.innerHTML = '<span class="conn-empty">Loading...</span>';
    if (backEl) backEl.innerHTML = '<span class="conn-empty">Loading...</span>';
    if (relEl) relEl.innerHTML = '<span class="conn-empty">Scanning...</span>';

    try {
        const res = await fetch(`/api/notes/${noteId}/connections`);
        if (!res.ok) throw new Error();
        const data = await res.json();

        document.getElementById('outLinkCount').innerText = (data.outgoing || []).length;
        document.getElementById('backLinkCount').innerText = (data.backlinks || []).length;

        renderConnectionChips(outEl, data.outgoing || [], 'outgoing', noteId);
        renderConnectionChips(backEl, data.backlinks || [], 'backlink', noteId);
        renderConnectionChips(relEl, data.related || [], 'related', noteId);
        populateLinkTargetDropdown(noteId, (data.outgoing || []).map((n) => n.id));
    } catch {
        if (outEl) outEl.innerHTML = '<span class="conn-empty">Could not load connections.</span>';
    }
}

async function connectCurrentNote(directTargetId = null) {
    if (!activeViewCard) return;
    const sourceId = parseInt(activeViewCard.dataset.id, 10);
    const select = document.getElementById('linkTargetSelect');
    const targetId = parseInt(directTargetId || (select ? select.value : ''), 10);

    if (!Number.isInteger(targetId)) {
        showToast('Select a note to connect first.', 'error');
        return;
    }

    try {
        const res = await fetch(`/api/notes/${sourceId}/links`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ target_note_id: targetId }),
        });

        if (!res.ok) {
            const err = await res.json();
            showToast(err.error || 'Could not link notes.', 'error');
            return;
        }

        const already = noteLinksList.some(
            (l) => Number(l.source_note_id) === sourceId && Number(l.target_note_id) === targetId
        );
        if (!already) {
            noteLinksList.push({ source_note_id: sourceId, target_note_id: targetId });
        }

        updateCardLinkBadges();
        await loadNoteConnections(sourceId);
        showToast('Notes connected! 🔗', 'success');
    } catch {
        showToast('Network error connecting notes.', 'error');
    }
}

async function unlinkNote(sourceId, targetId, event) {
    if (event) event.stopPropagation();
    try {
        const res = await fetch(`/api/notes/${sourceId}/links/${targetId}`, { method: 'DELETE' });
        if (!res.ok) throw new Error();

        noteLinksList = noteLinksList.filter(
            (l) => !(Number(l.source_note_id) === Number(sourceId) && Number(l.target_note_id) === Number(targetId))
        );
        updateCardLinkBadges();
        await loadNoteConnections(sourceId);
        showToast('Link removed', 'info');
    } catch {
        showToast('Failed to remove link.', 'error');
    }
}

// === HYBRID AI ASSISTANT (EDITOR & READER) ===
function closeAiResult() {
    const panel = document.getElementById('aiResultPanel');
    if (panel) panel.style.display = 'none';
    lastAiOutput = null;
}

function getCurrentEditorTextForAi() {
    const type = document.getElementById('noteType')?.value || 'text';
    if (type === 'checklist') {
        return collectEditorChecklist().map((item) => `- ${item.text}`).join('\n');
    }
    return getEditorHtmlContent();
}

async function runAiAssist(action) {
    const title = (document.getElementById('titleInput')?.value || '').trim();
    const content = getCurrentEditorTextForAi();

    if (!title && !content) {
        showToast('Write a title or note content first.', 'error');
        return;
    }

    const panel = document.getElementById('aiResultPanel');
    const titleEl = document.getElementById('aiResultTitle');
    const engineEl = document.getElementById('aiEngineBadge');
    const bodyEl = document.getElementById('aiResultBody');
    const footerEl = document.getElementById('aiResultFooter');

    const titlesMap = {
        summarize: '✨ Note Summary',
        extract_tasks: '✅ Extracted Action Tasks',
        suggest_tags: '🏷️ Suggested Tags',
        polish: '🪄 Polished Writing Preview',
    };

    panel.style.display = 'flex';
    titleEl.innerText = titlesMap[action] || '✨ AI Assistant';
    engineEl.innerText = 'Analyzing...';
    bodyEl.innerHTML = '<span class="conn-empty">Processing your note...</span>';
    footerEl.innerHTML = '';

    try {
        const res = await fetch('/api/ai/assist', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, title, content }),
        });

        const data = await res.json();
        if (!res.ok) {
            bodyEl.innerText = data.error || 'AI analysis failed.';
            engineEl.innerText = 'Error';
            return;
        }

        lastAiOutput = { action, data };
        engineEl.innerText = data.engine || 'NoteX Smart Engine';
        bodyEl.innerHTML = '';
        footerEl.innerHTML = '';

        if (action === 'summarize') {
            const bullets = Array.isArray(data.bullets) && data.bullets.length ? data.bullets : [data.summary];
            const ul = document.createElement('ul');
            bullets.forEach((b) => {
                const li = document.createElement('li');
                li.innerText = b;
                ul.appendChild(li);
            });
            bodyEl.appendChild(ul);

            if (document.getElementById('noteType')?.value !== 'checklist') {
                const btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'btn-small';
                btn.innerText = '+ Insert Summary at Top';
                btn.onclick = insertAiSummaryToEditor;
                footerEl.appendChild(btn);
            }
        } else if (action === 'extract_tasks') {
            const tasks = Array.isArray(data.tasks) ? data.tasks : [];
            if (tasks.length === 0) {
                bodyEl.innerHTML = '<span class="conn-empty">No actionable tasks found. Try adding verbs like "finish", "review", or "study".</span>';
                return;
            }
            tasks.forEach((t) => {
                const row = document.createElement('div');
                row.className = 'ai-task-row';
                row.innerHTML = `<span>${escapeHtml(t.title)}</span><span class="priority-badge p-${t.priority || 'medium'}">${t.priority || 'medium'}</span>`;
                bodyEl.appendChild(row);
            });

            const addBtn = document.createElement('button');
            addBtn.type = 'button';
            addBtn.className = 'btn-small';
            addBtn.innerText = `+ Add ${tasks.length} Tasks to Kanban`;
            addBtn.onclick = () => addExtractedTasksToKanban(tasks, addBtn);
            footerEl.appendChild(addBtn);
        } else if (action === 'suggest_tags') {
            const tags = Array.isArray(data.tags) ? data.tags : [];
            if (tags.length === 0) {
                bodyEl.innerHTML = '<span class="conn-empty">Write a bit more content for smart tag suggestions.</span>';
                return;
            }
            const wrap = document.createElement('div');
            wrap.className = 'card-tags';
            tags.forEach((tg) => {
                const chip = document.createElement('span');
                chip.className = 'mini-tag';
                chip.innerText = `#${tg}`;
                wrap.appendChild(chip);
            });
            bodyEl.appendChild(wrap);

            const applyBtn = document.createElement('button');
            applyBtn.type = 'button';
            applyBtn.className = 'btn-small';
            applyBtn.innerText = 'Apply Tags';
            applyBtn.onclick = () => applyAiSuggestedTags(tags);
            footerEl.appendChild(applyBtn);
        } else if (action === 'polish') {
            const safePolished = sanitizeHtml(data.polishedHtml || '');
            const preview = document.createElement('div');
            preview.className = 'ai-polish-preview rich-render';
            preview.innerHTML = safePolished || '<p>Nothing to polish.</p>';
            bodyEl.appendChild(preview);

            if (document.getElementById('noteType')?.value !== 'checklist' && safePolished) {
                const applyBtn = document.createElement('button');
                applyBtn.type = 'button';
                applyBtn.className = 'btn-small';
                applyBtn.innerText = 'Replace Editor Content';
                applyBtn.onclick = () => {
                    setEditorHtmlContent(safePolished);
                    scheduleAutosave();
                    closeAiResult();
                    showToast('Writing polished! ✨', 'success');
                };
                footerEl.appendChild(applyBtn);
            }
        }
    } catch {
        engineEl.innerText = 'Offline';
        bodyEl.innerText = 'Could not reach AI endpoint.';
    }
}

function insertAiSummaryToEditor() {
    if (!lastAiOutput || !lastAiOutput.data) return;
    const bullets = lastAiOutput.data.bullets || [];
    if (!bullets.length) return;

    const summaryHtml = `<blockquote><strong>Summary:</strong> ${bullets.map((b) => escapeHtml(b)).join(' • ')}</blockquote>`;
    const currentHtml = getEditorHtmlContent();
    setEditorHtmlContent(summaryHtml + currentHtml);
    scheduleAutosave();
    closeAiResult();
    showToast('Summary inserted into note!', 'success');
}

function applyAiSuggestedTags(tags) {
    const inp = document.getElementById('tagsInput');
    if (!inp) return;
    const existing = inp.value
        .split(',')
        .map((t) => t.trim().replace(/^#+/, ''))
        .filter(Boolean);
    const merged = [...new Set([...existing, ...tags])].slice(0, 10);
    inp.value = merged.join(', ');
    scheduleAutosave();
    closeAiResult();
    showToast('Smart tags applied! 🏷️', 'success');
}

async function addExtractedTasksToKanban(tasks, btnEl) {
    if (btnEl) {
        btnEl.disabled = true;
        btnEl.innerText = 'Adding...';
    }
    let added = 0;

    for (const item of tasks) {
        try {
            const res = await fetch('/api/tasks', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    title: item.title,
                    status: 'todo',
                    priority: item.priority || 'medium',
                    note_id: editTargetId || null,
                }),
            });
            if (res.ok) {
                const saved = await res.json();
                tasksList.unshift(saved);
                added++;
            }
        } catch {
            // Skip failed single item
        }
    }

    recalculateStats();
    renderTasksWorkspace();
    closeAiResult();
    showToast(`Added ${added} ${added === 1 ? 'task' : 'tasks'} to Kanban Board!`, 'success');
}

async function runReaderAiSummary() {
    if (!activeViewCard) return;
    const box = document.getElementById('viewAiBox');
    const engineEl = document.getElementById('viewAiEngine');
    const bodyEl = document.getElementById('viewAiBody');
    if (!box || !bodyEl) return;

    const title = activeViewCard.querySelector('.title')?.innerText || '';
    const type = activeViewCard.dataset.type || 'text';
    const content =
        type === 'checklist'
            ? Array.from(activeViewCard.querySelectorAll('.task-text')).map((t) => t.innerText).join('\n')
            : activeViewCard.querySelector('.note-raw-content')?.value || activeViewCard.querySelector('.text')?.innerText || '';

    box.style.display = 'flex';
    engineEl.innerText = 'Summarizing...';
    bodyEl.innerHTML = '<span class="conn-empty">Generating quick summary...</span>';

    try {
        const res = await fetch('/api/ai/assist', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'summarize', title, content }),
        });
        const data = await res.json();
        if (!res.ok) {
            bodyEl.innerText = data.error || 'Summary unavailable.';
            return;
        }
        engineEl.innerText = data.engine || 'NoteX Smart Engine';
        const bullets = Array.isArray(data.bullets) && data.bullets.length ? data.bullets : [data.summary];
        bodyEl.innerHTML = `<ul>${bullets.map((b) => `<li>${escapeHtml(b)}</li>`).join('')}</ul>`;
    } catch {
        engineEl.innerText = 'Error';
        bodyEl.innerText = 'Could not generate summary.';
    }
}

// === HOOK PHASE 4 INTO EXISTING READER & EDITOR LIFECYCLE ===
const _p3OpenNoteView = openNoteView;
openNoteView = function (card, event) {
    _p3OpenNoteView(card, event);
    if (document.getElementById('viewPopup')?.classList.contains('open') && activeViewCard === card) {
        const aiBox = document.getElementById('viewAiBox');
        if (aiBox) aiBox.style.display = 'none';
        loadNoteConnections(card.dataset.id);
    }
};

const _p3OpenPopup = openPopup;
openPopup = function (type = 'text') {
    closeAiResult();
    _p3OpenPopup(type);
};

const _p3EditNote = editNote;
editNote = function (btn) {
    closeAiResult();
    _p3EditNote(btn);
};
// =========================================================
// PHASE 5: ANALYTICS, SETTINGS, ACCENT, PRIVACY & PDF EXPORT
// =========================================================

let userPrefs = {
    theme_pref: localStorage.getItem('notex_theme') || 'dark',
    accent_color: localStorage.getItem('notex_accent') || '#00d4ff',
    default_category: localStorage.getItem('notex_default_cat') || 'Work',
    notifications_enabled: true,
    privacy_mode: localStorage.getItem('notex_privacy') === 'true',
};

let settingsLoadedOnce = false;

// === LIVE THEME, ACCENT & PRIVACY ENGINE ===
function resolveEffectiveTheme(pref) {
    if (pref === 'system') {
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light';
    }
    return pref === 'light' ? 'light' : 'dark';
}

function applyThemePreference(pref) {
    const effective = resolveEffectiveTheme(pref);
    document.body.classList.toggle('dark', effective === 'dark');
    localStorage.setItem('notex_theme', pref);
    applyEditorPreviewColor();
}

function previewThemeChoice(pref) {
    applyThemePreference(pref);
}

function hexToRgbString(hex) {
    const clean = String(hex || '').replace('#', '');
    if (clean.length !== 6) return '0, 212, 255';
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if ([r, g, b].some(Number.isNaN)) return '0, 212, 255';
    return `${r}, ${g}, ${b}`;
}

function applyAccentColor(hex) {
    if (!/^#[0-9a-fA-F]{6}$/.test(hex || '')) return;
    document.documentElement.style.setProperty('--accent', hex);
    document.documentElement.style.setProperty('--neon-glow', `0 0 22px rgba(${hexToRgbString(hex)}, 0.32)`);
    localStorage.setItem('notex_accent', hex);
    const picker = document.getElementById('setAccentColor');
    if (picker) picker.value = hex;
}

function pickAccentColor(hex) {
    applyAccentColor(hex);
}

function applyPrivacyMode(enabled) {
    const flag = Boolean(enabled);
    document.body.classList.toggle('privacy-blur', flag);
    localStorage.setItem('notex_privacy', String(flag));
}

// Apply saved accent & privacy immediately on boot
applyAccentColor(userPrefs.accent_color);
applyPrivacyMode(userPrefs.privacy_mode);
if (userPrefs.theme_pref === 'system') {
    applyThemePreference('system');
}

// === EXTENDED WORKSPACE SWITCHER (NOTES | TASKS | ANALYTICS | SETTINGS) ===
const _p4SwitchWorkspace = switchWorkspace;
switchWorkspace = function (mode) {
    activeWorkspace = mode;
    const panels = {
        notes: document.getElementById('notesWorkspace'),
        tasks: document.getElementById('tasksWorkspace'),
        analytics: document.getElementById('analyticsWorkspace'),
        settings: document.getElementById('settingsWorkspace'),
    };
    const buttons = {
        notes: document.getElementById('wsNotesBtn'),
        tasks: document.getElementById('wsTasksBtn'),
        analytics: document.getElementById('wsAnalyticsBtn'),
        settings: document.getElementById('wsSettingsBtn'),
    };

    Object.keys(panels).forEach((key) => {
        if (panels[key]) panels[key].style.display = key === mode ? 'block' : 'none';
        if (buttons[key]) buttons[key].classList.toggle('active', key === mode);
    });

    if (mode === 'notes') applyFilters();
    else if (mode === 'tasks') renderTasksWorkspace();
    else if (mode === 'analytics') loadAnalyticsDashboard();
    else if (mode === 'settings') loadSettingsData();
};

// === ANALYTICS DASHBOARD ===
function renderHorizontalBars(containerId, items) {
    const el = document.getElementById(containerId);
    if (!el) return;
    const total = items.reduce((sum, item) => sum + item.count, 0);

    el.innerHTML = items
        .map((item) => {
            const pct = total > 0 ? Math.round((item.count / total) * 100) : 0;
            return `
                <div class="an-bar-row">
                    <div class="an-bar-head">
                        <span>${escapeHtml(item.label)}</span>
                        <span>${item.count} (${pct}%)</span>
                    </div>
                    <div class="an-bar-track">
                        <div class="an-bar-fill ${item.fillClass || ''}" style="width:${pct}%;"></div>
                    </div>
                </div>
            `;
        })
        .join('');
}

function render7DayActivity(days) {
    const el = document.getElementById('anActivityChart');
    if (!el) return;
    const maxVal = Math.max(1, ...days.map((d) => Math.max(d.notes, d.tasks)));

    el.innerHTML = days
        .map((d) => {
            const noteH = Math.max(4, Math.round((d.notes / maxVal) * 100));
            const taskH = Math.max(4, Math.round((d.tasks / maxVal) * 100));
            return `
                <div class="an-day-col" title="${d.key}: ${d.notes} notes, ${d.tasks} tasks">
                    <div class="an-day-bars">
                        <div class="an-vbar v-note" style="height:${d.notes > 0 ? noteH : 4}%;"></div>
                        <div class="an-vbar v-task" style="height:${d.tasks > 0 ? taskH : 4}%;"></div>
                    </div>
                    <span class="an-day-lbl">${escapeHtml(d.label)}</span>
                </div>
            `;
        })
        .join('');
}

async function loadAnalyticsDashboard() {
    try {
        const res = await fetch('/api/analytics');
        if (!res.ok) throw new Error();
        const data = await res.json();
        const s = data.summary || {};

        const setTxt = (id, val) => {
            const el = document.getElementById(id);
            if (el) el.innerText = val;
        };

        setTxt('anActiveNotes', s.activeNotes ?? 0);
        setTxt('anNoteSplit', `${s.richNotes ?? 0} Rich • ${s.checklistNotes ?? 0} Checklists`);
        setTxt('anTotalWords', (s.totalWords ?? 0).toLocaleString());
        setTxt('anArchiveTrash', `${s.archivedNotes ?? 0} Archived • ${s.trashedNotes ?? 0} Trash`);
        setTxt('anTotalLinks', s.totalLinks ?? 0);
        setTxt('anFavCount', `${s.favoriteNotes ?? 0} Favorites`);
        setTxt('anCompletionRate', `${s.completionRate ?? 0}%`);
        setTxt('anTotalTasksSub', `${s.totalTasks ?? 0} Total Tasks`);

        const cats = data.categories || {};
        renderHorizontalBars('anCategoryBars', [
            { label: 'Work', count: cats.Work || 0 },
            { label: 'Dev', count: cats.Dev || 0, fillClass: 'fill-emerald' },
            { label: 'Personal', count: cats.Personal || 0, fillClass: 'fill-amber' },
        ]);

        const ts = data.taskStatus || {};
        renderHorizontalBars('anTaskStatusBars', [
            { label: 'To Do', count: ts.todo || 0 },
            { label: 'In Progress', count: ts.in_progress || 0, fillClass: 'fill-amber' },
            { label: 'Completed', count: ts.completed || 0, fillClass: 'fill-emerald' },
        ]);

        const tp = data.taskPriority || {};
        renderHorizontalBars('anTaskPriorityBars', [
            { label: 'High Priority', count: tp.high || 0, fillClass: 'fill-danger' },
            { label: 'Medium Priority', count: tp.medium || 0, fillClass: 'fill-amber' },
            { label: 'Low Priority', count: tp.low || 0, fillClass: 'fill-emerald' },
        ]);

        render7DayActivity(data.activity7d || []);
    } catch {
        showToast('Could not load analytics data.', 'error');
    }
}

// === SETTINGS LOAD & SAVE ===
async function loadSettingsData(silent = false) {
    try {
        const res = await fetch('/api/settings');
        if (!res.ok) return;
        const u = await res.json();
        settingsLoadedOnce = true;

        userPrefs = {
            theme_pref: u.theme_pref || 'dark',
            accent_color: u.accent_color || '#00d4ff',
            default_category: u.default_category || 'Work',
            notifications_enabled: u.notifications_enabled !== false,
            privacy_mode: Boolean(u.privacy_mode),
        };

        localStorage.setItem('notex_default_cat', userPrefs.default_category);
        applyThemePreference(userPrefs.theme_pref);
        applyAccentColor(userPrefs.accent_color);
        applyPrivacyMode(userPrefs.privacy_mode);

        const nameInp = document.getElementById('setProfileName');
        const emailInp = document.getElementById('setProfileEmail');
        if (nameInp) nameInp.value = u.name || '';
        if (emailInp) {
            emailInp.value = u.email || '';
            emailInp.readOnly = Boolean(u.isMasterAdmin);
        }

        const isMaster = Boolean(u.isMasterAdmin);
        const masterHint = document.getElementById('setMasterEmailHint');
        const masterPwdNotice = document.getElementById('setMasterPwdNotice');
        const pwdForm = document.getElementById('settingsPasswordForm');
        const masterDelNotice = document.getElementById('setMasterDeleteNotice');
        const delForm = document.getElementById('settingsDeleteForm');

        if (masterHint) masterHint.style.display = isMaster ? 'block' : 'none';
        if (masterPwdNotice) masterPwdNotice.style.display = isMaster ? 'block' : 'none';
        if (pwdForm) pwdForm.style.display = isMaster ? 'none' : 'flex';
        if (masterDelNotice) masterDelNotice.style.display = isMaster ? 'block' : 'none';
        if (delForm) delForm.style.display = isMaster ? 'none' : 'flex';

        const themeSel = document.getElementById('setThemePref');
        const catSel = document.getElementById('setDefaultCat');
        const notifChk = document.getElementById('setNotifEnabled');
        const privChk = document.getElementById('setPrivacyMode');

        if (themeSel) themeSel.value = userPrefs.theme_pref;
        if (catSel) catSel.value = userPrefs.default_category;
        if (notifChk) notifChk.checked = userPrefs.notifications_enabled;
        if (privChk) privChk.checked = userPrefs.privacy_mode;
    } catch {
        if (!silent) showToast('Failed to load settings.', 'error');
    }
}

async function saveProfileSettings(e) {
    e.preventDefault();
    const btn = document.getElementById('setProfileBtn');
    const name = document.getElementById('setProfileName').value.trim();
    const email = document.getElementById('setProfileEmail').value.trim();

    btn.disabled = true;
    btn.innerText = 'Saving...';
    try {
        const res = await fetch('/api/settings/profile', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, email }),
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || 'Could not update profile.', 'error');
            return;
        }
        const lbl = document.querySelector('.user-name-label');
        const av = document.querySelector('.user-avatar');
        if (lbl) lbl.innerText = data.user.name;
        if (av) av.innerText = data.user.name.charAt(0).toUpperCase();
        showToast('Profile updated! ✓', 'success');
    } catch {
        showToast('Network error updating profile.', 'error');
    } finally {
        btn.disabled = false;
        btn.innerText = 'Save Profile';
    }
}

async function savePasswordSettings(e) {
    e.preventDefault();
    const btn = document.getElementById('setPwdBtn');
    const currentPassword = document.getElementById('setCurrentPwd').value;
    const newPassword = document.getElementById('setNewPwd').value;

    btn.disabled = true;
    btn.innerText = 'Updating...';
    try {
        const res = await fetch('/api/settings/password', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ currentPassword, newPassword }),
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || 'Could not update password.', 'error');
            return;
        }
        document.getElementById('settingsPasswordForm').reset();
        showToast('Password updated successfully! 🔒', 'success');
    } catch {
        showToast('Network error updating password.', 'error');
    } finally {
        btn.disabled = false;
        btn.innerText = 'Update Password';
    }
}

async function savePreferencesSettings(e) {
    e.preventDefault();
    const btn = document.getElementById('setPrefsBtn');
    const payload = {
        theme_pref: document.getElementById('setThemePref').value,
        accent_color: document.getElementById('setAccentColor').value,
        default_category: document.getElementById('setDefaultCat').value,
        notifications_enabled: document.getElementById('setNotifEnabled').checked,
        privacy_mode: document.getElementById('setPrivacyMode').checked,
    };

    btn.disabled = true;
    btn.innerText = 'Saving...';
    try {
        const res = await fetch('/api/settings/preferences', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
            showToast(data.error || 'Could not save preferences.', 'error');
            return;
        }
        userPrefs = { ...userPrefs, ...data.preferences };
        localStorage.setItem('notex_default_cat', userPrefs.default_category);
        applyThemePreference(userPrefs.theme_pref);
        applyAccentColor(userPrefs.accent_color);
        applyPrivacyMode(userPrefs.privacy_mode);
        showToast('Preferences saved! 🎨', 'success');
    } catch {
        showToast('Network error saving preferences.', 'error');
    } finally {
        btn.disabled = false;
        btn.innerText = 'Save Preferences';
    }
}

function requestAccountDeletion(e) {
    e.preventDefault();
    const password = document.getElementById('setDeletePwd').value;
    if (!password) return showToast('Enter your password first.', 'error');

    openConfirm(
        'Delete Account Permanently?',
        'All your notes, tasks, and links will be erased forever. This action cannot be undone.',
        async () => {
            try {
                const res = await fetch('/api/settings/account', {
                    method: 'DELETE',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ password }),
                });
                const data = await res.json();
                if (!res.ok) {
                    showToast(data.error || 'Account deletion failed.', 'error');
                    return;
                }
                showToast('Account deleted. Goodbye!', 'info');
                setTimeout(() => (window.location.href = '/'), 500);
            } catch {
                showToast('Network error deleting account.', 'error');
            }
        },
        'Delete Forever'
    );
}

// === DATA EXPORT: JSON, MARKDOWN & CLEAN PDF PRINT ===
function exportDataFile(format) {
    const url = format === 'json' ? '/api/export/json' : '/api/export/markdown';
    window.location.href = url;
    showToast(`Downloading ${format.toUpperCase()} backup...`, 'success');
}

function openPrintDocument(docTitle, bodyHtml) {
    const win = window.open('', '_blank', 'width=900,height=720');
    if (!win) {
        showToast('Allow popups in your browser to export PDF.', 'error');
        return;
    }

    win.document.write(`<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <title>${escapeHtml(docTitle)}</title>
    <style>
        body { font-family: 'Segoe UI', Arial, sans-serif; color: #0f172a; max-width: 800px; margin: 32px auto; padding: 0 24px; line-height: 1.65; }
        h1 { font-size: 26px; border-bottom: 2px solid #0284c7; padding-bottom: 8px; margin-bottom: 6px; }
        h2 { font-size: 19px; margin-top: 24px; color: #0f172a; }
        .meta { font-size: 12.5px; color: #64748b; margin-bottom: 20px; }
        .note-block { border: 1px solid #cbd5e1; border-radius: 10px; padding: 16px 18px; margin-bottom: 18px; page-break-inside: avoid; }
        .badge { display: inline-block; background: #e0f2fe; color: #0369a1; font-size: 11px; font-weight: 700; padding: 2px 9px; border-radius: 999px; margin-right: 6px; }
        pre { background: #f1f5f9; padding: 10px 12px; border-radius: 8px; overflow-x: auto; font-size: 13px; }
        table { width: 100%; border-collapse: collapse; margin: 10px 0; }
        th, td { border: 1px solid #cbd5e1; padding: 6px 10px; text-align: left; font-size: 13px; }
        th { background: #f8fafc; }
        img { max-width: 100%; max-height: 320px; border-radius: 8px; margin: 8px 0; }
        blockquote { border-left: 3px solid #0284c7; padding-left: 12px; color: #334155; margin: 10px 0; }
        @media print { body { margin: 0; } }
    </style>
</head>
<body>${bodyHtml}</body>
</html>`);
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 350);
}

function exportActiveNotePdf() {
    if (!activeViewCard) return;
    const title = activeViewCard.querySelector('.title')?.innerText || 'Note';
    const cat = activeViewCard.dataset.cat || 'Work';
    const date = activeViewCard.querySelector('.time')?.innerText || '';
    const tags = (activeViewCard.dataset.tags || '').split(',').filter(Boolean);
    const bodyHtml = document.getElementById('viewBody')?.innerHTML || '';
    const mediaHtml = document.getElementById('viewMedia')?.innerHTML || '';

    const html = `
        <h1>${escapeHtml(title)}</h1>
        <div class="meta">
            <span class="badge">${escapeHtml(cat)}</span>
            ${tags.map((t) => `<span class="badge">#${escapeHtml(t)}</span>`).join('')}
            <span>${escapeHtml(date)}</span>
        </div>
        ${mediaHtml}
        <div>${bodyHtml}</div>
    `;
    openPrintDocument(`NoteX - ${title}`, html);
}

function exportWorkspacePdf() {
    const cards = Array.from(document.querySelectorAll('.card')).filter(
        (c) => c.dataset.trashed !== 'true'
    );

    const notesHtml = cards
        .map((card) => {
            const title = card.querySelector('.title')?.innerText || 'Untitled';
            const cat = card.dataset.cat || 'Work';
            const type = card.dataset.type || 'text';
            let body = '';
            if (type === 'checklist') {
                const items = Array.from(card.querySelectorAll('.todo-list label')).map((lbl) => {
                    const done = lbl.querySelector('input').checked;
                    const txt = lbl.querySelector('.task-text').innerText;
                    return `<li>${done ? '☑' : '☐'} ${escapeHtml(txt)}</li>`;
                });
                body = `<ul>${items.join('')}</ul>`;
            } else {
                const raw = card.querySelector('.note-raw-content')?.value || card.querySelector('.text')?.innerText || '';
                body = normalizeToHtml(raw);
            }
            return `<div class="note-block"><h2>${escapeHtml(title)}</h2><div class="meta"><span class="badge">${escapeHtml(cat)}</span></div>${body}</div>`;
        })
        .join('');

    const tasksHtml = tasksList.length
        ? `<h2>Tasks (${tasksList.length})</h2><ul>${tasksList
              .map(
                  (t) =>
                      `<li>${t.status === 'completed' ? '☑' : '☐'} <strong>${escapeHtml(t.title)}</strong> [${escapeHtml((t.priority || 'medium').toUpperCase())} • ${escapeHtml(t.status)}]</li>`
              )
              .join('')}</ul>`
        : '';

    const fullHtml = `
        <h1>NoteX Workspace Export</h1>
        <div class="meta">Generated on ${new Date().toLocaleString()} • ${cards.length} Notes • ${tasksList.length} Tasks</div>
        ${notesHtml || '<p>No active notes.</p>'}
        ${tasksHtml}
    `;
    openPrintDocument('NoteX Workspace Backup', fullHtml);
}

// === HOOK DEFAULT CATEGORY + BOOT PREFERENCES SYNC ===
const _p4OpenPopup = openPopup;
openPopup = function (type = 'text') {
    _p4OpenPopup(type);
    const catSel = document.getElementById('catInput');
    if (catSel && userPrefs.default_category) {
        catSel.value = userPrefs.default_category;
    }
};

const _p4CheckDueReminders = checkDueReminders;
checkDueReminders = function () {
    if (userPrefs.notifications_enabled === false) return;
    _p4CheckDueReminders();
};

window.addEventListener('DOMContentLoaded', () => {
    if (document.getElementById('settingsWorkspace')) {
        loadSettingsData(true);
    }
});
// =========================================================
// PHASE 6: REAL-TIME LIVE ALARM, AUTO-CLEAR & TIMEZONE FIX
// =========================================================

const IS_MOBILE_DEVICE =
    /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent) ||
    (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

document.body.classList.toggle('is-desktop', !IS_MOBILE_DEVICE);
document.body.classList.toggle('is-mobile', IS_MOBILE_DEVICE);

let alertMode = localStorage.getItem('notex_alert_mode') || 'sound';
if (!IS_MOBILE_DEVICE && (alertMode === 'vibrate' || alertMode === 'both')) {
    alertMode = 'sound';
}

let alarmAudioCtx = null;
let alarmLoopId = null;
let alarmAutoStopTimer = null;
let activeAlarmInfo = null;

function syncAlertModePills() {
    document.querySelectorAll('.alert-pill').forEach((btn) => {
        btn.classList.toggle('active', btn.dataset.alertMode === alertMode);
    });
}

function setAlertMode(mode) {
    if (!IS_MOBILE_DEVICE && (mode === 'vibrate' || mode === 'both')) {
        mode = 'sound';
    }
    alertMode = mode;
    localStorage.setItem('notex_alert_mode', mode);
    syncAlertModePills();

    if ((mode === 'vibrate' || mode === 'both') && navigator.vibrate) {
        navigator.vibrate([120, 60, 120]);
    }
    showToast(`Alert mode set to: ${mode.toUpperCase()}`, 'info');
}

function unlockAudioContext() {
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        if (!alarmAudioCtx) alarmAudioCtx = new AC();
        if (alarmAudioCtx.state === 'suspended') alarmAudioCtx.resume();
        return alarmAudioCtx;
    } catch {
        return null;
    }
}

window.addEventListener('pointerdown', unlockAudioContext, { passive: true });
window.addEventListener('keydown', unlockAudioContext, { passive: true });

function playSingleAlarmChime() {
    const ac = unlockAudioContext();
    if (!ac) return;
    try {
        const now = ac.currentTime;
        const notes = [880, 1174.66, 1318.51, 1760];
        notes.forEach((freq, idx) => {
            const osc = ac.createOscillator();
            const gain = ac.createGain();
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(freq, now + idx * 0.14);

            gain.gain.setValueAtTime(0.001, now + idx * 0.14);
            gain.gain.exponentialRampToValueAtTime(0.35, now + idx * 0.14 + 0.025);
            gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.14 + 0.34);

            osc.connect(gain);
            gain.connect(ac.destination);
            osc.start(now + idx * 0.14);
            osc.stop(now + idx * 0.14 + 0.36);
        });
    } catch {
        // Ignore browser autoplay blocks before gesture
    }
}

function stopAlarmLoopOnly() {
    if (alarmLoopId) {
        clearInterval(alarmLoopId);
        alarmLoopId = null;
    }
    if (alarmAutoStopTimer) {
        clearTimeout(alarmAutoStopTimer);
        alarmAutoStopTimer = null;
    }
    if (navigator.vibrate) navigator.vibrate(0);
}

function triggerAlarmAlert(info) {
    activeAlarmInfo = typeof info === 'string'
        ? { title: info, subtitle: 'NoteX Alarm', source: 'test', id: null }
        : info;

    const popup = document.getElementById('alarmPopup');
    const titleEl = document.getElementById('alarmPopupTitle');
    const subEl = document.getElementById('alarmPopupSub');
    if (titleEl) titleEl.innerText = activeAlarmInfo.title || 'Reminder Due!';
    if (subEl) subEl.innerText = activeAlarmInfo.subtitle || 'NoteX Alarm';
    if (popup) popup.style.display = 'flex';

    stopAlarmLoopOnly();

    const shouldPlaySound = alertMode === 'sound' || alertMode === 'both';
    const shouldVibrate = IS_MOBILE_DEVICE && (alertMode === 'vibrate' || alertMode === 'both');

    const pulse = () => {
        if (shouldPlaySound) playSingleAlarmChime();
        if (shouldVibrate && navigator.vibrate) navigator.vibrate([320, 140, 320, 140, 420]);
    };

    if (alertMode !== 'mute') {
        pulse();
        alarmLoopId = setInterval(pulse, 1900);
        alarmAutoStopTimer = setTimeout(() => stopAlarmLoopOnly(), 45000);
    }
}

async function clearReminderFromSystem(source, id, silent = false) {
    if (!id || (source !== 'note' && source !== 'task')) return;
    try {
        const url = source === 'note' ? `/api/notes/${id}/reminder` : `/api/tasks/${id}/reminder`;
        await fetch(url, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reminder_at: null }),
        });
    } catch {
        // Continue local UI cleanup even if offline
    }

    if (source === 'note') {
        const card = document.querySelector(`.card[data-id="${id}"]`);
        if (card) {
            card.dataset.reminder = '';
            card.querySelector('.note-reminder-chip')?.remove();
        }
    } else if (source === 'task') {
        const task = tasksList.find((t) => String(t.id) === String(id));
        if (task) task.reminder_at = null;
        renderTasksWorkspace();
    }

    renderUpcomingReminders();
    renderCalendar();
    if (!silent) showToast('Reminder completed & cleared ✓', 'success');
}

async function stopActiveAlarm() {
    const info = activeAlarmInfo;
    stopAlarmLoopOnly();
    const popup = document.getElementById('alarmPopup');
    if (popup) popup.style.display = 'none';
    activeAlarmInfo = null;

    if (info && info.id && (info.source === 'note' || info.source === 'task')) {
        await clearReminderFromSystem(info.source, info.id, false);
    }
}

async function snoozeActiveAlarm() {
    const info = activeAlarmInfo;
    stopAlarmLoopOnly();
    const popup = document.getElementById('alarmPopup');
    if (popup) popup.style.display = 'none';
    activeAlarmInfo = null;

    if (!info) return;
    const snoozeIso = new Date(Date.now() + 5 * 60 * 1000).toISOString();

    if (info.id && (info.source === 'note' || info.source === 'task')) {
        try {
            const url = info.source === 'note' ? `/api/notes/${info.id}/reminder` : `/api/tasks/${info.id}/reminder`;
            await fetch(url, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reminder_at: snoozeIso }),
            });
        } catch {
            // Fallback local snooze
        }

        if (info.source === 'note') {
            const card = document.querySelector(`.card[data-id="${info.id}"]`);
            if (card) {
                card.dataset.reminder = snoozeIso;
                const lbl = card.querySelector('.reminder-time-label');
                if (lbl) {
                    lbl.dataset.iso = snoozeIso;
                    lbl.innerText = formatShortDateTime(snoozeIso);
                }
            }
        } else {
            const task = tasksList.find((t) => String(t.id) === String(info.id));
            if (task) task.reminder_at = snoozeIso;
            renderTasksWorkspace();
        }
        renderUpcomingReminders();
        renderCalendar();
    } else {
        setTimeout(() => triggerAlarmAlert({ ...info, subtitle: 'Snoozed Alarm' }), 5 * 60 * 1000);
    }

    showToast(`Snoozed "${info.title}" for 5 minutes`, 'info');
}

function testAlarmSound() {
    if (alertMode === 'mute') {
        showToast('Alert mode is Muted. Switch to Sound or Vibrate first.', 'info');
        return;
    }
    triggerAlarmAlert({
        title: 'Test Reminder Alarm',
        subtitle: 'Click Stop Alarm to silence',
        source: 'test',
        id: null,
    });
}

// === LIVE COUNTDOWN FORMATTER ===
function formatLiveCountdown(targetTs, nowTs) {
    const diffSec = Math.floor((targetTs - nowTs) / 1000);
    if (diffSec <= 0) return '🔔 Ringing / Due!';
    if (diffSec < 60) return `in ${diffSec}s`;
    const mins = Math.floor(diffSec / 60);
    const secs = diffSec % 60;
    if (mins < 60) return `in ${mins}m ${secs}s`;
    const hrs = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hrs < 24) return `in ${hrs}h ${remMins}m`;
    const days = Math.floor(hrs / 24);
    return `in ${days}d ${hrs % 24}h`;
}

// === OVERRIDE UPCOMING REMINDERS WITH LIVE COUNTDOWN & 1-CLICK DONE ===
renderUpcomingReminders = function () {
    const listEl = document.getElementById('upcomingRemindersList');
    const badgeEl = document.getElementById('reminderCountBadge');
    if (!listEl) return;

    const reminders = getAllActiveReminders();
    if (badgeEl) badgeEl.innerText = reminders.length;

    if (reminders.length === 0) {
        listEl.innerHTML = '<p class="reminder-empty">No upcoming reminders set.</p>';
        return;
    }

    const now = Date.now();
    listEl.innerHTML = '';

    reminders.slice(0, 8).forEach((rem) => {
        const isDue = rem.ts <= now;
        const div = document.createElement('div');
        div.className = `reminder-item ${isDue ? 'due-now' : ''}`;
        div.onclick = () => {
            if (rem.source === 'note') openLinkedNote(rem.id);
            else {
                switchWorkspace('tasks');
                openTaskModal(rem.id);
            }
        };

        div.innerHTML = `
            <div style="display:flex; justify-content:space-between; align-items:center; gap:6px;">
                <div class="reminder-item-title" style="margin:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">
                    ${rem.source === 'task' ? '☑' : '📝'} ${escapeHtml(rem.title)}
                </div>
                <button type="button" class="circle-action restore-btn" style="width:24px;height:24px;font-size:12px;" title="Mark Done & Remove" onclick="event.stopPropagation(); clearReminderFromSystem('${rem.source}', '${rem.id}')">✓</button>
            </div>
            <div class="reminder-item-time" style="margin-top:4px;">
                <span>${formatShortDateTime(rem.reminder_at)}</span>
                <span class="live-countdown" data-target-ts="${rem.ts}" style="font-weight:700; color:${isDue ? 'var(--danger)' : 'var(--accent)'};">${formatLiveCountdown(rem.ts, now)}</span>
            </div>
        `;
        listEl.appendChild(div);
    });
};

// Lightweight 1-second countdown ticker (no DOM rebuild flicker)
function tickLiveCountdowns() {
    const now = Date.now();
    document.querySelectorAll('.live-countdown[data-target-ts]').forEach((el) => {
        const ts = Number(el.dataset.targetTs);
        if (!ts) return;
        el.innerText = formatLiveCountdown(ts, now);
        if (ts <= now) {
            el.style.color = 'var(--danger)';
            el.closest('.reminder-item')?.classList.add('due-now');
        }
    });
}

// === TIMEZONE-SAFE LOCAL DATETIME -> UTC ISO INTERCEPTOR ===
function localInputToIso(val) {
    if (!val || typeof val !== 'string' || !val.trim()) return '';
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

function formatAllCardReminderLabels() {
    document.querySelectorAll('.reminder-time-label[data-iso]').forEach((el) => {
        const iso = el.dataset.iso;
        if (iso) el.innerText = formatShortDateTime(iso);
    });
}

const _origFetch = window.fetch.bind(window);
window.fetch = async function (input, init) {
    try {
        if (typeof input === 'string' && input.startsWith('/api/') && init && init.body) {
            if (init.body instanceof FormData) {
                const rawRem = init.body.get('reminder_at');
                if (typeof rawRem === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(rawRem)) {
                    init.body.set('reminder_at', localInputToIso(rawRem));
                }
            } else if (typeof init.body === 'string' && init.body.startsWith('{')) {
                const parsed = JSON.parse(init.body);
                let modified = false;
                ['reminder_at', 'due_date'].forEach((field) => {
                    if (typeof parsed[field] === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(parsed[field])) {
                        parsed[field] = localInputToIso(parsed[field]);
                        modified = true;
                    }
                });
                if (modified) init.body = JSON.stringify(parsed);
            }
        }
    } catch {
        // Keep original request
    }
    return _origFetch(input, init);
};

// === REAL-TIME REMINDER ENGINE (1-SECOND PRECISION) ===
checkDueReminders = function () {
    tickLiveCountdowns();
    if (userPrefs.notifications_enabled === false) return;

    const reminders = getAllActiveReminders();
    const now = Date.now();
    let fired = {};
    try {
        fired = JSON.parse(localStorage.getItem(FIRED_REMINDERS_KEY) || '{}');
    } catch {
        fired = {};
    }

    let changed = false;

    reminders.forEach((rem) => {
        // Auto-clear very old reminders (>24h past)
        if (now - rem.ts >= 24 * 60 * 60 * 1000) {
            clearReminderFromSystem(rem.source, rem.id, true);
            return;
        }

        if (rem.ts <= now && !fired[rem.key]) {
            fired[rem.key] = true;
            changed = true;

            triggerAlarmAlert({
                title: rem.title,
                subtitle: `${rem.source === 'task' ? 'Task' : 'Note'} Reminder • ${formatShortDateTime(rem.reminder_at)}`,
                source: rem.source,
                id: rem.id,
            });
            showToast(`⏰ Reminder: ${rem.title}`, 'info');

            if ('Notification' in window && Notification.permission === 'granted') {
                try {
                    const notif = new Notification('NoteX Reminder ⏰', {
                        body: `${rem.source === 'task' ? 'Task' : 'Note'}: ${rem.title}`,
                        silent: alertMode === 'mute',
                        requireInteraction: true,
                    });
                    notif.onclick = () => {
                        window.focus();
                        stopActiveAlarm();
                    };
                } catch {
                    // Ignore OS notification errors
                }
            }
        }
    });

    if (changed) {
        try {
            localStorage.setItem(FIRED_REMINDERS_KEY, JSON.stringify(fired));
        } catch {
            // Ignore
        }
        renderUpcomingReminders();
    }
};

// === CLEAR REMINDER IMMEDIATELY WHEN TASK MARKED COMPLETED ===
const _p5UpdateTaskStatus = updateTaskStatus;
updateTaskStatus = async function (taskId, newStatus) {
    const task = tasksList.find((t) => String(t.id) === String(taskId));
    if (task && newStatus === 'completed') {
        task.reminder_at = null;
    }
    await _p5UpdateTaskStatus(taskId, newStatus);
    renderUpcomingReminders();
    renderCalendar();
};

// === FOCUS TIMER ALARM INTEGRATION ===
toggleTimer = function () {
    unlockAudioContext();
    if (timerId) {
        clearInterval(timerId);
        timerId = null;
        updateTimerUI();
    } else {
        timerId = setInterval(() => {
            if (timeLeft > 0) {
                timeLeft--;
                updateTimerUI();
            } else {
                clearInterval(timerId);
                timerId = null;
                updateTimerUI();
                triggerAlarmAlert({
                    title: 'Focus Timer Complete!',
                    subtitle: 'Great session — take a short break.',
                    source: 'timer',
                    id: null,
                });
                showToast('Focus session complete! Great work.', 'success');
            }
        }, 1000);
        updateTimerUI();
    }
};

// === SAFE EXPORT DOWNLOADER ===
exportDataFile = async function (format) {
    const url = format === 'json' ? '/api/export/json' : '/api/export/markdown';
    try {
        const res = await fetch(url);
        if (!res.ok) {
            showToast(
                res.status === 404
                    ? 'Server restart karein: npm start'
                    : `Export failed (${res.status})`,
                'error'
            );
            return;
        }
        const blob = await res.blob();
        const dlUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = dlUrl;
        const dateTag = new Date().toISOString().slice(0, 10);
        a.download = format === 'json' ? `notex-backup-${dateTag}.json` : `notex-export-${dateTag}.md`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(dlUrl);
        showToast(`${format.toUpperCase()} backup downloaded! ✓`, 'success');
    } catch {
        showToast('Server unreachable. Check if Node server is running.', 'error');
    }
};

// Boot Phase 6: 1-second real-time loop
window.addEventListener('DOMContentLoaded', () => {
    syncAlertModePills();
    formatAllCardReminderLabels();
    renderUpcomingReminders();
    setInterval(checkDueReminders, 1000);
});
// =========================================================
// PHASE 11: GLASSY OTP V4 ANIMATION + GOOGLE 1-CLICK AUTH
// =========================================================

let otpPendingEmail = '';
let otpPendingName = '';
let otpPendingPass = '';
let otpVerifying = false;
let otpResendTimer = null;

function setAuthErrorMsg(msg, targetId = 'authLiveError') {
    const el = document.getElementById(targetId);
    if (!el) return;
    if (!msg) {
        el.style.display = 'none';
        el.innerText = '';
    } else {
        el.innerText = msg;
        el.style.display = 'block';
    }
}

function resetOtpStageUI() {
    const stage = document.getElementById('otpMorphStage');
    const card = document.getElementById('glassyAuthCard');
    const badge = document.getElementById('glassyTopBadge');
    const footer = document.getElementById('otpFooterControls');
    const securePill = document.getElementById('otpSecurePill');
    const titleEl = document.getElementById('otpV4Title');
    const subEl = document.getElementById('otpV4Sub');

    if (stage) stage.className = 'otp-morph-stage';
    if (card) card.classList.remove('verified-glow');
    if (badge) badge.classList.remove('is-verified');
    if (footer) footer.style.display = 'flex';
    if (securePill) securePill.classList.remove('show');
    if (titleEl) titleEl.innerHTML = 'Verify Your Email';
    if (subEl) {
        subEl.innerHTML = `We've sent a 6-digit code to <strong id="otpTargetEmail">${escapeHtml(otpPendingEmail)}</strong>.<br>It'll auto-verify once entered.`;
    }
    document.querySelectorAll('.otp-digit-box').forEach((inp) => {
        inp.value = '';
        inp.disabled = false;
        inp.classList.remove('filled');
    });
    setAuthErrorMsg('', 'otpLiveError');
}

function startResendCooldown(seconds = 30) {
    const btn = document.getElementById('otpResendBtn');
    if (!btn) return;
    clearInterval(otpResendTimer);
    let left = seconds;
    btn.disabled = true;
    btn.innerText = `Resend (${left}s)`;
    otpResendTimer = setInterval(() => {
        left--;
        if (left <= 0) {
            clearInterval(otpResendTimer);
            btn.disabled = false;
            btn.innerText = 'Resend';
        } else {
            btn.innerText = `Resend (${left}s)`;
        }
    }, 1000);
}

async function handleOtpRegisterStart(e) {
    e.preventDefault();
    setAuthErrorMsg('', 'authLiveError');

    const name = (document.getElementById('regNameInput')?.value || '').trim();
    const email = (document.getElementById('regEmailInput')?.value || '').trim().toLowerCase();
    const password = (document.getElementById('regPasswordInput')?.value || '').trim();
    const btn = document.getElementById('sendOtpBtn');

    if (btn) {
        btn.disabled = true;
        btn.innerText = 'Sending 6-Digit Code...';
    }

    try {
        const res = await fetch('/auth/send-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ name, email, password }),
        });
        const data = await res.json();
        if (!res.ok) {
            setAuthErrorMsg(data.error || 'Could not send OTP.', 'authLiveError');
            return;
        }

        otpPendingEmail = email;
        otpPendingName = name;
        otpPendingPass = password;

        document.getElementById('authFormsView').style.display = 'none';
        document.getElementById('otpVerifyView').style.display = 'block';
        resetOtpStageUI();
        startResendCooldown(30);

        const firstBox = document.querySelector('.otp-digit-box[data-idx="0"]');
        setTimeout(() => firstBox?.focus(), 120);
        showToast('6-digit verification code sent to your inbox! ✉️', 'success');
    } catch {
        setAuthErrorMsg('Network error sending verification code.', 'authLiveError');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerText = 'Send Verification Code';
        }
    }
}

async function resendOtpCode() {
    if (!otpPendingEmail || !otpPendingName || !otpPendingPass) return;
    setAuthErrorMsg('', 'otpLiveError');
    const btn = document.getElementById('otpResendBtn');
    if (btn) {
        btn.disabled = true;
        btn.innerText = 'Sending...';
    }
    try {
        const res = await fetch('/auth/send-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                name: otpPendingName,
                email: otpPendingEmail,
                password: otpPendingPass,
            }),
        });
        const data = await res.json();
        if (!res.ok) {
            setAuthErrorMsg(data.error || 'Resend failed.', 'otpLiveError');
            if (btn) {
                btn.disabled = false;
                btn.innerText = 'Resend';
            }
            return;
        }
        startResendCooldown(30);
        showToast('Fresh OTP sent to your email ✓', 'success');
    } catch {
        setAuthErrorMsg('Network error resending OTP.', 'otpLiveError');
    }
}

function backToRegisterForm() {
    clearInterval(otpResendTimer);
    document.getElementById('otpVerifyView').style.display = 'none';
    document.getElementById('authFormsView').style.display = 'block';
    setAuthErrorMsg('', 'authLiveError');
}

// Emerald Spark & Geometric Particle Burst (Glassy OTP V4)
function fireEmeraldBurst() {
    const canvas = document.getElementById('otpBurstCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const cx = canvas.width / 2;
    const cy = canvas.height / 2;
    const colors = ['#34d399', '#10b981', '#6ee7b7', '#a7f3d0', '#38bdf8', '#ffffff'];

    const particles = Array.from({ length: 46 }, () => {
        const angle = Math.random() * Math.PI * 2;
        const speed = 2.2 + Math.random() * 5.2;
        return {
            x: cx,
            y: cy,
            vx: Math.cos(angle) * speed,
            vy: Math.sin(angle) * speed,
            size: 2.5 + Math.random() * 4.5,
            rot: Math.random() * Math.PI * 2,
            vrot: (Math.random() - 0.5) * 0.25,
            shape: Math.floor(Math.random() * 3), // 0=dot, 1=square, 2=triangle
            color: colors[Math.floor(Math.random() * colors.length)],
            alpha: 1,
            decay: 0.018 + Math.random() * 0.016,
        };
    });

    function drawFrame() {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        let alive = false;
        particles.forEach((p) => {
            if (p.alpha <= 0) return;
            alive = true;
            p.x += p.vx;
            p.y += p.vy;
            p.vx *= 0.94;
            p.vy *= 0.94;
            p.rot += p.vrot;
            p.alpha = Math.max(0, p.alpha - p.decay);

            ctx.save();
            ctx.globalAlpha = p.alpha;
            ctx.translate(p.x, p.y);
            ctx.rotate(p.rot);
            ctx.fillStyle = p.color;
            ctx.shadowColor = p.color;
            ctx.shadowBlur = 8;

            if (p.shape === 0) {
                ctx.beginPath();
                ctx.arc(0, 0, p.size * 0.6, 0, Math.PI * 2);
                ctx.fill();
            } else if (p.shape === 1) {
                ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
            } else {
                ctx.beginPath();
                ctx.moveTo(0, -p.size * 0.7);
                ctx.lineTo(p.size * 0.65, p.size * 0.6);
                ctx.lineTo(-p.size * 0.65, p.size * 0.6);
                ctx.closePath();
                ctx.fill();
            }
            ctx.restore();
        });
        if (alive) requestAnimationFrame(drawFrame);
        else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }

    requestAnimationFrame(drawFrame);
}

function playVerifiedSuccessAnimation(headlineSub = "Your email has been verified.<br>You're all set to continue.") {
    const stage = document.getElementById('otpMorphStage');
    const card = document.getElementById('glassyAuthCard');
    const badge = document.getElementById('glassyTopBadge');
    const badgeSvg = document.getElementById('glassyBadgeSvg');
    const titleEl = document.getElementById('otpV4Title');
    const subEl = document.getElementById('otpV4Sub');
    const footer = document.getElementById('otpFooterControls');
    const securePill = document.getElementById('otpSecurePill');

    if (stage) {
        stage.classList.remove('stage-grid');
        stage.classList.add('stage-converge');
    }

    setTimeout(() => {
        fireEmeraldBurst();
        if (stage) stage.classList.add('stage-verified');
        if (card) card.classList.add('verified-glow');
        if (badge) badge.classList.add('is-verified');
        if (badgeSvg) {
            badgeSvg.innerHTML = '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path><polyline points="9 12 11 14 15 10"></polyline>';
        }
        if (titleEl) titleEl.innerHTML = 'Verified <span class="accent-ok">Successfully</span>';
        if (subEl) subEl.innerHTML = headlineSub;
        if (footer) footer.style.display = 'none';
        if (securePill) securePill.classList.add('show');
    }, 360);

    setTimeout(() => {
        window.location.href = '/';
    }, 1850);
}

async function triggerOtpAutoVerify(otpCode) {
    if (otpVerifying) return;
    otpVerifying = true;
    setAuthErrorMsg('', 'otpLiveError');

    const stage = document.getElementById('otpMorphStage');
    const boxes = document.querySelectorAll('.otp-digit-box');
    boxes.forEach((b) => (b.disabled = true));

    // Step 1: Morph 1x6 row into connected 3x2 glowing circuit grid
    if (stage) stage.classList.add('stage-grid');

    const startTime = Date.now();
    try {
        const res = await fetch('/auth/verify-otp', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ email: otpPendingEmail, otp: otpCode }),
        });
        const data = await res.json();

        // Let the circuit grid animation breathe for at least 950ms so it feels crisp
        const elapsed = Date.now() - startTime;
        if (elapsed < 950) {
            await new Promise((r) => setTimeout(r, 950 - elapsed));
        }

        if (!res.ok) {
            if (stage) {
                stage.classList.remove('stage-grid');
                stage.classList.add('stage-error');
            }
            setAuthErrorMsg(data.error || 'Incorrect OTP. Try again.', 'otpLiveError');
            setTimeout(() => {
                if (stage) stage.classList.remove('stage-error');
                boxes.forEach((b) => {
                    b.disabled = false;
                    b.value = '';
                    b.classList.remove('filled');
                });
                boxes[0]?.focus();
                otpVerifying = false;
            }, 520);
            return;
        }

        playVerifiedSuccessAnimation(
            data.isTemp
                ? "Temporary session verified.<br>Account auto-deletes on logout."
                : "Your Gmail has been verified.<br>You're all set to continue."
        );
    } catch {
        if (stage) stage.classList.remove('stage-grid');
        setAuthErrorMsg('Network error verifying OTP.', 'otpLiveError');
        boxes.forEach((b) => (b.disabled = false));
        otpVerifying = false;
    }
}

function initOtpDigitInputs() {
    const boxes = Array.from(document.querySelectorAll('.otp-digit-box'));
    if (!boxes.length) return;

    boxes.forEach((box, idx) => {
        box.addEventListener('input', (e) => {
            const digits = e.target.value.replace(/\D/g, '');
            if (!digits) {
                e.target.value = '';
                e.target.classList.remove('filled');
                return;
            }

            // Support pasting full 6 digits into any box
            if (digits.length > 1) {
                digits.slice(0, 6).split('').forEach((ch, i) => {
                    if (boxes[i]) {
                        boxes[i].value = ch;
                        boxes[i].classList.add('filled');
                    }
                });
                const combined = boxes.map((b) => b.value).join('');
                if (combined.length === 6) triggerOtpAutoVerify(combined);
                else boxes[Math.min(digits.length, 5)]?.focus();
                return;
            }

            e.target.value = digits[0];
            e.target.classList.add('filled');
            if (idx < boxes.length - 1) {
                boxes[idx + 1].focus();
            }

            const code = boxes.map((b) => b.value).join('');
            if (code.length === 6) {
                triggerOtpAutoVerify(code);
            }
        });

        box.addEventListener('keydown', (e) => {
            if (e.key === 'Backspace' && !box.value && idx > 0) {
                boxes[idx - 1].value = '';
                boxes[idx - 1].classList.remove('filled');
                boxes[idx - 1].focus();
            }
        });

        box.addEventListener('paste', (e) => {
            e.preventDefault();
            const pasted = (e.clipboardData?.getData('text') || '').replace(/\D/g, '').slice(0, 6);
            if (!pasted) return;
            pasted.split('').forEach((ch, i) => {
                if (boxes[i]) {
                    boxes[i].value = ch;
                    boxes[i].classList.add('filled');
                }
            });
            const code = boxes.map((b) => b.value).join('');
            if (code.length === 6) triggerOtpAutoVerify(code);
            else boxes[Math.min(pasted.length, 5)]?.focus();
        });
    });
}

// === 1-CLICK SIGN IN WITH GOOGLE HANDLER ===
async function handleGoogleCredentialResponse(response) {
    if (!response?.credential) return;
    setAuthErrorMsg('', 'authLiveError');

    try {
        const res = await fetch('/auth/google', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ credential: response.credential }),
        });
        const data = await res.json();
        if (!res.ok) {
            setAuthErrorMsg(data.error || 'Google Sign-In failed.', 'authLiveError');
            return;
        }

        // Play the Glassy V4 Verified Success Animation before entering workspace
        document.getElementById('authFormsView').style.display = 'none';
        document.getElementById('otpVerifyView').style.display = 'block';
        document.getElementById('otpBoxesLayer').style.display = 'none';
        document.getElementById('otpCircuitSvg').style.display = 'none';
        playVerifiedSuccessAnimation(
            `Welcome back, <strong>${escapeHtml(data.name || 'User')}</strong>.<br>Signed in securely with Google.`
        );
    } catch {
        setAuthErrorMsg('Network error during Google Sign-In.', 'authLiveError');
    }
}

function initGoogleSignInButton() {
    const wrapper = document.getElementById('authWrapper');
    const btnHost = document.getElementById('googleSignInBtn');
    const clientId = (wrapper?.dataset.googleClientId || '').trim();
    if (!clientId || !btnHost) return;

    const tryRender = (tries = 0) => {
        if (window.google?.accounts?.id) {
            window.google.accounts.id.initialize({
                client_id: clientId,
                callback: handleGoogleCredentialResponse,
            });
            window.google.accounts.id.renderButton(btnHost, {
                theme: 'filled_black',
                size: 'large',
                shape: 'pill',
                width: 320,
                text: 'continue_with',
            });
        } else if (tries < 25) {
            setTimeout(() => tryRender(tries + 1), 200);
        }
    };
    tryRender();
}

window.addEventListener('DOMContentLoaded', () => {
    initOtpDigitInputs();
    initGoogleSignInButton();
});
// =========================================================
// FINAL CLEAN PATCH: V3 TRIANGLE MORPH, SIGN-IN, AI & FIXES
// =========================================================
(function () {
    // 1. Remove old Accent / Privacy overrides
    document.body.classList.remove('privacy-blur');
    localStorage.removeItem('notex_privacy');
    localStorage.removeItem('notex_accent');
    ['--accent', '--accent-2', '--btn-grad', '--tag-bg', '--tag-text', '--border-strong', '--neon-glow'].forEach((v) => {
        document.documentElement.style.removeProperty(v);
        document.body.style.removeProperty(v);
    });

    window.applyAccentColor = function () {};
    window.pickAccentColor = function () {};
    window.applyPrivacyMode = function () {
        document.body.classList.remove('privacy-blur');
    };
    window.switchEditorMode = function () {
        editorMode = 'rich';
    };

    // 2. Working Clear Formatting Button
    window.cleanEditorFormatting = function () {
        if (!quill) return;
        const range = quill.getSelection();
        if (range && range.length > 0) {
            quill.removeFormat(range.index, range.length, 'user');
            quill.formatLine(range.index, range.length, {
                header: false,
                list: false,
                blockquote: false,
                'code-block': false,
            });
            showToast('Selected formatting cleared ✓', 'info');
        } else {
            const plain = quill.getText();
            if (!plain.trim()) return;
            quill.setText(plain, 'user');
            showToast('All formatting cleared ✓', 'info');
        }
        updateEditorMetrics();
        scheduleAutosave();
    };

    // 3. Working Analytics Refresh
    window.loadAnalyticsDashboard = async function (fromUserClick = false) {
        const btn = document.getElementById('anRefreshBtn');
        if (btn && fromUserClick) {
            btn.disabled = true;
            btn.innerText = 'Refreshing...';
        }
        try {
            const res = await fetch(`/api/analytics?t=${Date.now()}`, { cache: 'no-store' });
            if (!res.ok) throw new Error();
            const data = await res.json();
            const s = data.summary || {};

            const setTxt = (id, val) => {
                const el = document.getElementById(id);
                if (el) el.innerText = val;
            };

            setTxt('anActiveNotes', s.activeNotes ?? 0);
            setTxt('anNoteSplit', `${s.richNotes ?? 0} Rich • ${s.checklistNotes ?? 0} Checklists`);
            setTxt('anTotalWords', (s.totalWords ?? 0).toLocaleString());
            setTxt('anArchiveTrash', `${s.archivedNotes ?? 0} Archived • ${s.trashedNotes ?? 0} Trash`);
            setTxt('anTotalLinks', s.totalLinks ?? 0);
            setTxt('anFavCount', `${s.favoriteNotes ?? 0} Favorites`);
            setTxt('anCompletionRate', `${s.completionRate ?? 0}%`);
            setTxt('anTotalTasksSub', `${s.totalTasks ?? 0} Total Tasks`);

            const cats = data.categories || {};
            renderHorizontalBars('anCategoryBars', [
                { label: 'Work', count: cats.Work || 0 },
                { label: 'Dev', count: cats.Dev || 0, fillClass: 'fill-emerald' },
                { label: 'Personal', count: cats.Personal || 0, fillClass: 'fill-amber' },
            ]);

            const ts = data.taskStatus || {};
            renderHorizontalBars('anTaskStatusBars', [
                { label: 'To Do', count: ts.todo || 0 },
                { label: 'In Progress', count: ts.in_progress || 0, fillClass: 'fill-amber' },
                { label: 'Completed', count: ts.completed || 0, fillClass: 'fill-emerald' },
            ]);

            const tp = data.taskPriority || {};
            renderHorizontalBars('anTaskPriorityBars', [
                { label: 'High Priority', count: tp.high || 0, fillClass: 'fill-danger' },
                { label: 'Medium Priority', count: tp.medium || 0, fillClass: 'fill-amber' },
                { label: 'Low Priority', count: tp.low || 0, fillClass: 'fill-emerald' },
            ]);

            render7DayActivity(data.activity7d || []);
            if (fromUserClick) showToast('Analytics refreshed ✓', 'success');
        } catch {
            showToast('Could not load analytics data.', 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerText = '↻ Refresh';
            }
        }
    };

    // 4. Clean Settings & Admin Manage Users
    window.loadAdminUsers = async function (showFeedback = false) {
        const box = document.getElementById('adminUsersList');
        if (!box) return;
        try {
            const res = await fetch(`/api/admin/users?t=${Date.now()}`, { cache: 'no-store' });
            if (!res.ok) throw new Error();
            const users = await res.json();

            if (!users.length) {
                box.innerHTML = '<p class="settings-hint">No other user accounts registered yet.</p>';
                if (showFeedback) showToast('Users list updated ✓', 'info');
                return;
            }

            box.innerHTML = users
                .map(
                    (u) => `
                    <div class="admin-user-row" data-admin-user-id="${u.id}">
                        <div class="admin-user-meta">
                            <span class="user-avatar">${escapeHtml((u.name || 'U').charAt(0).toUpperCase())}</span>
                            <div class="admin-user-info">
                                <strong>${escapeHtml(u.name)}</strong>
                                <small>${escapeHtml(u.email)}</small>
                            </div>
                        </div>
                        <div class="admin-user-stats">
                            <span class="badge-pill">${u.notes_count} Notes</span>
                            <span class="badge-pill">${u.tasks_count} Tasks</span>
                            <button type="button" class="btn-danger" style="padding:7px 14px; font-size:12px;" onclick="confirmDeleteUserByAdmin(${u.id}, '${escapeHtml(u.name).replace(/'/g, "\\'")}')">Delete User</button>
                        </div>
                    </div>
                `
                )
                .join('');

            if (showFeedback) showToast('Users list updated ✓', 'success');
        } catch {
            box.innerHTML = '<p class="settings-hint">Could not load users list.</p>';
        }
    };

    window.confirmDeleteUserByAdmin = function (userId, userName) {
        openConfirm(
            'Delete User Permanently?',
            `Delete "${userName}" along with all of their notes, tasks, and links? This cannot be undone.`,
            async () => {
                try {
                    const res = await fetch(`/api/admin/users/${userId}`, { method: 'DELETE' });
                    const data = await res.json();
                    if (!res.ok) {
                        showToast(data.error || 'Failed to delete user.', 'error');
                        return;
                    }
                    showToast(`User "${userName}" deleted permanently ✓`, 'success');
                    setTimeout(() => window.location.reload(), 500);
                } catch {
                    showToast('Network error deleting user.', 'error');
                }
            },
            'Delete User'
        );
    };

    window.loadSettingsData = async function (silent = false) {
        try {
            const res = await fetch(`/api/settings?t=${Date.now()}`, { cache: 'no-store' });
            if (!res.ok) return;
            const u = await res.json();
            settingsLoadedOnce = true;

            userPrefs = {
                theme_pref: u.theme_pref || 'dark',
                default_category: u.default_category || 'Work',
                notifications_enabled: u.notifications_enabled !== false,
            };

            localStorage.setItem('notex_default_cat', userPrefs.default_category);
            applyThemePreference(userPrefs.theme_pref);

            const nameInp = document.getElementById('setProfileName');
            const emailInp = document.getElementById('setProfileEmail');
            if (nameInp) nameInp.value = u.name || '';
            if (emailInp) {
                emailInp.value = u.email || '';
                emailInp.readOnly = Boolean(u.isMasterAdmin);
            }

            const themeSel = document.getElementById('setThemePref');
            const catSel = document.getElementById('setDefaultCat');
            const notifChk = document.getElementById('setNotifEnabled');
            if (themeSel) themeSel.value = userPrefs.theme_pref;
            if (catSel) catSel.value = userPrefs.default_category;
            if (notifChk) notifChk.checked = userPrefs.notifications_enabled;

            if (document.getElementById('adminUsersList')) {
                window.loadAdminUsers(false);
            }
        } catch {
            if (!silent) showToast('Failed to load settings.', 'error');
        }
    };

    window.savePreferencesSettings = async function (e) {
        e.preventDefault();
        const btn = document.getElementById('setPrefsBtn');
        const payload = {
            theme_pref: document.getElementById('setThemePref')?.value || 'dark',
            default_category: document.getElementById('setDefaultCat')?.value || 'Work',
            notifications_enabled: Boolean(document.getElementById('setNotifEnabled')?.checked),
        };

        if (btn) {
            btn.disabled = true;
            btn.innerText = 'Saving...';
        }
        try {
            const res = await fetch('/api/settings/preferences', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const data = await res.json();
            if (!res.ok) {
                showToast(data.error || 'Could not save preferences.', 'error');
                return;
            }
            userPrefs = { ...userPrefs, ...data.preferences };
            localStorage.setItem('notex_default_cat', userPrefs.default_category);
            applyThemePreference(userPrefs.theme_pref);
            showToast('Preferences saved! ✓', 'success');
        } catch {
            showToast('Network error saving preferences.', 'error');
        } finally {
            if (btn) {
                btn.disabled = false;
                btn.innerText = 'Save Preferences';
            }
        }
    };

    // 5. Strict Permanent Note Delete
    window.requestPermanentDelete = function (btn) {
        const card = btn.closest('.card');
        if (!card || !card.dataset.id) {
            showToast('Invalid note ID. Refresh page and try again.', 'error');
            return;
        }
        const noteId = card.dataset.id;
        const title = card.querySelector('.title')?.innerText || 'this note';
        openConfirm(
            'Delete Forever?',
            `Permanently delete "${title}"? This cannot be undone.`,
            async () => {
                try {
                    const res = await fetch(`/api/notes/${noteId}`, { method: 'DELETE' });
                    const data = await res.json().catch(() => ({}));
                    if (res.ok) {
                        selectedNoteIds.delete(noteId);
                        card.remove();
                        recalculateStats();
                        updateBulkBarUI();
                        applyFilters();
                        renderUpcomingReminders();
                        renderCalendar();
                        showToast('Note permanently deleted ✓', 'success');
                    } else {
                        showToast(data.error || 'Failed to delete note.', 'error');
                    }
                } catch {
                    showToast('Network error deleting note.', 'error');
                }
            },
            'Delete Forever'
        );
    };

    // 6. Strict Owner-Only Live Alarms (No Old Login Rings)
    const userId = String(document.body.dataset.userId || '').trim();
    const bootTs = Date.now();
    const firedKey = `notex_fired_v3_${userId || 'guest'}`;

    window.getAllActiveReminders = function () {
        const items = [];
        const cutoff = bootTs - 60000;

        document.querySelectorAll('.card').forEach((card) => {
            if (card.dataset.trashed === 'true' || !card.dataset.reminder || !card.dataset.id) return;
            const ownerId = String(card.dataset.owner || '').trim();
            if (userId && ownerId && ownerId !== userId) return;

            const ts = new Date(card.dataset.reminder).getTime();
            if (Number.isNaN(ts) || ts < cutoff) return;

            items.push({
                key: `note-${card.dataset.id}-${card.dataset.reminder}`,
                source: 'note',
                id: card.dataset.id,
                title: card.querySelector('.title')?.innerText || 'Untitled Note',
                reminder_at: card.dataset.reminder,
                ts,
            });
        });

        (tasksList || []).forEach((task) => {
            if (task.status === 'completed' || !task.reminder_at) return;
            if (userId && task.user_id && String(task.user_id) !== userId) return;

            const ts = new Date(task.reminder_at).getTime();
            if (Number.isNaN(ts) || ts < cutoff) return;

            items.push({
                key: `task-${task.id}-${task.reminder_at}`,
                source: 'task',
                id: task.id,
                title: task.title || 'Task',
                reminder_at: task.reminder_at,
                ts,
            });
        });

        return items.sort((a, b) => a.ts - b.ts);
    };

    window.checkDueReminders = function () {
        tickLiveCountdowns();
        if (userPrefs.notifications_enabled === false) return;

        const reminders = window.getAllActiveReminders();
        const now = Date.now();
        let fired = {};
        try {
            fired = JSON.parse(localStorage.getItem(firedKey) || '{}');
        } catch {
            fired = {};
        }

        let changed = false;
        reminders.forEach((rem) => {
            if (rem.ts <= now && !fired[rem.key]) {
                fired[rem.key] = true;
                changed = true;
                triggerAlarmAlert({
                    title: rem.title,
                    subtitle: `${rem.source === 'task' ? 'Task' : 'Note'} Reminder • ${formatShortDateTime(rem.reminder_at)}`,
                    source: rem.source,
                    id: rem.id,
                });
                showToast(`⏰ Reminder: ${rem.title}`, 'info');
            }
        });

        if (changed) {
            try {
                localStorage.setItem(firedKey, JSON.stringify(fired));
            } catch {}
            renderUpcomingReminders();
        }
    };

    // 7. Auto-Contrast Note Text (Day <-> Night)
    function getHexLuminance(colorStr) {
        if (!colorStr) return null;
        const s = String(colorStr).trim().toLowerCase();
        let r, g, b;
        if (s === 'white' || s === '#fff') return 1;
        if (s === 'black' || s === '#000') return 0;
        if (/^#[0-9a-f]{6}$/i.test(s)) {
            r = parseInt(s.slice(1, 3), 16);
            g = parseInt(s.slice(3, 5), 16);
            b = parseInt(s.slice(5, 7), 16);
        } else if (/^#[0-9a-f]{3}$/i.test(s)) {
            r = parseInt(s[1] + s[1], 16);
            g = parseInt(s[2] + s[2], 16);
            b = parseInt(s[3] + s[3], 16);
        } else {
            const m = s.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
            if (!m) return null;
            r = Number(m[1]);
            g = Number(m[2]);
            b = Number(m[3]);
        }
        return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
    }

    function resolveSmartTextColor(rawTxt, isDark) {
        if (!rawTxt || !rawTxt.trim()) return '';
        const lum = getHexLuminance(rawTxt);
        if (lum === null) return rawTxt;
        if (isDark && lum < 0.42) return '';
        if (!isDark && lum > 0.62) return '';
        return rawTxt;
    }

    function autoAdjustNoteTextColors() {
        const isDark = document.body.classList.contains('dark');
        document.querySelectorAll('.card').forEach((card) => {
            const safeTxt = resolveSmartTextColor(card.dataset.txt || '', isDark);
            card.style.setProperty('--note-txt', safeTxt || 'var(--text)');
            card.querySelectorAll('.title, .text, .task-text, .todo-list').forEach((el) => {
                el.style.setProperty('color', safeTxt || 'var(--text)', 'important');
            });
        });

        const viewBox = document.getElementById('viewModalBox');
        if (viewBox && activeViewCard) {
            const safeTxt = resolveSmartTextColor(activeViewCard.dataset.txt || '', isDark);
            viewBox.style.color = safeTxt || 'var(--text)';
        }

        const qEd = document.querySelector('#quillEditor .ql-editor');
        const titleInp = document.getElementById('titleInput');
        if (qEd) {
            const safeEdTxt = resolveSmartTextColor(selectedTextColor || '', isDark);
            qEd.style.color = safeEdTxt || 'var(--text)';
            if (titleInp) titleInp.style.color = safeEdTxt || 'var(--text)';
        }
    }

    const prevToggleDark = window.toggleDark;
    window.toggleDark = function () {
        prevToggleDark();
        autoAdjustNoteTextColors();
    };

    const prevApplyThemePref = window.applyThemePreference;
    window.applyThemePreference = function (pref) {
        prevApplyThemePref(pref);
        autoAdjustNoteTextColors();
    };

    const prevOpenNoteView = window.openNoteView;
    window.openNoteView = function (card, event) {
        prevOpenNoteView(card, event);
        autoAdjustNoteTextColors();
    };

    const prevApplyEditorPreview = window.applyEditorPreviewColor;
    window.applyEditorPreviewColor = function () {
        prevApplyEditorPreview();
        autoAdjustNoteTextColors();
    };

    // 8. Full Gemini AI Assistant (Expand, Hinglish, Q&A, Custom Ask AI)
    async function runFullAiAssist(action, customPrompt = '') {
        const title = (document.getElementById('titleInput')?.value || '').trim();
        const content = getCurrentEditorTextForAi();

        if (action === 'custom' && !customPrompt.trim()) {
            return showToast('Type what you want Gemini AI to do first.', 'error');
        }
        if (action !== 'custom' && !title && !content) {
            return showToast('Write a title or note content first.', 'error');
        }

        const panel = document.getElementById('aiResultPanel');
        const titleEl = document.getElementById('aiResultTitle');
        const engineEl = document.getElementById('aiEngineBadge');
        const bodyEl = document.getElementById('aiResultBody');
        const footerEl = document.getElementById('aiResultFooter');

        const titlesMap = {
            summarize: '✨ Note Summary',
            expand: '📝 Expanded Note',
            translate: '🇮🇳 Easy Hinglish Explanation',
            study_qa: '🎓 Study Q&A Revision',
            extract_tasks: '✅ Extracted Action Tasks',
            suggest_tags: '🏷️ Suggested Tags',
            polish: '🪄 Polished Writing',
            custom: `✨ Gemini: ${customPrompt.slice(0, 42)}`,
        };

        panel.style.display = 'flex';
        titleEl.innerText = titlesMap[action] || '✨ Gemini AI';
        engineEl.innerText = 'Thinking...';
        bodyEl.innerHTML = '<span class="conn-empty">Gemini AI is generating response...</span>';
        footerEl.innerHTML = '';

        try {
            const res = await fetch('/api/ai/assist', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action, title, content, prompt: customPrompt }),
            });
            const data = await res.json();
            if (!res.ok) {
                bodyEl.innerText = data.error || 'AI request failed.';
                engineEl.innerText = 'Error';
                return;
            }

            lastAiOutput = { action, data };
            engineEl.innerText = data.engine || 'Gemini Live AI';
            bodyEl.innerHTML = '';
            footerEl.innerHTML = '';

            if (['expand', 'translate', 'study_qa', 'custom', 'polish'].includes(action)) {
                const cleanHtml = sanitizeHtml(data.polishedHtml || '');
                const preview = document.createElement('div');
                preview.className = 'rich-render ai-polish-preview';
                preview.innerHTML = cleanHtml;
                bodyEl.appendChild(preview);

                if (document.getElementById('noteType')?.value !== 'checklist') {
                    const appendBtn = document.createElement('button');
                    appendBtn.type = 'button';
                    appendBtn.className = 'btn-small';
                    appendBtn.innerText = '+ Append to Note';
                    appendBtn.onclick = () => {
                        const existing = getEditorHtmlContent();
                        setEditorHtmlContent(`${existing}<p><br></p>${cleanHtml}`);
                        scheduleAutosave();
                        showToast('AI content added to note! ✨', 'success');
                    };

                    const replaceBtn = document.createElement('button');
                    replaceBtn.type = 'button';
                    replaceBtn.className = 'btn-small secondary';
                    replaceBtn.innerText = 'Replace Note';
                    replaceBtn.onclick = () => {
                        setEditorHtmlContent(cleanHtml);
                        scheduleAutosave();
                        showToast('Note replaced with AI output! ✓', 'success');
                    };
                    footerEl.append(appendBtn, replaceBtn);
                }
                return;
            }

            if (action === 'summarize') {
                const bullets = Array.isArray(data.bullets) && data.bullets.length ? data.bullets : [data.summary];
                const ul = document.createElement('ul');
                bullets.forEach((b) => {
                    const li = document.createElement('li');
                    li.innerText = b;
                    ul.appendChild(li);
                });
                bodyEl.appendChild(ul);
                if (document.getElementById('noteType')?.value !== 'checklist') {
                    const btn = document.createElement('button');
                    btn.type = 'button';
                    btn.className = 'btn-small';
                    btn.innerText = '+ Insert Summary at Top';
                    btn.onclick = insertAiSummaryToEditor;
                    footerEl.appendChild(btn);
                }
            } else if (action === 'extract_tasks') {
                const tasks = Array.isArray(data.tasks) ? data.tasks : [];
                if (!tasks.length) {
                    bodyEl.innerHTML = '<span class="conn-empty">No action items detected.</span>';
                } else {
                    tasks.forEach((t) => {
                        const row = document.createElement('div');
                        row.className = 'ai-task-row';
                        row.innerHTML = `<span>☑ ${escapeHtml(t.title)}</span><span class="priority-badge p-${t.priority || 'medium'}">${escapeHtml(t.priority || 'medium')}</span>`;
                        bodyEl.appendChild(row);
                    });
                    const addBtn = document.createElement('button');
                    addBtn.type = 'button';
                    addBtn.className = 'btn-small';
                    addBtn.innerText = `+ Add ${tasks.length} Tasks to Board`;
                    addBtn.onclick = () => addExtractedTasksToKanban(tasks, addBtn);
                    footerEl.appendChild(addBtn);
                }
            } else if (action === 'suggest_tags') {
                const tags = Array.isArray(data.tags) ? data.tags : [];
                if (!tags.length) {
                    bodyEl.innerHTML = '<span class="conn-empty">No tags suggested.</span>';
                } else {
                    const wrap = document.createElement('div');
                    wrap.className = 'conn-chips';
                    tags.forEach((tg) => {
                        const chip = document.createElement('button');
                        chip.type = 'button';
                        chip.className = 'mini-tag';
                        chip.innerText = `#${tg}`;
                        chip.onclick = () => applyAiSuggestedTags([tg]);
                        wrap.appendChild(chip);
                    });
                    bodyEl.appendChild(wrap);
                    const applyAll = document.createElement('button');
                    applyAll.type = 'button';
                    applyAll.className = 'btn-small';
                    applyAll.innerText = '+ Apply All Tags';
                    applyAll.onclick = () => applyAiSuggestedTags(tags);
                    footerEl.appendChild(applyAll);
                }
            }
        } catch {
            bodyEl.innerText = 'Network error connecting to Gemini AI.';
            engineEl.innerText = 'Error';
        }
    }

    window.runAiAssist = function (action) {
        return runFullAiAssist(action);
    };

    window.runCustomAiPrompt = function () {
        const inp = document.getElementById('aiCustomPrompt');
        const q = (inp?.value || '').trim();
        if (!q) return showToast('Ask AI box mein apna prompt likhein.', 'error');
        runFullAiAssist('custom', q);
    };

    // 9. Glassy V3 Corner-Triangle Morph (60FPS, Zero Lag)
    let currentAuthMode = 'login';
    let v3MorphRunning = false;

    function updateV3AuthChrome(mode) {
        const heading = document.getElementById('v3AuthHeading');
        const sub = document.getElementById('v3AuthSub');
        const footer = document.getElementById('v3SwitchFooter');
        const loginForm = document.getElementById('loginForm');
        const regForm = document.getElementById('registerForm');

        document.getElementById('loginTabBtn')?.classList.toggle('active', mode === 'login');
        document.getElementById('regTabBtn')?.classList.toggle('active', mode === 'register');
        if (loginForm) loginForm.style.display = mode === 'login' ? 'flex' : 'none';
        if (regForm) regForm.style.display = mode === 'register' ? 'flex' : 'none';

        if (heading) {
            heading.innerHTML = mode === 'login' ? 'Welcome <span>Back</span>' : 'Create <span>Account</span>';
        }
        if (sub) {
            sub.innerText =
                mode === 'login'
                    ? 'Enter your credentials to access your NoteX workspace.'
                    : 'Verify your Gmail with OTP to create your secure workspace.';
        }
        if (footer) {
            footer.innerHTML =
                mode === 'login'
                    ? `<span>Don't have an account?</span> <button type="button" class="v3-switch-link" onclick="switchAuth('register')">Sign up</button>`
                    : `<span>Already have an account?</span> <button type="button" class="v3-switch-link" onclick="switchAuth('login')">Sign in</button>`;
        }
    }

    window.switchAuth = function (mode) {
        if (v3MorphRunning || mode === currentAuthMode) return;
        v3MorphRunning = true;
        setAuthErrorMsg('', 'authLiveError');

        const shell = document.getElementById('v3CardShell');
        const formsView = document.getElementById('authFormsView');
        const overlay = document.getElementById('v3MorphOverlay');

        if (!shell || !formsView || !overlay) {
            currentAuthMode = mode;
            updateV3AuthChrome(mode);
            v3MorphRunning = false;
            return;
        }

        formsView.classList.add('v3-hidden');
        overlay.className = 'v3-morph-overlay phase-spawn';

        requestAnimationFrame(() => {
            setTimeout(() => {
                shell.classList.add('v3-contracted');
                overlay.classList.add('phase-lock');
            }, 55);
        });

        setTimeout(() => {
            currentAuthMode = mode;
            updateV3AuthChrome(mode);
        }, 390);

        setTimeout(() => {
            overlay.classList.remove('phase-lock', 'phase-spawn');
            overlay.classList.add('phase-release');
            shell.classList.remove('v3-contracted');
            formsView.classList.remove('v3-hidden');
        }, 520);

        setTimeout(() => {
            overlay.className = 'v3-morph-overlay';
            v3MorphRunning = false;
        }, 880);
    };

    // 10. Clean Sign-In Handler (Zero False Network Errors)
    function bindCleanV3SignIn() {
        const oldForm = document.getElementById('loginForm');
        if (!oldForm || oldForm.dataset.v3Bound === '1') return;

        const loginForm = oldForm.cloneNode(true);
        loginForm.dataset.v3Bound = '1';
        oldForm.parentNode.replaceChild(loginForm, oldForm);

        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            setAuthErrorMsg('', 'authLiveError');

            const email = (loginForm.querySelector('input[name="email"]')?.value || '').trim();
            const password = (loginForm.querySelector('input[name="password"]')?.value || '').trim();
            const submitBtn = loginForm.querySelector('button[type="submit"]');

            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerText = 'Signing in...';
            }

            try {
                const res = await fetch('/auth/login', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        'Accept': 'application/json',
                        'X-Requested-With': 'fetch',
                    },
                    body: JSON.stringify({ email, password }),
                });

                const contentType = res.headers.get('content-type') || '';
                if (contentType.includes('application/json')) {
                    const data = await res.json();
                    if (!res.ok) {
                        setAuthErrorMsg(data.error || 'Invalid email or password.', 'authLiveError');
                        return;
                    }
                    document.getElementById('authFormsView').style.display = 'none';
                    document.getElementById('otpVerifyView').style.display = 'block';
                    document.getElementById('otpBoxesLayer').style.display = 'none';
                    document.getElementById('otpCircuitSvg').style.display = 'none';
                    playVerifiedSuccessAnimation(
                        `Welcome back, <strong>${escapeHtml(data.name || 'User')}</strong>.<br>Opening your NoteX workspace...`
                    );
                    return;
                }

                if (res.redirected && res.ok) {
                    window.location.href = '/';
                    return;
                }

                const rawText = await res.text();
                const match = rawText.match(/class="auth-error"[^>]*>([^<]+)</i);
                const cleanErr = match ? match[1].trim() : (rawText.length < 180 ? rawText.trim() : 'Invalid email or password.');
                setAuthErrorMsg(cleanErr || 'Invalid email or password.', 'authLiveError');
            } catch {
                setAuthErrorMsg('Server se connection nahi ho paya. Check karein server chal raha hai.', 'authLiveError');
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerText = 'Sign In →';
                }
            }
        });
    }

    function bootFinalPatch() {
        const qEd = document.querySelector('#quillEditor .ql-editor');
        if (qEd) qEd.dataset.placeholder = 'Write your note here...';
        document.querySelectorAll('a[href="/auth/logout"]').forEach((a) => {
            a.addEventListener('click', () => stopAlarmLoopOnly());
        });
        autoAdjustNoteTextColors();
        renderUpcomingReminders();
        bindCleanV3SignIn();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', bootFinalPatch);
    } else {
        bootFinalPatch();
    }
})();