const path = require('path');
const multer = require('multer');

const uploadDir = path.join(__dirname, '..', 'public', 'uploads');

const allowedMimeTypes = new Set([
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/svg+xml',
]);

const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
        fileSize: 5 * 1024 * 1024,
        fieldSize: 15 * 1024 * 1024,
    },
    fileFilter: (req, file, cb) => {
        if (allowedMimeTypes.has(file.mimetype)) {
            cb(null, true);
        } else {
            cb(new Error('Only image files (JPG, PNG, WEBP, GIF) up to 5MB are allowed.'));
        }
    },
});

function fileToDataUrl(file) {
    if (!file || !file.buffer) return '';
    return `data:${file.mimetype};base64,${file.buffer.toString('base64')}`;
}

module.exports = { upload, uploadDir, fileToDataUrl };