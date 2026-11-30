const crypto = require('crypto');
const { pool, MASTER_ADMIN } = require('../config/db');

const SESSION_SECRET =
    process.env.SESSION_SECRET ||
    crypto
        .createHash('sha256')
        .update(`${MASTER_ADMIN.email}:${MASTER_ADMIN.password}:notex_session_v1`)
        .digest('hex');

function signUserId(userId) {
    const idStr = String(userId);
    const sig = crypto.createHmac('sha256', SESSION_SECRET).update(idStr).digest('hex');
    return `${idStr}.${sig}`;
}

function verifySignedToken(token) {
    if (!token || typeof token !== 'string' || !token.includes('.')) return null;
    const [idStr, sig] = token.split('.');
    if (!/^\d+$/.test(idStr) || !sig) return null;

    const expected = crypto.createHmac('sha256', SESSION_SECRET).update(idStr).digest('hex');
    const a = Buffer.from(sig, 'utf8');
    const b = Buffer.from(expected, 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

    return parseInt(idStr, 10);
}

function getCookies(req) {
    const list = {};
    const rc = req.headers.cookie;
    if (rc) {
        rc.split(';').forEach((cookie) => {
            const parts = cookie.split('=');
            const key = parts.shift().trim();
            if (key) list[key] = decodeURIComponent(parts.join('='));
        });
    }
    return list;
}

function setSessionCookie(res, userId) {
    const signed = signUserId(userId);
    const secureFlag = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.setHeader(
        'Set-Cookie',
        `uid=${encodeURIComponent(signed)}; Path=/; Max-Age=604800; HttpOnly; SameSite=Lax${secureFlag}`
    );
}

function clearSessionCookie(res) {
    const secureFlag = process.env.NODE_ENV === 'production' ? '; Secure' : '';
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader(
        'Set-Cookie',
        `uid=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; SameSite=Lax${secureFlag}`
    );
}

async function getCurrentUser(req) {
    const cookies = getCookies(req);
    const userId = verifySignedToken(cookies.uid);
    if (!userId) return null;

    try {
        const result = await pool.query(
            'SELECT id, name, email, role, scratchpad, theme_pref, accent_color, default_category, notifications_enabled FROM users WHERE id = $1',
            [userId]
        );
        const user = result.rows[0];
        if (!user) return null;

        const isMaster = user.email.trim().toLowerCase() === MASTER_ADMIN.email;
        user.role = isMaster ? 'admin' : 'user';
        return user;
    } catch {
        return null;
    }
}

async function requireAuth(req, res, next) {
    const user = await getCurrentUser(req);
    if (!user) return res.status(401).json({ error: 'Unauthorized. Please sign in.' });
    req.user = user;
    next();
}

module.exports = {
    getCurrentUser,
    requireAuth,
    setSessionCookie,
    clearSessionCookie,
};