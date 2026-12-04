const express = require('express');
const { pool, MASTER_ADMIN, hashPassword } = require('../config/db');
const { requireAuth, clearSessionCookie } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

function stripHtmlToPlain(html) {
    return String(html || '')
        .replace(/<\/(p|div|li|h[1-6]|br|tr)>/gi, '\n')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/[ \t]+/g, ' ')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

function countWords(text) {
    const clean = stripHtmlToPlain(text);
    return clean ? clean.split(/\s+/).filter(Boolean).length : 0;
}

// ==================== 1. ANALYTICS DASHBOARD API ====================
router.get('/analytics', async (req, res) => {
    try {
        const user = req.user;
        const isAdmin = user.role === 'admin';

        const [notesRes, tasksRes, linksRes] = await Promise.all([
            pool.query(
                isAdmin ? 'SELECT * FROM notes' : 'SELECT * FROM notes WHERE user_id = $1',
                isAdmin ? [] : [user.id]
            ),
            pool.query(
                isAdmin ? 'SELECT * FROM tasks' : 'SELECT * FROM tasks WHERE user_id = $1',
                isAdmin ? [] : [user.id]
            ),
            pool.query(
                isAdmin ? 'SELECT id FROM note_links' : 'SELECT id FROM note_links WHERE user_id = $1',
                isAdmin ? [] : [user.id]
            ),
        ]);

        const notes = notesRes.rows;
        const tasks = tasksRes.rows;

        const categories = { Work: 0, Dev: 0, Personal: 0 };
        let activeNotes = 0;
        let archivedNotes = 0;
        let trashedNotes = 0;
        let favoriteNotes = 0;
        let richNotes = 0;
        let checklistNotes = 0;
        let totalWords = 0;

        const taskStatus = { todo: 0, in_progress: 0, completed: 0 };
        const taskPriority = { high: 0, medium: 0, low: 0 };

        notes.forEach((n) => {
            if (n.is_trashed) {
                trashedNotes++;
                return;
            }
            if (n.is_archived) {
                archivedNotes++;
                return;
            }
            activeNotes++;
            if (n.is_favorite) favoriteNotes++;
            if (n.note_type === 'checklist') {
                checklistNotes++;
                if (Array.isArray(n.checklist)) {
                    n.checklist.forEach((item) => {
                        if (!item) return;
                        if (item.done) taskStatus.completed++;
                        else taskStatus.todo++;
                        totalWords += countWords(item.text);
                    });
                }
            } else {
                richNotes++;
                totalWords += countWords(n.content);
            }

            const cat = n.category || 'Work';
            categories[cat] = (categories[cat] || 0) + 1;
        });

        tasks.forEach((t) => {
            if (taskStatus[t.status] !== undefined) taskStatus[t.status]++;
            if (taskPriority[t.priority] !== undefined) taskPriority[t.priority]++;
        });

        const totalAllTasks = taskStatus.todo + taskStatus.in_progress + taskStatus.completed;
        const completionRate =
            totalAllTasks > 0 ? Math.round((taskStatus.completed / totalAllTasks) * 100) : 0;

        // Last 7 days activity trend
        const days = [];
        const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
        const now = new Date();
        for (let i = 6; i >= 0; i--) {
            const d = new Date(now);
            d.setDate(now.getDate() - i);
            const key = d.toISOString().slice(0, 10);
            days.push({ key, label: dayNames[d.getDay()], notes: 0, tasks: 0 });
        }
        const dayMap = Object.fromEntries(days.map((d) => [d.key, d]));

        notes.forEach((n) => {
            if (!n.created_at) return;
            const k = new Date(n.created_at).toISOString().slice(0, 10);
            if (dayMap[k]) dayMap[k].notes++;
        });

        tasks.forEach((t) => {
            if (!t.created_at) return;
            const k = new Date(t.created_at).toISOString().slice(0, 10);
            if (dayMap[k]) dayMap[k].tasks++;
        });

        res.setHeader('Cache-Control', 'no-store');
        res.json({
            summary: {
                activeNotes,
                archivedNotes,
                trashedNotes,
                favoriteNotes,
                richNotes,
                checklistNotes,
                totalWords,
                totalLinks: linksRes.rows.length,
                totalTasks: totalAllTasks,
                completionRate,
            },
            categories,
            taskStatus,
            taskPriority,
            activity7d: days,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==================== 2. SETTINGS FETCH & PROFILE ====================
router.get('/settings', async (req, res) => {
    try {
        const result = await pool.query(
            `SELECT id, name, email, role, theme_pref, default_category,
                    notifications_enabled, created_at
             FROM users WHERE id = $1`,
            [req.user.id]
        );
        const u = result.rows[0];
        if (!u) return res.status(404).json({ error: 'User not found.' });

        res.json({
            ...u,
            isMasterAdmin: u.email.trim().toLowerCase() === MASTER_ADMIN.email,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.patch('/settings/profile', async (req, res) => {
    try {
        const user = req.user;
        const cleanName = String(req.body.name || '').trim();
        const cleanEmail = String(req.body.email || '').trim().toLowerCase();

        if (!cleanName || cleanName.length < 2) {
            return res.status(400).json({ error: 'Name must be at least 2 characters.' });
        }
        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({ error: 'Enter a valid email address.' });
        }

        const isMaster = user.email.trim().toLowerCase() === MASTER_ADMIN.email;
        const finalEmail = isMaster ? MASTER_ADMIN.email : cleanEmail;

        if (!isMaster && finalEmail !== user.email.trim().toLowerCase()) {
            const dup = await pool.query(
                'SELECT id FROM users WHERE LOWER(email) = $1 AND id != $2',
                [finalEmail, user.id]
            );
            if (dup.rows.length > 0) {
                return res.status(400).json({ error: 'This email is already in use by another account.' });
            }
        }

        const updated = await pool.query(
            'UPDATE users SET name = $1, email = $2 WHERE id = $3 RETURNING id, name, email',
            [cleanName, finalEmail, user.id]
        );
        await pool.query('UPDATE notes SET author_name = $1 WHERE user_id = $2', [cleanName, user.id]);

        res.json({ success: true, user: updated.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==================== 3. CHANGE PASSWORD (USERS ONLY) ====================
router.patch('/settings/password', async (req, res) => {
    try {
        const user = req.user;
        const rawCurrent = String(req.body.currentPassword || '');
        const currentPassword = rawCurrent.trim();
        const newPassword = String(req.body.newPassword || '').trim();

        if (user.email.trim().toLowerCase() === MASTER_ADMIN.email) {
            return res.status(403).json({ error: 'Not available for this account.' });
        }
        if (!currentPassword || !newPassword) {
            return res.status(400).json({ error: 'Both current and new passwords are required.' });
        }
        if (newPassword.length < 4) {
            return res.status(400).json({ error: 'New password must be at least 4 characters.' });
        }

        const check = await pool.query('SELECT password FROM users WHERE id = $1', [user.id]);
        const storedHash = check.rows[0]?.password;
        if (!storedHash || (storedHash !== hashPassword(currentPassword) && storedHash !== hashPassword(rawCurrent))) {
            return res.status(400).json({ error: 'Current password is incorrect.' });
        }

        await pool.query('UPDATE users SET password = $1 WHERE id = $2', [
            hashPassword(newPassword),
            user.id,
        ]);

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==================== 4. PREFERENCES (THEME, DEFAULT CATEGORY, NOTIFS) ====================
router.patch('/settings/preferences', async (req, res) => {
    try {
        const user = req.user;
        const validThemes = new Set(['dark', 'light', 'system']);
        const validCats = new Set(['Work', 'Dev', 'Personal']);

        const themePref = validThemes.has(req.body.theme_pref) ? req.body.theme_pref : 'dark';
        const defaultCategory = validCats.has(req.body.default_category)
            ? req.body.default_category
            : 'Work';
        const notificationsEnabled = Boolean(req.body.notifications_enabled);

        const updated = await pool.query(
            `UPDATE users
             SET theme_pref = $1, default_category = $2, notifications_enabled = $3
             WHERE id = $4
             RETURNING theme_pref, default_category, notifications_enabled`,
            [themePref, defaultCategory, notificationsEnabled, user.id]
        );

        res.json({ success: true, preferences: updated.rows[0] });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==================== 5. DATA EXPORT (JSON & MARKDOWN) ====================
router.get('/export/json', async (req, res) => {
    try {
        const user = req.user;
        const [notesRes, tasksRes, linksRes] = await Promise.all([
            pool.query('SELECT * FROM notes WHERE user_id = $1 ORDER BY created_at DESC', [user.id]),
            pool.query('SELECT * FROM tasks WHERE user_id = $1 ORDER BY created_at DESC', [user.id]),
            pool.query('SELECT source_note_id, target_note_id, created_at FROM note_links WHERE user_id = $1', [user.id]),
        ]);

        const payload = {
            exported_at: new Date().toISOString(),
            app: 'NoteX Workspace',
            account: { name: user.name, email: user.email, role: user.role },
            notes: notesRes.rows,
            tasks: tasksRes.rows,
            note_links: linksRes.rows,
        };

        const dateTag = new Date().toISOString().slice(0, 10);
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="notex-backup-${dateTag}.json"`);
        res.send(JSON.stringify(payload, null, 2));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.get('/export/markdown', async (req, res) => {
    try {
        const user = req.user;
        const [notesRes, tasksRes] = await Promise.all([
            pool.query(
                'SELECT * FROM notes WHERE user_id = $1 AND COALESCE(is_trashed, false) = false ORDER BY pinned DESC, updated_at DESC',
                [user.id]
            ),
            pool.query('SELECT * FROM tasks WHERE user_id = $1 ORDER BY created_at DESC', [user.id]),
        ]);

        const lines = [
            `# NoteX Workspace Export`,
            `> Account: ${user.name} (${user.email}) | Exported: ${new Date().toLocaleString()}`,
            '',
            '---',
            '',
            `## Notes (${notesRes.rows.length})`,
            '',
        ];

        notesRes.rows.forEach((n) => {
            const tags = Array.isArray(n.tags) && n.tags.length ? n.tags.map((t) => `#${t}`).join(' ') : '';
            lines.push(`### ${n.title}`);
            lines.push(`- **Category:** ${n.category}${n.is_archived ? ' (Archived)' : ''}${n.is_favorite ? ' ★' : ''}`);
            if (tags) lines.push(`- **Tags:** ${tags}`);
            if (n.reminder_at) lines.push(`- **Reminder:** ${new Date(n.reminder_at).toLocaleString()}`);
            lines.push('');

            if (n.note_type === 'checklist' && Array.isArray(n.checklist)) {
                n.checklist.forEach((item) => {
                    lines.push(`- [${item.done ? 'x' : ' '}] ${item.text}`);
                });
            } else {
                lines.push(stripHtmlToPlain(n.content) || '_Empty note_');
            }
            lines.push('', '---', '');
        });

        lines.push(`## Tasks (${tasksRes.rows.length})`, '');
        tasksRes.rows.forEach((t) => {
            const box = t.status === 'completed' ? 'x' : ' ';
            const due = t.due_date ? ` | Due: ${new Date(t.due_date).toLocaleDateString()}` : '';
            lines.push(`- [${box}] **${t.title}** (${t.priority.toUpperCase()} • ${t.status}${due})`);
        });

        const dateTag = new Date().toISOString().slice(0, 10);
        res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
        res.setHeader('Content-Disposition', `attachment; filename="notex-export-${dateTag}.md"`);
        res.send(lines.join('\n'));
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==================== 6. USER SELF-ACCOUNT DELETION ====================
router.delete('/settings/account', async (req, res) => {
    const client = await pool.connect();
    try {
        const user = req.user;
        const rawInput = String(req.body.password || '');
        const confirmVal = rawInput.trim();
        const userEmail = user.email.trim().toLowerCase();

        if (userEmail === MASTER_ADMIN.email) {
            return res.status(403).json({ error: 'Not allowed for this account.' });
        }
        if (!confirmVal) {
            return res.status(400).json({ error: 'Enter your password or registered email to confirm deletion.' });
        }

        const verify = await client.query('SELECT password FROM users WHERE id = $1', [user.id]);
        const storedHash = verify.rows[0]?.password;
        const passwordMatch =
            Boolean(storedHash) &&
            (storedHash === hashPassword(confirmVal) || storedHash === hashPassword(rawInput));
        const emailMatch = confirmVal.toLowerCase() === userEmail;

        if (!passwordMatch && !emailMatch) {
            return res.status(400).json({ error: 'Incorrect password or email. Account was not deleted.' });
        }

        await client.query('BEGIN');
        await client.query(
            'DELETE FROM note_links WHERE user_id = $1 OR source_note_id IN (SELECT id FROM notes WHERE user_id = $1) OR target_note_id IN (SELECT id FROM notes WHERE user_id = $1)',
            [user.id]
        );
        await client.query('DELETE FROM tasks WHERE user_id = $1', [user.id]);
        await client.query('DELETE FROM notes WHERE user_id = $1', [user.id]);
        await client.query('DELETE FROM users WHERE id = $1', [user.id]);
        await client.query('COMMIT');

        clearSessionCookie(res);
        res.json({ success: true });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

// ==================== 7. ADMIN USER MANAGEMENT (LIST & PERMANENT DELETE ANY USER) ====================
router.get('/admin/users', async (req, res) => {
    try {
        if (req.user.role !== 'admin') {
            return res.status(403).json({ error: 'Admin access required.' });
        }

        const result = await pool.query(
            `SELECT u.id, u.name, u.email, u.role, u.created_at,
                    (SELECT COUNT(*)::int FROM notes n WHERE n.user_id = u.id) AS notes_count,
                    (SELECT COUNT(*)::int FROM tasks t WHERE t.user_id = u.id) AS tasks_count
             FROM users u
             WHERE LOWER(u.email) != $1
             ORDER BY u.created_at DESC`,
            [MASTER_ADMIN.email]
        );

        res.setHeader('Cache-Control', 'no-store');
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

router.delete('/admin/users/:id', async (req, res) => {
    if (req.user.role !== 'admin') {
        return res.status(403).json({ error: 'Admin access required.' });
    }

    const targetId = parseInt(req.params.id, 10);
    if (!Number.isInteger(targetId)) {
        return res.status(400).json({ error: 'Invalid user ID.' });
    }

    const client = await pool.connect();
    try {
        const target = await client.query('SELECT id, email FROM users WHERE id = $1', [targetId]);
        if (target.rows.length === 0) {
            return res.status(404).json({ error: 'User not found.' });
        }
        if (target.rows[0].email.trim().toLowerCase() === MASTER_ADMIN.email) {
            return res.status(403).json({ error: 'Cannot delete Master Admin.' });
        }

        await client.query('BEGIN');
        await client.query(
            'DELETE FROM note_links WHERE user_id = $1 OR source_note_id IN (SELECT id FROM notes WHERE user_id = $1) OR target_note_id IN (SELECT id FROM notes WHERE user_id = $1)',
            [targetId]
        );
        await client.query('DELETE FROM tasks WHERE user_id = $1', [targetId]);
        await client.query('DELETE FROM notes WHERE user_id = $1', [targetId]);
        await client.query('DELETE FROM users WHERE id = $1', [targetId]);
        await client.query('COMMIT');

        res.json({ success: true });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

module.exports = router;