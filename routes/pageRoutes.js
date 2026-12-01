const express = require('express');
const { pool } = require('../config/db');
const { getCurrentUser } = require('../middleware/auth');

const router = express.Router();

function computeDashboardData(notes, tasks) {
    let tasksCompleted = 0;
    let tasksPending = 0;
    let activeCount = 0;
    let pinnedCount = 0;
    let favCount = 0;
    let archiveCount = 0;
    let trashCount = 0;

    notes.forEach((note) => {
        const isTrashed = Boolean(note.is_trashed);
        const isArchived = Boolean(note.is_archived);

        if (isTrashed) {
            trashCount++;
            return;
        }
        if (isArchived) {
            archiveCount++;
            return;
        }

        activeCount++;
        if (note.pinned) pinnedCount++;
        if (note.is_favorite) favCount++;

        if (note.note_type === 'checklist' && Array.isArray(note.checklist)) {
            note.checklist.forEach((item) => {
                if (item && item.done) tasksCompleted++;
                else tasksPending++;
            });
        }
    });

    tasks.forEach((task) => {
        if (task.status === 'completed') tasksCompleted++;
        else tasksPending++;
    });

    return {
        stats: {
            totalNotes: activeCount,
            tasksCompleted,
            tasksPending,
        },
        counts: {
            active: activeCount,
            pinned: pinnedCount,
            favorites: favCount,
            archived: archiveCount,
            trashed: trashCount,
        },
    };
}

router.get('/', async (req, res) => {
    try {
        const user = await getCurrentUser(req);
        if (!user) {
            return res.render('node', {
                user: null,
                googleClientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
                notes: [],
                tasks: [],
                noteLinks: [],
                stats: { totalNotes: 0, tasksCompleted: 0, tasksPending: 0 },
                counts: { active: 0, pinned: 0, favorites: 0, archived: 0, trashed: 0 },
                scratchContent: '',
                authError: null,
            });
        }

        // Auto-clear expired reminders (>1 min old) so old alarms never reappear or ring on new logins
        await Promise.all([
            pool.query(
                `UPDATE notes SET reminder_at = NULL WHERE reminder_at IS NOT NULL AND reminder_at < NOW() - INTERVAL '1 minute'`
            ),
            pool.query(
                `UPDATE tasks SET reminder_at = NULL WHERE reminder_at IS NOT NULL AND (reminder_at < NOW() - INTERVAL '1 minute' OR status = 'completed')`
            ),
        ]);

        const isAdmin = user.role === 'admin';
        const notesSql = isAdmin
            ? 'SELECT * FROM notes ORDER BY pinned DESC, COALESCE(updated_at, created_at) DESC'
            : 'SELECT * FROM notes WHERE user_id = $1 ORDER BY pinned DESC, COALESCE(updated_at, created_at) DESC';

        const tasksSql = isAdmin
            ? `SELECT t.*, n.title AS linked_note_title
               FROM tasks t LEFT JOIN notes n ON t.note_id = n.id
               ORDER BY t.created_at DESC`
            : `SELECT t.*, n.title AS linked_note_title
               FROM tasks t LEFT JOIN notes n ON t.note_id = n.id
               WHERE t.user_id = $1
               ORDER BY t.created_at DESC`;

        const linksSql = isAdmin
            ? 'SELECT source_note_id, target_note_id FROM note_links'
            : 'SELECT source_note_id, target_note_id FROM note_links WHERE user_id = $1';

        const [notesQuery, tasksQuery, linksQuery] = await Promise.all([
            pool.query(notesSql, isAdmin ? [] : [user.id]),
            pool.query(tasksSql, isAdmin ? [] : [user.id]),
            pool.query(linksSql, isAdmin ? [] : [user.id]),
        ]);

        const notes = notesQuery.rows;
        const tasks = tasksQuery.rows;
        const noteLinks = linksQuery.rows;
        const { stats, counts } = computeDashboardData(notes, tasks);

        res.render('node', {
            user,
            notes,
            tasks,
            noteLinks,
            stats,
            counts,
            scratchContent: user.scratchpad || '',
            authError: null,
        });
    } catch (err) {
        res.status(500).send('Server error: ' + err.message);
    }
});

module.exports = router;