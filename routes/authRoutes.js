const express = require('express');
const crypto = require('crypto');
const dns = require('dns').promises;
const nodemailer = require('nodemailer');
const { pool, MASTER_ADMIN, hashPassword, syncMasterAdmin } = require('../config/db');
const { getCurrentUser, setSessionCookie, clearSessionCookie } = require('../middleware/auth');

const router = express.Router();

let authSchemaReady = false;
async function ensureAuthSchema() {
    if (authSchemaReady) return;
    try {
        await pool.query(`
            ALTER TABLE users ADD COLUMN IF NOT EXISTS is_temp BOOLEAN DEFAULT false;
            CREATE TABLE IF NOT EXISTS email_otps (
                email VARCHAR(150) PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                password_hash TEXT NOT NULL,
                otp_hash TEXT NOT NULL,
                is_temp BOOLEAN DEFAULT false,
                expires_at TIMESTAMPTZ NOT NULL,
                attempts INT DEFAULT 0,
                created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
            );
        `);
        authSchemaReady = true;
    } catch {
        // Ignore concurrent migration
    }
}

const TEMP_MAIL_DOMAINS = new Set([
    'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'tmpmail.org', 'tmpmail.net',
    '10minutemail.com', '10minutemail.net', 'guerrillamail.com', 'guerrillamail.info',
    'sharklasers.com', 'grr.la', 'yopmail.com', 'yopmail.fr', 'mailinator.com',
    'trashmail.com', 'mohmal.com', 'getnada.com', 'dispostable.com', 'maildrop.cc',
    'fakeinbox.com', 'emailondeck.com', 'throwawaymail.com', 'mintemail.com',
    'mailnesia.com', 'tempail.com', 'burnermail.io', 'inboxbear.com', 'dropmail.me',
    'harakirimail.com', 'mytemp.email', 'fakemail.net', 'tempr.email', 'mailcatch.com',
]);

function isDisposableOrTempEmail(email) {
    const clean = String(email || '').trim().toLowerCase();
    const parts = clean.split('@');
    if (parts.length !== 2) return true;
    const domain = parts[1];
    if (domain === 'gmail.com' || domain === 'googlemail.com') return false;
    if (TEMP_MAIL_DOMAINS.has(domain)) return true;
    if (/(temp|trash|fake|throw|burner|minute|guerrilla|yopmail|mailinator|dispos)/i.test(domain)) {
        return true;
    }
    return true;
}

function isValidGmailSyntax(email) {
    const clean = String(email || '').trim().toLowerCase();
    return /^[a-z0-9](?:[a-z0-9.]{4,28}[a-z0-9])?@(gmail|googlemail)\.com$/.test(clean) && !clean.includes('..');
}

async function hasValidMailServer(email) {
    try {
        const domain = String(email || '').split('@')[1];
        if (!domain) return false;
        const records = await dns.resolveMx(domain);
        return Array.isArray(records) && records.length > 0;
    } catch {
        return false;
    }
}

function createMailTransporter() {
    const user = (process.env.SMTP_USER || '').trim();
    const pass = (process.env.SMTP_PASS || '').replace(/\s+/g, '');
    if (!user || !pass) return null;
    return nodemailer.createTransport({
        host: 'smtp.gmail.com',
        port: 465,
        secure: true,
        auth: { user, pass },
    });
}

