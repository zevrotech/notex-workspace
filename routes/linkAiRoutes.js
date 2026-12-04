const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth);

const STOP_WORDS = new Set([
    'the', 'is', 'in', 'at', 'of', 'on', 'and', 'a', 'to', 'for', 'with', 'that', 'this',
    'it', 'as', 'are', 'was', 'were', 'be', 'by', 'or', 'from', 'an', 'not', 'but', 'have',
    'has', 'had', 'you', 'your', 'we', 'our', 'they', 'their', 'can', 'will', 'just', 'into',
    'about', 'also', 'more', 'some', 'very', 'then', 'than', 'when', 'what', 'which', 'how',
    'all', 'any', 'each', 'only', 'make', 'like', 'been', 'being', 'does', 'did', 'done',
    'hai', 'hain', 'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'aur', 'par', 'ye', 'yeh',
    'woh', 'kya', 'karna', 'kar', 'liye', 'bhi', 'nahi', 'hota', 'hoti',
]);

function stripHtml(html) {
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

function escapeHtml(str) {
    return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

// ==================== 1. CONNECTED NOTES & BACKLINKS ====================

// GET outgoing links, backlinks & smart related notes for one note
router.get('/notes/:id/connections', async (req, res) => {
    try {
        const user = req.user;
        const noteId = parseInt(req.params.id, 10);
        if (!Number.isInteger(noteId)) return res.status(400).json({ error: 'Invalid note ID.' });

        const isAdmin = user.role === 'admin';
        const noteCheck = await pool.query(
            isAdmin
                ? 'SELECT id, title, category, tags FROM notes WHERE id = $1'
                : 'SELECT id, title, category, tags FROM notes WHERE id = $1 AND user_id = $2',
            isAdmin ? [noteId] : [noteId, user.id]
        );

        if (noteCheck.rows.length === 0) return res.status(404).json({ error: 'Note not found.' });
        const currentNote = noteCheck.rows[0];
        const currentTags = Array.isArray(currentNote.tags)
            ? currentNote.tags.map((t) => String(t).toLowerCase())
            : [];

        const scopeFilter = isAdmin ? '' : ' AND n.user_id = $2';
        const params = isAdmin ? [noteId] : [noteId, user.id];

        const [outRes, backRes, candRes] = await Promise.all([
            pool.query(
                `SELECT n.id, n.title, n.category, n.updated_at
                 FROM note_links l
                 INNER JOIN notes n ON l.target_note_id = n.id
                 WHERE l.source_note_id = $1 AND COALESCE(n.is_trashed, false) = false${scopeFilter}
                 ORDER BY l.created_at DESC`,
                params
            ),
            pool.query(
                `SELECT n.id, n.title, n.category, n.updated_at
                 FROM note_links l
                 INNER JOIN notes n ON l.source_note_id = n.id
                 WHERE l.target_note_id = $1 AND COALESCE(n.is_trashed, false) = false${scopeFilter}
                 ORDER BY l.created_at DESC`,
                params
            ),
            pool.query(
                isAdmin
                    ? `SELECT id, title, category, tags, updated_at FROM notes WHERE id != $1 AND COALESCE(is_trashed, false) = false`
                    : `SELECT id, title, category, tags, updated_at FROM notes WHERE id != $1 AND user_id = $2 AND COALESCE(is_trashed, false) = false`,
                params
            ),
        ]);

        const alreadyLinkedIds = new Set([
            ...outRes.rows.map((r) => r.id),
            ...backRes.rows.map((r) => r.id),
        ]);

        // Smart Related Notes scoring (matching tags + same category)
        const related = candRes.rows
            .filter((n) => !alreadyLinkedIds.has(n.id))
            .map((n) => {
                const nTags = Array.isArray(n.tags) ? n.tags.map((t) => String(t).toLowerCase()) : [];
                const sharedTags = nTags.filter((t) => currentTags.includes(t));
                let score = sharedTags.length * 3;
                if (n.category && n.category === currentNote.category) score += 1;
                return {
                    id: n.id,
                    title: n.title,
                    category: n.category,
                    sharedTags,
                    score,
                };
            })
            .filter((n) => n.score > 0)
            .sort((a, b) => b.score - a.score)
            .slice(0, 5);

        res.json({
            outgoing: outRes.rows,
            backlinks: backRes.rows,
            related,
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// CREATE CONNECTION (Source Note -> Target Note)
router.post('/notes/:id/links', async (req, res) => {
    try {
        const user = req.user;
        const sourceId = parseInt(req.params.id, 10);
        const targetId = parseInt(req.body.target_note_id, 10);

        if (!Number.isInteger(sourceId) || !Number.isInteger(targetId)) {
            return res.status(400).json({ error: 'Valid source and target note IDs are required.' });
        }
        if (sourceId === targetId) {
            return res.status(400).json({ error: 'A note cannot be linked to itself.' });
        }

        const isAdmin = user.role === 'admin';
        const validNotes = await pool.query(
            isAdmin
                ? 'SELECT id, title, category FROM notes WHERE id = ANY($1::int[]) AND COALESCE(is_trashed, false) = false'
                : 'SELECT id, title, category FROM notes WHERE id = ANY($1::int[]) AND user_id = $2 AND COALESCE(is_trashed, false) = false',
            isAdmin ? [[sourceId, targetId]] : [[sourceId, targetId], user.id]
        );

        if (validNotes.rows.length < 2) {
            return res.status(404).json({ error: 'One or both notes were not found.' });
        }

        const exists = await pool.query(
            'SELECT id FROM note_links WHERE source_note_id = $1 AND target_note_id = $2',
            [sourceId, targetId]
        );

        if (exists.rows.length === 0) {
            await pool.query(
                'INSERT INTO note_links (user_id, source_note_id, target_note_id) VALUES ($1, $2, $3)',
                [user.id, sourceId, targetId]
            );
        }

        const targetNote = validNotes.rows.find((n) => n.id === targetId);
        res.json({ success: true, source_note_id: sourceId, target_note_id: targetId, target: targetNote });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// REMOVE CONNECTION
router.delete('/notes/:id/links/:targetId', async (req, res) => {
    try {
        const user = req.user;
        const sourceId = parseInt(req.params.id, 10);
        const targetId = parseInt(req.params.targetId, 10);

        if (!Number.isInteger(sourceId) || !Number.isInteger(targetId)) {
            return res.status(400).json({ error: 'Invalid link IDs.' });
        }

        if (user.role === 'admin') {
            await pool.query(
                'DELETE FROM note_links WHERE source_note_id = $1 AND target_note_id = $2',
                [sourceId, targetId]
            );
        } else {
            await pool.query(
                'DELETE FROM note_links WHERE source_note_id = $1 AND target_note_id = $2 AND user_id = $3',
                [sourceId, targetId, user.id]
            );
        }

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ==================== 2. HYBRID AI ASSISTANT ENGINE ====================

function offlineSummarize(title, plainText) {
    const sentences = plainText
        .replace(/\n+/g, '. ')
        .split(/(?<=[.!?])\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 18);

    if (sentences.length === 0) {
        return {
            summary: plainText ? `• ${plainText.slice(0, 180)}` : 'Note is too short to summarize.',
            bullets: plainText ? [plainText.slice(0, 180)] : [],
        };
    }

    const freq = {};
    plainText
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .forEach((w) => {
            if (w.length > 2 && !STOP_WORDS.has(w)) {
                freq[w] = (freq[w] || 0) + 1;
            }
        });

    const scored = sentences.map((sent, index) => {
        const words = sent.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/);
        let score = words.reduce((acc, w) => acc + (freq[w] || 0), 0) / Math.max(words.length, 4);
        if (index === 0) score *= 1.35; // Opening sentence boost
        return { sent, index, score };
    });

    const top = scored
        .sort((a, b) => b.score - a.score)
        .slice(0, Math.min(4, sentences.length))
        .sort((a, b) => a.index - b.index)
        .map((item) => item.sent);

    return {
        summary: top.map((b) => `• ${b}`).join('\n'),
        bullets: top,
    };
}

function offlineExtractTasks(plainText) {
    const lines = plainText
        .split(/\n+/)
        .map((l) => l.replace(/^[-*•\d.)\s]+/, '').trim())
        .filter((l) => l.length >= 4);

    const actionRegex =
        /\b(todo|to-do|need to|must|should|fix|build|create|finish|complete|review|buy|call|send|prepare|study|submit|check|update|deploy|test|write|learn|read|revise|schedule|make|add|remove|clean|karna|banana|padhna)\b/i;

    const tasks = [];
    const seen = new Set();

    const addTask = (text) => {
        const clean = text.replace(/^(todo|task)[:\-\s]+/i, '').trim().slice(0, 120);
        const key = clean.toLowerCase();
        if (clean.length >= 4 && !seen.has(key)) {
            seen.add(key);
            const highPriority = /\b(urgent|asap|today|deadline|exam|important|must|immediately)\b/i.test(clean);
            tasks.push({ title: clean, priority: highPriority ? 'high' : 'medium' });
        }
    };

    lines.forEach((line) => {
        if (actionRegex.test(line)) {
            addTask(line);
        } else {
            line.split(/(?<=[.!?])\s+/).forEach((s) => {
                if (actionRegex.test(s)) addTask(s);
            });
        }
    });

    if (tasks.length === 0) {
        lines.slice(0, 4).forEach((l) => addTask(l));
    }

    return tasks.slice(0, 8);
}

function offlineSuggestTags(title, plainText) {
    const scores = {};
    const addWords = (text, weight) => {
        String(text || '')
            .toLowerCase()
            .replace(/[^a-z0-9\s-]/g, ' ')
            .split(/\s+/)
            .forEach((w) => {
                if (w.length >= 3 && w.length <= 22 && !STOP_WORDS.has(w) && !/^\d+$/.test(w)) {
                    scores[w] = (scores[w] || 0) + weight;
                }
            });
    };

    addWords(title, 3);
    addWords(plainText, 1);

    return Object.entries(scores)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5)
        .map(([word]) => word);
}

function offlinePolishHtml(plainText) {
    const rawLines = plainText.split(/\n+/).map((l) => l.trim()).filter(Boolean);
    if (rawLines.length === 0) return '';

    const htmlParts = [];
    let listItems = [];

    const flushList = () => {
        if (listItems.length > 0) {
            htmlParts.push(`<ul>${listItems.map((li) => `<li>${escapeHtml(li)}</li>`).join('')}</ul>`);
            listItems = [];
        }
    };

    const polishSentence = (str) => {
        let s = str.replace(/\s+/g, ' ').trim();
        s = s.replace(/\bi\b/g, 'I');
        s = s.charAt(0).toUpperCase() + s.slice(1);
        if (s.length > 24 && !/[.!?:]$/.test(s)) s += '.';
        return s;
    };

    rawLines.forEach((line) => {
        if (/^[-*•]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
            const cleanItem = line.replace(/^([-*•]|\d+[.)])\s+/, '');
            listItems.push(polishSentence(cleanItem));
        } else {
            flushList();
            if (line.length < 48 && !/[.!?]$/.test(line) && rawLines.length > 1) {
                htmlParts.push(`<h3>${escapeHtml(line.charAt(0).toUpperCase() + line.slice(1))}</h3>`);
            } else {
                htmlParts.push(`<p>${escapeHtml(polishSentence(line))}</p>`);
            }
        }
    });

    flushList();
    return htmlParts.join('');
}

function extractGeminiText(data) {
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const nonThought = parts.filter((p) => typeof p?.text === 'string' && !p.thought);
    const allText = parts.filter((p) => typeof p?.text === 'string');
    return (nonThought.length ? nonThought : allText)
        .map((p) => p.text)
        .join('\n')
        .trim();
}

async function callGeminiViaWebhook(endpoint, payload) {
    const webhookUrl = (process.env.OTP_WEBHOOK_URL || '').trim();
    if (!webhookUrl) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 25000);
    try {
        const res = await fetch(webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify({
                secret: (process.env.OTP_WEBHOOK_SECRET || 'NOTEX_OTP_2026').trim(),
                type: 'gemini',
                endpoint,
                payload,
            }),
            redirect: 'follow',
            signal: controller.signal,
        });
        const wrapped = await res.json().catch(() => null);
        if (!wrapped || !wrapped.ok) {
            return { ok: false, status: 500, data: { error: { message: wrapped?.error || 'AI relay failed.' } } };
        }
        const parsed = JSON.parse(wrapped.body || '{}');
        return { ok: wrapped.status >= 200 && wrapped.status < 300, status: wrapped.status, data: parsed };
    } catch (err) {
        return { ok: false, status: 500, data: { error: { message: err.message || 'AI relay timeout.' } } };
    } finally {
        clearTimeout(timer);
    }
}

async function callGeminiModel(apiKey, promptText) {
    const models = ['gemini-2.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];
    const payload = { contents: [{ parts: [{ text: promptText }] }] };
    let lastError = 'Gemini API request failed.';

    for (const model of models) {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
        try {
            const response = await fetch(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            let data = await response.json().catch(() => ({}));
            let ok = response.ok;
            let status = response.status;

            // If Render's region is blocked by Google, automatically relay via US Apps Script
            const rawErr = String(data?.error?.message || '');
            if (!ok && /location is not supported/i.test(rawErr)) {
                const relayed = await callGeminiViaWebhook(endpoint, payload);
                if (relayed) {
                    ok = relayed.ok;
                    status = relayed.status;
                    data = relayed.data;
                }
            }

            if (!ok) {
                lastError = data?.error?.message || `HTTP ${status} on ${model}`;
                console.error(`[Gemini Error] ${model} (${status}):`, lastError);
                continue;
            }

            const text = extractGeminiText(data);
            if (text) return { text, error: null };
        } catch (err) {
            lastError = err.message || 'Network error reaching Gemini API.';
            console.error(`[Gemini Network Error] ${model}:`, lastError);
        }
    }
    return { text: null, error: lastError };
}
async function tryGeminiLiveAI(action, title, plainText, customPrompt = '') {
    const apiKey = (process.env.GEMINI_API_KEY || '').trim();
    if (!apiKey) return { error: 'GEMINI_API_KEY missing in .env / Render Environment.' };
    if (typeof fetch !== 'function') return { error: 'Node fetch unavailable.' };

    const prompts = {
        summarize: `Summarize this note into 3 to 5 crisp bullet points (plain text, each starting with "• "). Title: "${title}"\nContent:\n${plainText}`,
        extract_tasks: `Extract actionable tasks from this note. Return ONLY a valid JSON array of objects like [{"title":"...","priority":"high|medium|low"}]. No markdown fences. Title: "${title}"\nContent:\n${plainText}`,
        suggest_tags: `Suggest 4 to 5 concise single-word lowercase tags for this note. Return ONLY a valid JSON array of strings like ["javascript","react"]. No markdown fences. Title: "${title}"\nContent:\n${plainText}`,
        polish: `Rewrite and structure this note cleanly with proper grammar, headings (<h3>), paragraphs (<p>), and bullet lists (<ul><li>). Return ONLY clean HTML (no markdown fences). Title: "${title}"\nContent:\n${plainText}`,
        expand: `Expand this note into a detailed, well-structured, easy-to-read note with headings (<h3>), clear explanations (<p>), and practical bullet points (<ul><li>). Return ONLY clean HTML (no markdown fences). Title: "${title}"\nContent:\n${plainText}`,
        translate: `Rewrite and explain this note in simple, natural everyday Hinglish (Hindi written in English letters) so it is super easy to remember and revise. Return ONLY clean HTML using <h3>, <p>, <ul><li> (no markdown fences). Title: "${title}"\nContent:\n${plainText}`,
        study_qa: `Create 4 to 5 important Q&A / revision questions with crisp answers based on this note. Return ONLY clean HTML using <h3>, <p><strong>Q:</strong> ...</p>, <p><strong>A:</strong> ...</p> (no markdown fences). Title: "${title}"\nContent:\n${plainText}`,
        custom: `You are NoteX AI Assistant inside a note editor. Follow the user's instruction accurately.\nUser Instruction: "${customPrompt}"\nCurrent Note Title: "${title}"\nCurrent Note Content:\n${plainText || '(Empty note — generate fresh content directly)'}\n\nReturn ONLY clean HTML using <h3>, <p>, <ul><li>, <strong>, <pre><code> where helpful (no markdown fences, no \`\`\`html wrapper).`,
    };

    const { text: rawText, error } = await callGeminiModel(apiKey, prompts[action]);
    if (!rawText) return { error };

    const cleanText = rawText.replace(/^```[a-z]*\n?/i, '').replace(/```$/i, '').trim();

    try {
        if (action === 'summarize') {
            const bullets = cleanText.split('\n').map((l) => l.replace(/^[•\-*]\s*/, '').trim()).filter(Boolean);
            return { data: { engine: 'Gemini Live AI', summary: cleanText, bullets } };
        }
        if (action === 'extract_tasks') {
            const parsed = JSON.parse(cleanText);
            if (Array.isArray(parsed)) return { data: { engine: 'Gemini Live AI', tasks: parsed.slice(0, 8) } };
        }
        if (action === 'suggest_tags') {
            const parsed = JSON.parse(cleanText);
            if (Array.isArray(parsed)) return { data: { engine: 'Gemini Live AI', tags: parsed.slice(0, 6) } };
        }
        if (['polish', 'expand', 'translate', 'study_qa', 'custom'].includes(action)) {
            return { data: { engine: 'Gemini Live AI', polishedHtml: cleanText } };
        }
        return { error: 'Unexpected AI format.' };
    } catch {
        if (['polish', 'expand', 'translate', 'study_qa', 'custom'].includes(action)) {
            return { data: { engine: 'Gemini Live AI', polishedHtml: `<p>${cleanText.replace(/\n/g, '<br>')}</p>` } };
        }
        return { error: 'Failed to parse Gemini response.' };
    }
}

router.post('/ai/assist', async (req, res) => {
    try {
        const { action, title, content, prompt } = req.body;
        const plainText = stripHtml(content);
        const cleanTitle = String(title || '').trim();
        const cleanPrompt = String(prompt || '').trim();

        const allowed = ['summarize', 'extract_tasks', 'suggest_tags', 'polish', 'expand', 'translate', 'study_qa', 'custom'];
        if (!allowed.includes(action)) {
            return res.status(400).json({ error: 'Unsupported AI action.' });
        }
        if (action === 'custom' && !cleanPrompt) {
            return res.status(400).json({ error: 'Type an instruction for AI first.' });
        }
        if (action !== 'custom' && !plainText && !cleanTitle) {
            return res.status(400).json({ error: 'Write a title or note content first.' });
        }

        const liveResult = await tryGeminiLiveAI(action, cleanTitle, plainText, cleanPrompt);
        if (liveResult?.data) return res.json(liveResult.data);

        if (['expand', 'translate', 'study_qa', 'custom'].includes(action)) {
            return res.status(503).json({
                error: liveResult?.error || 'Gemini Live AI unavailable. Check GEMINI_API_KEY.',
            });
        }

        if (action === 'summarize') {
            const out = offlineSummarize(cleanTitle, plainText);
            return res.json({ engine: 'NoteX Smart Engine', ...out });
        }
        if (action === 'extract_tasks') {
            const tasks = offlineExtractTasks(plainText || cleanTitle);
            return res.json({ engine: 'NoteX Smart Engine', tasks });
        }
        if (action === 'suggest_tags') {
            const tags = offlineSuggestTags(cleanTitle, plainText);
            return res.json({ engine: 'NoteX Smart Engine', tags });
        }
        if (action === 'polish') {
            const polishedHtml = offlinePolishHtml(plainText || cleanTitle);
            return res.json({ engine: 'NoteX Smart Engine', polishedHtml });
        }
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

module.exports = router;