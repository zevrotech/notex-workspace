const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const VALID_STATUS = new Set(['todo', 'in_progress', 'completed']);
const VALID_PRIORITY = new Set(['low', 'medium', 'high']);

function parseTimestamp(val) {
    if (!val || typeof val !== 'string' || !val.trim()) return null;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function parseIntOrNull(val) {
    if (val === undefined || val === null || val === '') return null;
    const n = parseInt(val, 10);
    return Number.isInteger(n) ? n : null;
}

// GET ALL TASKS (With linked note title)
router.get('/tasks', async (req, res) => {
    try {
        const user = req.user;
        const query =
            user.role === 'admin'
                ? `SELECT t.*, n.title AS linked_note_title
                   FROM tasks t
                   LEFT JOIN notes n ON t.note_id = n.id
                   ORDER BY t.created_at DESC`
                : `SELECT t.*, n.title AS linked_note_title
                   FROM tasks t
                   LEFT JOIN notes n ON t.note_id = n.id
                   WHERE t.user_id = $1
                   ORDER BY t.created_at DESC`;

        const result = await pool.query(query, user.role === 'admin' ? [] : [user.id]);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// CREATE TASK
router.post('/tasks', async (req, res) => {
    try {
        const user = req.user;
        const cleanTitle = (req.body.title || '').trim();
        if (!cleanTitle) return res.status(400).json({ error: 'Task title is required.' });

        const status = VALID_STATUS.has(req.body.status) ? req.body.status : 'todo';
        const priority = VALID_PRIORITY.has(req.body.priority) ? req.body.priority : 'medium';
        const dueDate = parseTimestamp(req.body.due_date);
        const reminderAt = parseTimestamp(req.body.reminder_at);
        const noteId = parseIntOrNull(req.body.note_id);

        const inserted = await pool.query(
            `INSERT INTO tasks (user_id, note_id, title, status, priority, due_date, reminder_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
            [user.id, noteId, cleanTitle, status, priority, dueDate, reminderAt]
        );

        const full = await pool.query(
            `SELECT t.*, n.title AS linked_note_title
             FROM tasks t LEFT JOIN notes n ON t.note_id = n.id
             WHERE t.id = $1`,
            [inserted.rows[0].id]
        );

        res.json(full.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// UPDATE FULL TASK
router.put('/tasks/:id', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;
        const cleanTitle = (req.body.title || '').trim();
        if (!cleanTitle) return res.status(400).json({ error: 'Task title is required.' });

        const status = VALID_STATUS.has(req.body.status) ? req.body.status : 'todo';
        const priority = VALID_PRIORITY.has(req.body.priority) ? req.body.priority : 'medium';
        const dueDate = parseTimestamp(req.body.due_date);
        const reminderAt = parseTimestamp(req.body.reminder_at);
        const noteId = parseIntOrNull(req.body.note_id);

        const query =
            user.role === 'admin'
                ? `UPDATE tasks SET title=$1, status=$2, priority=$3, due_date=$4, reminder_at=$5, note_id=$6 WHERE id=$7 RETURNING id`
                : `UPDATE tasks SET title=$1, status=$2, priority=$3, due_date=$4, reminder_at=$5, note_id=$6 WHERE id=$7 AND user_id=$8 RETURNING id`;

        const params =
            user.role === 'admin'
                ? [cleanTitle, status, priority, dueDate, reminderAt, noteId, id]
                : [cleanTitle, status, priority, dueDate, reminderAt, noteId, id, user.id];

        const updated = await pool.query(query, params);
        if (updated.rows.length === 0) return res.status(404).json({ error: 'Task not found.' });

        const full = await pool.query(
            `SELECT t.*, n.title AS linked_note_title
             FROM tasks t LEFT JOIN notes n ON t.note_id = n.id
             WHERE t.id = $1`,
            [updated.rows[0].id]
        );

        res.json(full.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// QUICK STATUS CHANGE (For Kanban Drag-and-Drop / Checkbox)
router.patch('/tasks/:id/status', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;
        const status = req.body.status;

        if (!VALID_STATUS.has(status)) {
            return res.status(400).json({ error: 'Invalid status.' });
        }

        const query =
            user.role === 'admin'
                ? "UPDATE tasks SET status = $1, reminder_at = CASE WHEN $1 = 'completed' THEN NULL ELSE reminder_at END WHERE id = $2 RETURNING *"
                : "UPDATE tasks SET status = $1, reminder_at = CASE WHEN $1 = 'completed' THEN NULL ELSE reminder_at END WHERE id = $2 AND user_id = $3 RETURNING *";
        const params = user.role === 'admin' ? [status, id] : [status, id, user.id];

        const result = await pool.query(query, params);
        res.json(result.rows[0] || {});
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE TASK
router.delete('/tasks/:id', async (req, res) => {
    try {
        const user = req.user;
        if (user.role === 'admin') {
            await pool.query('DELETE FROM tasks WHERE id = $1', [req.params.id]);
        } else {
            await pool.query('DELETE FROM tasks WHERE id = $1 AND user_id = $2', [req.params.id, user.id]);
        }
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// UPCOMING REMINDERS (Notes + Tasks combined)
router.get('/reminders/upcoming', async (req, res) => {
    try {
        const user = req.user;
        const isAdmin = user.role === 'admin';

        const notesSql = isAdmin
            ? `SELECT id, title, reminder_at, 'note' AS source FROM notes WHERE reminder_at IS NOT NULL AND COALESCE(is_trashed, false) = false`
            : `SELECT id, title, reminder_at, 'note' AS source FROM notes WHERE user_id = $1 AND reminder_at IS NOT NULL AND COALESCE(is_trashed, false) = false`;

        const tasksSql = isAdmin
            ? `SELECT id, title, reminder_at, priority, status, 'task' AS source FROM tasks WHERE reminder_at IS NOT NULL AND status != 'completed'`
            : `SELECT id, title, reminder_at, priority, status, 'task' AS source FROM tasks WHERE user_id = $1 AND reminder_at IS NOT NULL AND status != 'completed'`;

        const [nRes, tRes] = await Promise.all([
            pool.query(notesSql, isAdmin ? [] : [user.id]),
            pool.query(tasksSql, isAdmin ? [] : [user.id]),
        ]);

        const combined = [...nRes.rows, ...tRes.rows].sort(
            (a, b) => new Date(a.reminder_at) - new Date(b.reminder_at)
        );
        res.json(combined);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// CLEAR OR SNOOZE TASK REMINDER
router.patch('/tasks/:id/reminder', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;
        const reminderTs = parseTimestamp(req.body.reminder_at);

        const query =
            user.role === 'admin'
                ? 'UPDATE tasks SET reminder_at = $1 WHERE id = $2 RETURNING id, reminder_at'
                : 'UPDATE tasks SET reminder_at = $1 WHERE id = $2 AND user_id = $3 RETURNING id, reminder_at';
        const params = user.role === 'admin' ? [reminderTs, id] : [reminderTs, id, user.id];

        const result = await pool.query(query, params);
        res.json(result.rows[0] || { success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});
module.exports = router;