async function sendOtpEmail(toEmail, userName, otpCode) {
    const subject = `${otpCode} is your NoteX verification code`;
    const text = `Hi ${userName},\n\nYour NoteX 6-digit verification code is: ${otpCode}\nThis code expires in 5 minutes.\n\nIf you did not request this, ignore this email.`;
    const html = `
        <div style="font-family:Arial,sans-serif;max-width:460px;margin:0 auto;background:#070d19;color:#e2e8f0;padding:28px;border-radius:18px;border:1px solid #1e3a5f;">
            <h2 style="margin:0 0 8px;color:#38bdf8;">NoteX Verification</h2>
            <p style="margin:0 0 18px;color:#94a3b8;font-size:14px;">Hi ${userName}, enter this 6-digit code to verify your email and unlock your workspace:</p>
            <div style="font-size:32px;font-weight:800;letter-spacing:10px;text-align:center;background:#0f172a;color:#22d3ee;padding:16px;border-radius:12px;border:1px solid #0284c7;">
                ${otpCode}
            </div>
            <p style="margin:18px 0 0;color:#64748b;font-size:12px;">Valid for 5 minutes. Never share this code with anyone.</p>
        </div>
    `;

    // 1. Primary: Google Apps Script Webhook (Works 100% on Render)
    const webhookUrl = (process.env.OTP_WEBHOOK_URL || '').trim();
    if (webhookUrl) {
        const res = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
                secret: (process.env.OTP_WEBHOOK_SECRET || 'NOTEX_OTP_2026').trim(),
                to: toEmail,
                subject,
                text,
                html,
            }),
            redirect: 'follow',
        });

        const raw = await res.text();
        let data = null;
        try {
            data = JSON.parse(raw);
        } catch {
            console.error('[OTP Webhook Non-JSON]:', raw.slice(0, 200));
            throw new Error('OTP webhook permission/URL invalid. Re-deploy Apps Script with Anyone access.');
        }

        if (!res.ok || !data.ok) {
            console.error('[OTP Webhook Error]:', data?.error || res.status);
            throw new Error(data?.error || 'OTP email delivery failed.');
        }
        return;
    }

    // 2. Fallback: Local SMTP
    const transporter = createMailTransporter();
    if (!transporter) {
        throw new Error('OTP email service is not configured. Add OTP_WEBHOOK_URL in Render Environment.');
    }

    const fromUser = (process.env.SMTP_USER || '').trim();
    await transporter.sendMail({
        from: `"NoteX Security" <${fromUser}>`,
        to: toEmail,
        subject,
        text,
        html,
    });
}

const emptyAuthPayload = (authError) => ({
    user: null,
    notes: [],
    tasks: [],
    noteLinks: [],
    stats: { totalNotes: 0, tasksCompleted: 0, tasksPending: 0 },
    counts: { active: 0, pinned: 0, favorites: 0, archived: 0, trashed: 0 },
    scratchContent: '',
    googleClientId: (process.env.GOOGLE_CLIENT_ID || '').trim(),
    authError,
});

// ==================== 1. SEND 6-DIGIT EMAIL OTP ====================
router.post('/send-otp', async (req, res) => {
    try {
        await ensureAuthSchema();
        const cleanName = String(req.body.name || '').trim();
        const cleanEmail = String(req.body.email || '').trim().toLowerCase();
        const cleanPass = String(req.body.password || '').trim();

        if (!cleanName || cleanName.length < 2) {
            return res.status(400).json({ error: 'Name must be at least 2 characters.' });
        }
        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            return res.status(400).json({ error: 'Enter a valid email address.' });
        }
        if (!cleanPass || cleanPass.length < 4) {
            return res.status(400).json({ error: 'Password must be at least 4 characters.' });
        }

        const isTemp = isDisposableOrTempEmail(cleanEmail);
        if (!isTemp && !isValidGmailSyntax(cleanEmail)) {
            return res.status(400).json({ error: 'Enter a valid @gmail.com address (min 6 chars before @).' });
        }

        const mxOk = await hasValidMailServer(cleanEmail);
        if (!mxOk) {
            return res.status(400).json({ error: 'This email domain does not exist. Use a real Gmail address.' });
        }

        const existing = await pool.query('SELECT id FROM users WHERE LOWER(email) = $1', [cleanEmail]);
        if (existing.rows.length > 0) {
            return res.status(400).json({ error: 'This email is already registered. Please sign in.' });
        }

        const otpCode = String(crypto.randomInt(100000, 1000000));
        const otpHash = hashPassword(otpCode);
        const passHash = hashPassword(cleanPass);

        await sendOtpEmail(cleanEmail, cleanName, otpCode);

        await pool.query(
            `INSERT INTO email_otps (email, name, password_hash, otp_hash, is_temp, expires_at, attempts)
             VALUES ($1, $2, $3, $4, $5, NOW() + INTERVAL '5 minutes', 0)
             ON CONFLICT (email) DO UPDATE SET
                name = EXCLUDED.name,
                password_hash = EXCLUDED.password_hash,
                otp_hash = EXCLUDED.otp_hash,
                is_temp = EXCLUDED.is_temp,
                expires_at = EXCLUDED.expires_at,
                attempts = 0,
                created_at = CURRENT_TIMESTAMP`,
            [cleanEmail, cleanName, passHash, otpHash, isTemp]
        );

        res.json({ success: true, email: cleanEmail, isTemp });
    } catch (err) {
        res.status(500).json({ error: err.message || 'Failed to send verification code.' });
    }
});

