const express = require('express');
const { pool, MASTER_ADMIN, hashPassword, syncMasterAdmin } = require('../config/db');
const { setSessionCookie, clearSessionCookie } = require('../middleware/auth');

const router = express.Router();

const emptyAuthPayload = (authError) => ({
    user: null,
    notes: [],
    stats: { totalNotes: 0, tasksCompleted: 0, tasksPending: 0 },
    scratchContent: '',
    authError,
});

router.post('/register', async (req, res) => {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
        return res.render('node', emptyAuthPayload('All fields are required.'));
    }

    const cleanEmail = email.trim().toLowerCase();

    try {
        const existing = await pool.query('SELECT id FROM users WHERE LOWER(email) = $1', [cleanEmail]);
        if (existing.rows.length > 0) {
            return res.render('node', emptyAuthPayload('This email is already registered. Please sign in.'));
        }

        const hashed = hashPassword(password.trim());
        const result = await pool.query(
            "INSERT INTO users (name, email, password, role) VALUES ($1, $2, $3, 'user') RETURNING id",
            [name.trim(), cleanEmail, hashed]
        );

        setSessionCookie(res, result.rows[0].id);
        res.redirect('/');
    } catch (err) {
        res.render('node', emptyAuthPayload('Registration failed: ' + err.message));
    }
});

router.post('/login', async (req, res) => {
    const { email, password } = req.body;

    try {
        const cleanEmail = (email || '').trim().toLowerCase();
        const cleanPassword = (password || '').trim();

        if (cleanEmail === MASTER_ADMIN.email && cleanPassword === MASTER_ADMIN.password) {
            const adminId = await syncMasterAdmin();
            console.log(`LOGIN => ${cleanEmail} | ROLE: admin`);
            setSessionCookie(res, adminId);
            return res.redirect('/');
        }

        const hashed = hashPassword(cleanPassword);
        let result = await pool.query(
            'SELECT id, email, role FROM users WHERE LOWER(email) = $1 AND password = $2 ORDER BY id DESC LIMIT 1',
            [cleanEmail, hashed]
        );

        if (result.rows.length === 0) {
            result = await pool.query(
                'SELECT id, email, role FROM users WHERE LOWER(email) = $1 AND password = $2 ORDER BY id DESC LIMIT 1',
                [cleanEmail, hashPassword(password || '')]
            );
        }

        if (result.rows.length === 0) {
            return res.render('node', emptyAuthPayload('Invalid email or password.'));
        }

        const loggedUser = result.rows[0];
        console.log(`LOGIN => ${loggedUser.email} | ROLE: ${loggedUser.role}`);
        setSessionCookie(res, loggedUser.id);
        res.redirect('/');
    } catch {
        res.render('node', emptyAuthPayload('Login failed. Please try again.'));
    }
});

router.get('/logout', (req, res) => {
    clearSessionCookie(res);
    res.redirect('/');
});

module.exports = router;