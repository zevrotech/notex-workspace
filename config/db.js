const { Pool } = require('pg');
const crypto = require('crypto');

const isCloud = Boolean(process.env.DATABASE_URL);

const pool = new Pool(
    isCloud
        ? {
              connectionString: process.env.DATABASE_URL,
              ssl: { rejectUnauthorized: false },
          }
        : {
              user: process.env.DB_USER || 'postgres',
              host: process.env.DB_HOST || 'localhost',
              database: process.env.DB_NAME || 'notex_db',
              password: process.env.DB_PASSWORD || '123',
              port: Number(process.env.DB_PORT) || 5432,
          }
);

const MASTER_ADMIN = {
    name: process.env.MASTER_ADMIN_NAME || 'aajay',
    email: (process.env.MASTER_ADMIN_EMAIL || 'admin@gmail.com').trim().toLowerCase(),
    password: (process.env.MASTER_ADMIN_PASSWORD || '@123').trim(),
};

function hashPassword(pwd) {
    return crypto.createHash('sha256').update(String(pwd)).digest('hex');
}

async function syncMasterAdmin() {
    const adminEmail = MASTER_ADMIN.email;
    const adminHash = hashPassword(MASTER_ADMIN.password);

    await pool.query(
        "UPDATE users SET role = 'user' WHERE LOWER(email) != $1 AND role = 'admin'",
        [adminEmail]
    );

    const adminCheck = await pool.query(
        'SELECT id FROM users WHERE LOWER(email) = $1',
        [adminEmail]
    );

    if (adminCheck.rows.length === 0) {
        const inserted = await pool.query(
            "INSERT INTO users (name, email, password, role) VALUES ($1, $2, $3, 'admin') RETURNING id",
            [MASTER_ADMIN.name, adminEmail, adminHash]
        );
        return inserted.rows[0].id;
    }

    await pool.query(
        "UPDATE users SET name = $1, password = $2, role = 'admin' WHERE id = $3",
        [MASTER_ADMIN.name, adminHash, adminCheck.rows[0].id]
    );
    return adminCheck.rows[0].id;
}