// ==================== 2. VERIFY 6-DIGIT OTP & CREATE ACCOUNT ====================
router.post('/verify-otp', async (req, res) => {
    try {
        await ensureAuthSchema();
        const cleanEmail = String(req.body.email || '').trim().toLowerCase();
        const otp = String(req.body.otp || '').replace(/\D/g, '').trim();

        if (!cleanEmail || otp.length !== 6) {
            return res.status(400).json({ error: 'Enter the complete 6-digit code.' });
        }

        const recordRes = await pool.query('SELECT * FROM email_otps WHERE email = $1', [cleanEmail]);
        const record = recordRes.rows[0];
        if (!record) {
            return res.status(400).json({ error: 'No pending OTP found. Click Resend.' });
        }

        if (new Date(record.expires_at).getTime() < Date.now()) {
            await pool.query('DELETE FROM email_otps WHERE email = $1', [cleanEmail]);
            return res.status(400).json({ error: 'OTP expired. Request a fresh code.' });
        }

        if (record.attempts >= 5) {
            await pool.query('DELETE FROM email_otps WHERE email = $1', [cleanEmail]);
            return res.status(429).json({ error: 'Too many wrong attempts. Request a new OTP.' });
        }

        if (record.otp_hash !== hashPassword(otp)) {
            await pool.query('UPDATE email_otps SET attempts = attempts + 1 WHERE email = $1', [cleanEmail]);
            return res.status(400).json({ error: 'Incorrect OTP. Check your inbox and try again.' });
        }

        const existing = await pool.query('SELECT id FROM users WHERE LOWER(email) = $1', [cleanEmail]);
        if (existing.rows.length > 0) {
            await pool.query('DELETE FROM email_otps WHERE email = $1', [cleanEmail]);
            return res.status(400).json({ error: 'Account already exists. Please sign in.' });
        }

        const inserted = await pool.query(
            "INSERT INTO users (name, email, password, role, is_temp) VALUES ($1, $2, $3, 'user', $4) RETURNING id",
            [record.name, cleanEmail, record.password_hash, Boolean(record.is_temp)]
        );

        await pool.query('DELETE FROM email_otps WHERE email = $1', [cleanEmail]);
        setSessionCookie(res, inserted.rows[0].id);

        res.json({ success: true, isTemp: Boolean(record.is_temp) });
    } catch (err) {
        res.status(500).json({ error: err.message || 'OTP verification failed.' });
    }
});

