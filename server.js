require('dotenv').config();
const express = require('express');
const path = require('path');

const { pool, setupDatabase } = require('./config/db');
const { uploadDir } = require('./config/upload');
const {
    securityHeaders,
    authRateLimiter,
    apiRateLimiter,
    sanitizeBody,
} = require('./middleware/security');

const pageRoutes = require('./routes/pageRoutes');
const authRoutes = require('./routes/authRoutes');
const noteRoutes = require('./routes/noteRoutes');
const taskRoutes = require('./routes/taskRoutes');
const linkAiRoutes = require('./routes/linkAiRoutes');
const settingsRoutes = require('./routes/settingsRoutes');

const app = express();
const PORT = process.env.PORT || 3000;

app.set('trust proxy', 1);
app.disable('x-powered-by');

setupDatabase();

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));

app.use(securityHeaders);
app.use(express.static(path.join(__dirname, 'public')));
app.use('/css', express.static(path.join(__dirname, 'public', 'css')));
app.use('/java', express.static(path.join(__dirname, 'public', 'java')));
app.use('/images', express.static(path.join(__dirname, 'public', 'images')));
app.use('/uploads', express.static(uploadDir));

app.use(express.json({ limit: '15mb' }));
app.use(express.urlencoded({ extended: true, limit: '15mb' }));
app.use(sanitizeBody);

// Cloud Health Check Endpoint
app.get('/health', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ status: 'ok', database: 'connected', uptime: Math.floor(process.uptime()) });
    } catch {
        res.status(503).json({ status: 'degraded', database: 'disconnected' });
    }
});

app.use('/', pageRoutes);
app.use('/auth', authRateLimiter, authRoutes);

// Single clean /api pipeline (rate-limiter runs once per request)
app.use('/api', apiRateLimiter, noteRoutes, taskRoutes, linkAiRoutes, settingsRoutes);

// Clean JSON 404 for unknown API paths
app.use('/api', (req, res) => {
    res.status(404).json({ error: `API route not found: ${req.method} ${req.originalUrl}` });
});

app.use((err, req, res, next) => {
    if (err) {
        return res.status(400).json({ error: err.message || 'Something went wrong.' });
    }
    next();
});

app.listen(PORT, () => {
    console.log(`NoteX Workspace running on http://localhost:${PORT}`);
});