async function setupDatabase() {
    try {
        await pool.query(`
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                name VARCHAR(100) NOT NULL,
                email VARCHAR(150) NOT NULL,
                password TEXT NOT NULL,
                role VARCHAR(20) DEFAULT 'user',
                scratchpad TEXT DEFAULT '',
                theme_pref VARCHAR(20) DEFAULT 'dark',
                accent_color VARCHAR(30) DEFAULT '#00d4ff',
                default_category VARCHAR(50) DEFAULT 'Work',
                notifications_enabled BOOLEAN DEFAULT true,
                privacy_mode BOOLEAN DEFAULT false,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            ALTER TABLE users ADD COLUMN IF NOT EXISTS theme_pref VARCHAR(20) DEFAULT 'dark';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS accent_color VARCHAR(30) DEFAULT '#00d4ff';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS default_category VARCHAR(50) DEFAULT 'Work';
            ALTER TABLE users ADD COLUMN IF NOT EXISTS notifications_enabled BOOLEAN DEFAULT true;
            ALTER TABLE users ADD COLUMN IF NOT EXISTS privacy_mode BOOLEAN DEFAULT false;

            DELETE FROM users a USING users b WHERE a.id > b.id AND LOWER(a.email) = LOWER(b.email);
            CREATE UNIQUE INDEX IF NOT EXISTS users_unique_email_idx ON users (LOWER(email));

            CREATE TABLE IF NOT EXISTS notes (
                id SERIAL PRIMARY KEY,
                title VARCHAR(255) NOT NULL,
                category VARCHAR(50) DEFAULT 'Work',
                note_type VARCHAR(20) DEFAULT 'text',
                content TEXT DEFAULT '',
                checklist JSONB DEFAULT '[]',
                color VARCHAR(30) DEFAULT '#ffffff',
                text_color VARCHAR(30) DEFAULT '',
                font_style VARCHAR(100) DEFAULT 'Plus Jakarta Sans',
                pinned BOOLEAN DEFAULT false,
                is_favorite BOOLEAN DEFAULT false,
                is_archived BOOLEAN DEFAULT false,
                is_trashed BOOLEAN DEFAULT false,
                trashed_at TIMESTAMP,
                tags JSONB DEFAULT '[]',
                reminder_at TIMESTAMPTZ,
                image_url TEXT DEFAULT '',
                drawing_data TEXT DEFAULT '',
                user_id INT,
                author_name VARCHAR(100) DEFAULT 'User',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            ALTER TABLE notes ADD COLUMN IF NOT EXISTS font_style VARCHAR(100) DEFAULT 'Plus Jakarta Sans';
            ALTER TABLE notes ADD COLUMN IF NOT EXISTS text_color VARCHAR(30) DEFAULT '';
            ALTER TABLE notes ADD COLUMN IF NOT EXISTS user_id INT;
            ALTER TABLE notes ADD COLUMN IF NOT EXISTS author_name VARCHAR(100) DEFAULT 'User';
            ALTER TABLE notes ADD COLUMN IF NOT EXISTS is_favorite BOOLEAN DEFAULT false;
            ALTER TABLE notes ADD COLUMN IF NOT EXISTS is_archived BOOLEAN DEFAULT false;
            ALTER TABLE notes ADD COLUMN IF NOT EXISTS is_trashed BOOLEAN DEFAULT false;
            ALTER TABLE notes ADD COLUMN IF NOT EXISTS trashed_at TIMESTAMP;
            ALTER TABLE notes ADD COLUMN IF NOT EXISTS tags JSONB DEFAULT '[]';
            ALTER TABLE notes ADD COLUMN IF NOT EXISTS reminder_at TIMESTAMPTZ;
            ALTER TABLE notes ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP;
            ALTER TABLE notes ALTER COLUMN color TYPE VARCHAR(30);

            CREATE TABLE IF NOT EXISTS tasks (
                id SERIAL PRIMARY KEY,
                user_id INT NOT NULL,
                note_id INT,
                title VARCHAR(255) NOT NULL,
                status VARCHAR(20) DEFAULT 'todo',
                priority VARCHAR(20) DEFAULT 'medium',
                due_date TIMESTAMPTZ,
                reminder_at TIMESTAMPTZ,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS note_links (
                id SERIAL PRIMARY KEY,
                user_id INT NOT NULL,
                source_note_id INT NOT NULL,
                target_note_id INT NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            );

            -- One-time safe migration: fix old timezone-less reminder/due columns to TIMESTAMPTZ
            DO $$
            BEGIN
                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'notes' AND column_name = 'reminder_at' AND data_type = 'timestamp without time zone'
                ) THEN
                    ALTER TABLE notes ALTER COLUMN reminder_at TYPE TIMESTAMPTZ USING reminder_at AT TIME ZONE 'UTC';
                END IF;

                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'tasks' AND column_name = 'due_date' AND data_type = 'timestamp without time zone'
                ) THEN
                    ALTER TABLE tasks ALTER COLUMN due_date TYPE TIMESTAMPTZ USING due_date AT TIME ZONE 'UTC';
                END IF;

                IF EXISTS (
                    SELECT 1 FROM information_schema.columns
                    WHERE table_name = 'tasks' AND column_name = 'reminder_at' AND data_type = 'timestamp without time zone'
                ) THEN
                    ALTER TABLE tasks ALTER COLUMN reminder_at TYPE TIMESTAMPTZ USING reminder_at AT TIME ZONE 'UTC';
                END IF;
            END $$;
        `);

        await syncMasterAdmin();
        console.log(`Database ready (${isCloud ? 'Cloud' : 'Local'}) | Master Admin: ${MASTER_ADMIN.email}`);
    } catch (err) {
        console.error('DB Setup Error:', err.message);
    }
}

module.exports = {
    pool,
    MASTER_ADMIN,
    hashPassword,
    syncMasterAdmin,
    setupDatabase,
};