// ==================== 3. SIGN IN WITH GOOGLE (1-CLICK OAUTH) ====================
router.post('/google', async (req, res) => {
    try {
        await ensureAuthSchema();
        const credential = String(req.body.credential || '').trim();
        const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();

        if (!clientId) {
            return res.status(503).json({ error: 'Google Sign-In is not configured on server.' });
        }
        if (!credential) {
            return res.status(400).json({ error: 'Missing Google token.' });
        }

        const verifyRes = await fetch(
            `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`
        );
        if (!verifyRes.ok) {
            return res.status(401).json({ error: 'Invalid Google sign-in token.' });
        }

        const payload = await verifyRes.json();
        if (payload.aud !== clientId) {
            return res.status(401).json({ error: 'Google token audience mismatch.' });
        }
        if (String(payload.email_verified) !== 'true' || !payload.email) {
            return res.status(400).json({ error: 'Your Google email is not verified.' });
        }

        const cleanEmail = String(payload.email).trim().toLowerCase();
        const cleanName = String(payload.name || cleanEmail.split('@')[0]).trim().slice(0, 80);

        if (cleanEmail === MASTER_ADMIN.email) {
            const adminId = await syncMasterAdmin();
            setSessionCookie(res, adminId);
            return res.json({ success: true, name: MASTER_ADMIN.name, role: 'admin' });
        }

        let userRes = await pool.query('SELECT id, name, role FROM users WHERE LOWER(email) = $1', [cleanEmail]);
        let userId;

        if (userRes.rows.length > 0) {
            userId = userRes.rows[0].id;
            await pool.query('UPDATE users SET is_temp = false WHERE id = $1', [userId]);
        } else {
            const randomPwdHash = hashPassword(crypto.randomBytes(24).toString('hex'));
            const created = await pool.query(
                "INSERT INTO users (name, email, password, role, is_temp) VALUES ($1, $2, $3, 'user', false) RETURNING id",
                [cleanName, cleanEmail, randomPwdHash]
            );
            userId = created.rows[0].id;
        }

        setSessionCookie(res, userId);
        res.json({ success: true, name: cleanName, role: 'user' });
    } catch (err) {
        res.status(500).json({ error: err.message || 'Google Sign-In failed.' });
    }
});

// ==================== 4. DIRECT REGISTER FALLBACK (BLOCKED WITHOUT OTP) ====================
router.post('/register', (req, res) => {
    return res.render('node', emptyAuthPayload('Please verify your email with OTP or use Sign in with Google.'));
});

// ==================== 5. EMAIL + PASSWORD LOGIN ====================
router.post('/login', async (req, res) => {
    const { email, password } = req.body;

    try {
        await ensureAuthSchema();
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
        if (loggedUser.email.trim().toLowerCase() !== MASTER_ADMIN.email && isDisposableOrTempEmail(loggedUser.email)) {
            await pool.query('UPDATE users SET is_temp = true WHERE id = $1', [loggedUser.id]);
        }

        console.log(`LOGIN => ${loggedUser.email} | ROLE: ${loggedUser.role}`);
        setSessionCookie(res, loggedUser.id);
        res.redirect('/');
    } catch {
        res.render('node', emptyAuthPayload('Login failed. Please try again.'));
    }
});

// ==================== 6. LOGOUT (AUTO-DELETES TEMP MAIL ACCOUNTS) ====================
router.get('/logout', async (req, res) => {
    try {
        await ensureAuthSchema();
        const currentUser = await getCurrentUser(req);

        if (currentUser && currentUser.email.trim().toLowerCase() !== MASTER_ADMIN.email) {
            const check = await pool.query(
                'SELECT id, email, COALESCE(is_temp, false) AS is_temp FROM users WHERE id = $1',
                [currentUser.id]
            );
            const u = check.rows[0];
            if (u && (u.is_temp || isDisposableOrTempEmail(u.email))) {
                const client = await pool.connect();
                try {
                    await client.query('BEGIN');
                    await client.query(
                        'DELETE FROM note_links WHERE user_id = $1 OR source_note_id IN (SELECT id FROM notes WHERE user_id = $1) OR target_note_id IN (SELECT id FROM notes WHERE user_id = $1)',
                        [u.id]
                    );
                    await client.query('DELETE FROM tasks WHERE user_id = $1', [u.id]);
                    await client.query('DELETE FROM notes WHERE user_id = $1', [u.id]);
                    await client.query('DELETE FROM users WHERE id = $1', [u.id]);
                    await client.query('COMMIT');
                    console.log(`AUTO-DELETED TEMP ACCOUNT ON LOGOUT => ${u.email}`);
                } catch {
                    await client.query('ROLLBACK');
                } finally {
                    client.release();
                }
            }
        }
    } catch {
        // Always proceed with logout
    }

    clearSessionCookie(res);
    res.redirect('/');
});

module.exports = router;