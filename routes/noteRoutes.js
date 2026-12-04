const express = require('express');
const fs = require('fs');
const { pool } = require('../config/db');
const { upload } = require('../config/upload');
const { requireAuth } = require('../middleware/auth');

function safesafesafesafesafeFileToDataUrl

(file) {
    if (!file) return '';
    if (file.buffer) {
        return `data:${file.mimetype};base64,${file.buffer.toString('base64')}`;
    }
    if (file.path && fs.existsSync(file.path)) {
        const buf = fs.readFileSync(file.path);
        try { fs.unlinkSync(file.path); } catch {}
        return `data:${file.mimetype};base64,${buf.toString('base64')}`;
    }
    return '';
}

const router = express.Router();

router.use(requireAuth);

function parseJsonSafe(val, fallback) {
    if (val === undefined || val === null || val === '') return fallback;
    if (typeof val === 'object') return val;
    try {
        return JSON.parse(val);
    } catch {
        return fallback;
    }
}

function parseTimestamp(val) {
    if (!val || typeof val !== 'string' || !val.trim()) return null;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

function normalizeTags(raw) {
    let arr = [];
    if (Array.isArray(raw)) {
        arr = raw;
    } else if (typeof raw === 'string') {
        const trimmed = raw.trim();
        if (trimmed.startsWith('[')) {
            arr = parseJsonSafe(trimmed, []);
        } else if (trimmed) {
            arr = trimmed.split(',');
        }
    }
    const clean = arr
        .map((t) => String(t).trim().replace(/^#+/, ''))
        .filter(Boolean);
    return [...new Set(clean)].slice(0, 10);
}

// CREATE NOTE
router.post('/notes', upload.single('image'), async (req, res) => {
    try {
        const user = req.user;
        const {
            title, category, note_type, content, checklist, tags,
            color, text_color, font_style, drawing_data, reminder_at,
        } = req.body;

        const cleanTitle = (title || '').trim();
        const cleanContent = (content || '').trim();
        const parsedChecklist = parseJsonSafe(checklist, []);
        const cleanTags = normalizeTags(tags);
        const reminderTs = parseTimestamp(reminder_at);
        const image_url = safesafesafesafeFileToDataUrl

(req.file);

        if (!cleanTitle) return res.status(400).json({ error: 'Title cannot be empty.' });
        if (note_type === 'checklist' && parsedChecklist.length === 0) {
            return res.status(400).json({ error: 'Add at least one task in checklist.' });
        }
        if (note_type === 'text' && !cleanContent && !image_url && !drawing_data) {
            return res.status(400).json({ error: 'Note content cannot be empty.' });
        }

        const result = await pool.query(
            `INSERT INTO notes (title, category, note_type, content, checklist, tags, reminder_at, color, text_color, font_style, image_url, drawing_data, user_id, author_name, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, CURRENT_TIMESTAMP) RETURNING *`,
            [
                cleanTitle, category || 'Work', note_type || 'text', cleanContent,
                JSON.stringify(parsedChecklist), JSON.stringify(cleanTags), reminderTs,
                color || '#ffffff', text_color || '', font_style || 'Plus Jakarta Sans',
                image_url, drawing_data || '', user.id, user.name,
            ]
        );

        res.json(result.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// BULK ACTIONS
router.post('/notes/bulk', async (req, res) => {
    try {
        const user = req.user;
        const { action, ids } = req.body;
        const cleanIds = Array.isArray(ids)
            ? ids.map((id) => parseInt(id, 10)).filter((n) => Number.isInteger(n))
            : [];

        if (cleanIds.length === 0) {
            return res.status(400).json({ error: 'No notes selected.' });
        }

        const scopeSql = user.role === 'admin' ? '' : ' AND user_id = $2';
        const params = user.role === 'admin' ? [cleanIds] : [cleanIds, user.id];

        if (action === 'trash') {
            await pool.query(
                `UPDATE notes SET is_trashed = true, trashed_at = CURRENT_TIMESTAMP, pinned = false, is_archived = false, updated_at = CURRENT_TIMESTAMP WHERE id = ANY($1::int[])${scopeSql}`,
                params
            );
        } else if (action === 'restore') {
            await pool.query(
                `UPDATE notes SET is_trashed = false, trashed_at = NULL, is_archived = false, updated_at = CURRENT_TIMESTAMP WHERE id = ANY($1::int[])${scopeSql}`,
                params
            );
        } else if (action === 'archive') {
            await pool.query(
                `UPDATE notes SET is_archived = true, is_trashed = false, pinned = false, updated_at = CURRENT_TIMESTAMP WHERE id = ANY($1::int[])${scopeSql}`,
                params
            );
        } else if (action === 'delete') {
            await pool.query(
                `DELETE FROM notes WHERE id = ANY($1::int[])${scopeSql}`,
                params
            );
        } else {
            return res.status(400).json({ error: 'Invalid bulk action.' });
        }

        res.json({ success: true, count: cleanIds.length });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// FULL UPDATE NOTE
router.put('/notes/:id', upload.single('image'), async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;
        const {
            title, category, note_type, content, checklist, tags,
            color, text_color, font_style, drawing_data, existing_image, reminder_at,
        } = req.body;

        const cleanTitle = (title || '').trim();
        const cleanContent = (content || '').trim();
        const parsedChecklist = parseJsonSafe(checklist, []);
        const cleanTags = normalizeTags(tags);
        const reminderTs = parseTimestamp(reminder_at);
        const image_url = req.file ? safesafesafesafeFileToDataUrl

(req.file) : existing_image || '';
        if (!cleanTitle) return res.status(400).json({ error: 'Title is required.' });
        if (note_type === 'checklist' && parsedChecklist.length === 0) {
            return res.status(400).json({ error: 'Checklist cannot be empty.' });
        }
        if (note_type === 'text' && !cleanContent && !image_url && !drawing_data) {
            return res.status(400).json({ error: 'Note content cannot be empty.' });
        }

        const query =
            user.role === 'admin'
                ? `UPDATE notes SET title=$1, category=$2, note_type=$3, content=$4, checklist=$5, tags=$6, reminder_at=$7, color=$8, text_color=$9, font_style=$10, image_url=$11, drawing_data=$12, updated_at=CURRENT_TIMESTAMP WHERE id=$13 RETURNING *`
                : `UPDATE notes SET title=$1, category=$2, note_type=$3, content=$4, checklist=$5, tags=$6, reminder_at=$7, color=$8, text_color=$9, font_style=$10, image_url=$11, drawing_data=$12, updated_at=CURRENT_TIMESTAMP WHERE id=$13 AND user_id=$14 RETURNING *`;

        const params =
            user.role === 'admin'
                ? [cleanTitle, category, note_type, cleanContent, JSON.stringify(parsedChecklist), JSON.stringify(cleanTags), reminderTs, color || '#ffffff', text_color || '', font_style || 'Plus Jakarta Sans', image_url, drawing_data || '', id]
                : [cleanTitle, category, note_type, cleanContent, JSON.stringify(parsedChecklist), JSON.stringify(cleanTags), reminderTs, color || '#ffffff', text_color || '', font_style || 'Plus Jakarta Sans', image_url, drawing_data || '', id, user.id];

        const result = await pool.query(query, params);
        res.json(result.rows[0] || {});
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// SILENT AUTOSAVE
router.patch('/notes/:id/autosave', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;
        const { title, category, content, checklist, tags, reminder_at, color, text_color, font_style } = req.body;

        const cleanTitle = (title || '').trim();
        if (!cleanTitle) return res.status(400).json({ error: 'Title required for autosave.' });

        const cleanTags = normalizeTags(tags);
        const parsedChecklist = parseJsonSafe(checklist, []);
        const reminderTs = parseTimestamp(reminder_at);

        const query =
            user.role === 'admin'
                ? `UPDATE notes SET title=$1, category=$2, content=$3, checklist=$4, tags=$5, reminder_at=$6, color=$7, text_color=$8, font_style=$9, updated_at=CURRENT_TIMESTAMP WHERE id=$10 RETURNING id, updated_at`
                : `UPDATE notes SET title=$1, category=$2, content=$3, checklist=$4, tags=$5, reminder_at=$6, color=$7, text_color=$8, font_style=$9, updated_at=CURRENT_TIMESTAMP WHERE id=$10 AND user_id=$11 RETURNING id, updated_at`;

        const params =
            user.role === 'admin'
                ? [cleanTitle, category || 'Work', content || '', JSON.stringify(parsedChecklist), JSON.stringify(cleanTags), reminderTs, color || '#ffffff', text_color || '', font_style || 'Plus Jakarta Sans', id]
                : [cleanTitle, category || 'Work', content || '', JSON.stringify(parsedChecklist), JSON.stringify(cleanTags), reminderTs, color || '#ffffff', text_color || '', font_style || 'Plus Jakarta Sans', id, user.id];

        const result = await pool.query(query, params);
        if (result.rows.length === 0) return res.status(404).json({ error: 'Note not found.' });
        res.json({ saved: true, updated_at: result.rows[0].updated_at });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DUPLICATE NOTE
router.post('/notes/:id/duplicate', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;

        const fetchQuery =
            user.role === 'admin'
                ? 'SELECT * FROM notes WHERE id = $1'
                : 'SELECT * FROM notes WHERE id = $1 AND user_id = $2';
        const fetchParams = user.role === 'admin' ? [id] : [id, user.id];

        const found = await pool.query(fetchQuery, fetchParams);
        if (found.rows.length === 0) return res.status(404).json({ error: 'Note not found.' });

        const src = found.rows[0];
        const copyTitle = `${src.title} (Copy)`.slice(0, 250);

        const inserted = await pool.query(
            `INSERT INTO notes (title, category, note_type, content, checklist, tags, color, text_color, font_style, image_url, drawing_data, user_id, author_name, pinned, is_favorite, is_archived, is_trashed, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, false, false, false, false, CURRENT_TIMESTAMP) RETURNING *`,
            [
                copyTitle, src.category, src.note_type, src.content || '',
                JSON.stringify(src.checklist || []), JSON.stringify(src.tags || []),
                src.color || '#ffffff', src.text_color || '', src.font_style || 'Plus Jakarta Sans',
                src.image_url || '', src.drawing_data || '', user.id, user.name,
            ]
        );

        res.json(inserted.rows[0]);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// TOGGLE PIN
router.patch('/notes/:id/pin', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;
        const { pinned } = req.body;

        const query =
            user.role === 'admin'
                ? 'UPDATE notes SET pinned = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *'
                : 'UPDATE notes SET pinned = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND user_id = $3 RETURNING *';
        const params = user.role === 'admin' ? [Boolean(pinned), id] : [Boolean(pinned), id, user.id];

        const result = await pool.query(query, params);
        res.json(result.rows[0] || {});
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// TOGGLE FAVORITE
router.patch('/notes/:id/favorite', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;
        const { is_favorite } = req.body;

        const query =
            user.role === 'admin'
                ? 'UPDATE notes SET is_favorite = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *'
                : 'UPDATE notes SET is_favorite = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND user_id = $3 RETURNING *';
        const params = user.role === 'admin' ? [Boolean(is_favorite), id] : [Boolean(is_favorite), id, user.id];

        const result = await pool.query(query, params);
        res.json(result.rows[0] || {});
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ARCHIVE / UNARCHIVE
router.patch('/notes/:id/archive', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;
        const archived = Boolean(req.body.is_archived);

        const query =
            user.role === 'admin'
                ? 'UPDATE notes SET is_archived = $1, is_trashed = false, pinned = CASE WHEN $1 THEN false ELSE pinned END, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *'
                : 'UPDATE notes SET is_archived = $1, is_trashed = false, pinned = CASE WHEN $1 THEN false ELSE pinned END, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND user_id = $3 RETURNING *';
        const params = user.role === 'admin' ? [archived, id] : [archived, id, user.id];

        const result = await pool.query(query, params);
        res.json(result.rows[0] || {});
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// MOVE TO TRASH
router.patch('/notes/:id/trash', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;

        const query =
            user.role === 'admin'
                ? 'UPDATE notes SET is_trashed = true, trashed_at = CURRENT_TIMESTAMP, pinned = false, is_archived = false, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *'
                : 'UPDATE notes SET is_trashed = true, trashed_at = CURRENT_TIMESTAMP, pinned = false, is_archived = false, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND user_id = $2 RETURNING *';
        const params = user.role === 'admin' ? [id] : [id, user.id];

        const result = await pool.query(query, params);
        res.json(result.rows[0] || {});
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// RESTORE FROM TRASH / ARCHIVE
router.patch('/notes/:id/restore', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;

        const query =
            user.role === 'admin'
                ? 'UPDATE notes SET is_trashed = false, trashed_at = NULL, is_archived = false, updated_at = CURRENT_TIMESTAMP WHERE id = $1 RETURNING *'
                : 'UPDATE notes SET is_trashed = false, trashed_at = NULL, is_archived = false, updated_at = CURRENT_TIMESTAMP WHERE id = $1 AND user_id = $2 RETURNING *';
        const params = user.role === 'admin' ? [id] : [id, user.id];

        const result = await pool.query(query, params);
        res.json(result.rows[0] || {});
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// UPDATE CHECKLIST PROGRESS
router.patch('/notes/:id/checklist', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;
        const { checklist } = req.body;

        const query =
            user.role === 'admin'
                ? 'UPDATE notes SET checklist = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 RETURNING *'
                : 'UPDATE notes SET checklist = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2 AND user_id = $3 RETURNING *';
        const params = user.role === 'admin' ? [JSON.stringify(checklist), id] : [JSON.stringify(checklist), id, user.id];

        const result = await pool.query(query, params);
        res.json(result.rows[0] || {});
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});
// PERMANENT DELETE
router.delete('/notes/:id', async (req, res) => {
    try {
        const user = req.user;
        const noteId = parseInt(req.params.id, 10);
        if (!Number.isInteger(noteId)) {
            return res.status(400).json({ error: 'Invalid note ID.' });
        }

        const checkQuery =
            user.role === 'admin'
                ? 'SELECT id FROM notes WHERE id = $1'
                : 'SELECT id FROM notes WHERE id = $1 AND user_id = $2';
        const checkParams = user.role === 'admin' ? [noteId] : [noteId, user.id];
        const exists = await pool.query(checkQuery, checkParams);

        if (exists.rows.length === 0) {
            return res.status(404).json({ error: 'Note not found or access denied.' });
        }

        await pool.query('DELETE FROM note_links WHERE source_note_id = $1 OR target_note_id = $1', [noteId]);
        await pool.query('UPDATE tasks SET note_id = NULL WHERE note_id = $1', [noteId]);
        await pool.query('DELETE FROM notes WHERE id = $1', [noteId]);

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// SCRATCHPAD AUTOSAVE
router.post('/scratchpad', async (req, res) => {
    try {
        await pool.query('UPDATE users SET scratchpad = $1 WHERE id = $2', [
            req.body.content || '',
            req.user.id,
        ]);
        res.json({ success: true });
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

// GET USER'S ACTIVE REMINDERS
router.get('/reminders', async (req, res) => {
    try {
        const user = req.user;
        const now = new Date();
        
        const query = `
            SELECT 
                t.id,
                t.title,
                t.reminder_at,
                n.title as note_title,
                n.id as note_id
            FROM tasks t
            LEFT JOIN notes n ON t.note_id = n.id
            WHERE t.user_id = $1 
            AND t.reminder_at IS NOT NULL 
            AND t.reminder_at <= $2
            AND t.completed = false
            ORDER BY t.reminder_at ASC
        `;
        
        const result = await pool.query(query, [user.id, now]);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// MARK TASK AS COMPLETED
router.patch('/tasks/:id/complete', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;
        const completed = req.body.completed !== undefined ? req.body.completed : true;

        const query =
            user.role === 'admin'
                ? 'UPDATE tasks SET completed = $1 WHERE id = $2 RETURNING id, completed'
                : 'UPDATE tasks SET completed = $1 WHERE id = $2 AND user_id = $3 RETURNING id, completed';
        const params = user.role === 'admin' ? [completed, id] : [completed, id, user.id];

        const result = await pool.query(query, params);
        res.json(result.rows[0] || { success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// DELETE TASK
router.delete('/tasks/:id', async (req, res) => {
    try {
        const user = req.user;
        const { id } = req.params;

        const query =
            user.role === 'admin'
                ? 'DELETE FROM tasks WHERE id = $1 RETURNING id'
                : 'DELETE FROM tasks WHERE id = $1 AND user_id = $2 RETURNING id';
        const params = user.role === 'admin' ? [id] : [id, user.id];

        const result = await pool.query(query, params);
        res.json(result.rows[0] || { success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// GET ALL TASKS FOR USER (with optional filters)
router.get('/tasks', async (req, res) => {
    try {
        const user = req.user;
        const { completed, overdue } = req.query;
        const now = new Date();
        
        let query = 'SELECT * FROM tasks WHERE user_id = $1';
        const params = [user.id];
        let paramCount = 2;
        
        if (completed !== undefined) {
            query += ` AND completed = $${paramCount}`;
            params.push(completed === 'true');
            paramCount++;
        }
        
        if (overdue) {
            query += ` AND reminder_at IS NOT NULL AND reminder_at <= $${paramCount}`;
            params.push(now);
            paramCount++;
        }
        
        query += ' ORDER BY created_at DESC';
        
        const result = await pool.query(query, params);
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;