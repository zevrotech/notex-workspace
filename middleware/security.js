const rateStore = new Map();

// Cleanup expired rate-limit entries every 5 minutes
setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of rateStore.entries()) {
        if (entry.resetAt <= now) rateStore.delete(key);
    }
}, 5 * 60 * 1000).unref();

// 1. HTTP SECURITY HEADERS (Zero-dependency Helmet alternative)
function securityHeaders(req, res, next) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('X-XSS-Protection', '1; mode=block');
    if (process.env.NODE_ENV === 'production') {
        res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
}

// 2. RATE LIMITER (Blocks Brute-Force Login & API Spam)
function createRateLimiter({ windowMs, max, keyPrefix, message }) {
    return (req, res, next) => {
        const ip = req.ip || req.socket?.remoteAddress || 'unknown';
        const key = `${keyPrefix}:${ip}`;
        const now = Date.now();
        let record = rateStore.get(key);

        if (!record || record.resetAt <= now) {
            record = { count: 1, resetAt: now + windowMs };
            rateStore.set(key, record);
            return next();
        }

        record.count += 1;
        if (record.count > max) {
            const retrySec = Math.ceil((record.resetAt - now) / 1000);
            res.setHeader('Retry-After', String(retrySec));
            if (req.originalUrl.startsWith('/api')) {
                return res.status(429).json({ error: message || 'Too many requests. Please wait.' });
            }
            return res.status(429).send(message || 'Too many attempts. Please try again later.');
        }

        next();
    };
}

const authRateLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20,                  // max 20 login/register tries per IP
    keyPrefix: 'auth',
    message: 'Too many login attempts. Please try again after 15 minutes.',
});

const apiRateLimiter = createRateLimiter({
    windowMs: 60 * 1000, // 1 minute
    max: 180,            // max 180 API requests per minute per IP
    keyPrefix: 'api',
    message: 'Rate limit exceeded. Slow down for a few seconds.',
});

// 3. SERVER-SIDE XSS INPUT SANITIZER (Preserves Quill HTML, strips dangerous scripts)
const SKIP_SANITIZE_KEYS = new Set(['password', 'currentPassword', 'newPassword', 'drawing_data']);

function cleanDangerousHtml(str) {
    return str
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '')
        .replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '')
        .replace(/<embed\b[^>]*>/gi, '')
        .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
        .replace(/javascript\s*:/gi, '');
}

function sanitizeValue(val, key = '') {
    if (SKIP_SANITIZE_KEYS.has(key)) return val;
    if (typeof val === 'string') return cleanDangerousHtml(val);
    if (Array.isArray(val)) return val.map((item) => sanitizeValue(item));
    if (val && typeof val === 'object') {
        const cleaned = {};
        for (const [k, v] of Object.entries(val)) {
            cleaned[k] = sanitizeValue(v, k);
        }
        return cleaned;
    }
    return val;
}

function sanitizeBody(req, res, next) {
    if (req.body && typeof req.body === 'object') {
        req.body = sanitizeValue(req.body);
    }
    next();
}

module.exports = {
    securityHeaders,
    authRateLimiter,
    apiRateLimiter,
    sanitizeBody,
};