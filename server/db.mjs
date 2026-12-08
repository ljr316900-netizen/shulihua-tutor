import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client/web';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, '..');
export const DATA_DIR = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(ROOT_DIR, 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');

export function localDateStr(offsetDays = 0, baseDate = new Date()) {
  const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function localDateTimeStr(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS students (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    grade TEXT NOT NULL,
    subjects TEXT NOT NULL,
    target_score TEXT DEFAULT '',
    next_lesson_at TEXT DEFAULT '',
    teacher_note TEXT DEFAULT '',
    streak_days INTEGER DEFAULT 0,
    last_checkin_date TEXT DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS problems (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject TEXT NOT NULL,
    grade_tag TEXT NOT NULL,
    model_name TEXT NOT NULL,
    title TEXT NOT NULL,
    difficulty INTEGER DEFAULT 3,
    stem TEXT NOT NULL,
    stem_image TEXT DEFAULT '',
    hint1 TEXT NOT NULL,
    hint2 TEXT NOT NULL,
    solution TEXT NOT NULL,
    solution_image TEXT DEFAULT '',
    audio_url TEXT DEFAULT '',
    answer_check TEXT DEFAULT '',
    pitfalls TEXT DEFAULT '',
    lab_link TEXT DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS cards (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject TEXT NOT NULL,
    card_type TEXT NOT NULL,
    category TEXT NOT NULL,
    front TEXT NOT NULL,
    is_true INTEGER DEFAULT 1,
    back_conclusion TEXT NOT NULL,
    precondition TEXT DEFAULT '',
    trap_example TEXT DEFAULT '',
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    item_type TEXT NOT NULL,
    item_id INTEGER NOT NULL,
    scheduled_date TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    mastery TEXT DEFAULT '',
    hints_used INTEGER DEFAULT 0,
    error_tags TEXT DEFAULT '[]',
    student_note TEXT DEFAULT '',
    scratch_image TEXT DEFAULT '',
    teacher_feedback TEXT DEFAULT '',
    next_review_date TEXT DEFAULT '',
    interval_days INTEGER DEFAULT 1,
    completed_at TEXT DEFAULT '',
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS review_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    item_type TEXT NOT NULL,
    item_id INTEGER NOT NULL,
    mastery TEXT NOT NULL,
    hints_used INTEGER DEFAULT 0,
    error_tags TEXT DEFAULT '[]',
    scratch_image TEXT DEFAULT '',
    teacher_feedback TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS student_mistakes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    subject TEXT NOT NULL,
    title TEXT NOT NULL,
    source_image TEXT DEFAULT '',
    has_diagram INTEGER DEFAULT 0,
    transcribed_stem TEXT NOT NULL,
    student_cause TEXT DEFAULT '',
    key_points TEXT NOT NULL,
    method_summary TEXT NOT NULL,
    detailed_solution TEXT NOT NULL,
    pitfall_warning TEXT DEFAULT '',
    variant1_json TEXT NOT NULL,
    variant2_json TEXT NOT NULL,
    variant1_status TEXT DEFAULT 'pending',
    variant2_status TEXT DEFAULT 'pending',
    mastery_status TEXT DEFAULT 'learning',
    next_review_date TEXT DEFAULT '',
    teacher_comment TEXT DEFAULT '',
    last_interaction_id TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS mistake_chats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    mistake_id INTEGER NOT NULL,
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (mistake_id) REFERENCES student_mistakes(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS media_files (
    id TEXT PRIMARY KEY,
    mime_type TEXT NOT NULL,
    data_base64 TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS knowledge_points (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject TEXT NOT NULL,
    chapter TEXT NOT NULL,
    title TEXT NOT NULL,
    importance INTEGER DEFAULT 3,
    student_id INTEGER DEFAULT 0,
    core_notes TEXT NOT NULL,
    methods TEXT DEFAULT '',
    pitfalls TEXT DEFAULT '',
    example_qa TEXT DEFAULT '',
    source_tag TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS mistake_summaries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    student_id INTEGER NOT NULL,
    subject_filter TEXT DEFAULT 'all',
    range_days INTEGER DEFAULT 30,
    mistake_count INTEGER DEFAULT 0,
    title TEXT NOT NULL,
    summary_markdown TEXT NOT NULL,
    weak_points_json TEXT DEFAULT '[]',
    next_focus TEXT DEFAULT '',
    created_by TEXT DEFAULT 'teacher',
    created_at TEXT NOT NULL,
    FOREIGN KEY (student_id) REFERENCES students(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS idx_assign_student_date ON assignments(student_id, scheduled_date, status)`,
  `CREATE INDEX IF NOT EXISTS idx_logs_student_time ON review_logs(student_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_mistakes_student ON student_mistakes(student_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_mchats_mistake ON mistake_chats(mistake_id, id)`,
  `CREATE INDEX IF NOT EXISTS idx_kp_subject_chapter ON knowledge_points(subject, chapter, id)`,
  `CREATE INDEX IF NOT EXISTS idx_msum_student ON mistake_summaries(student_id, id)`,
];

function normalizeRow(row) {
  if (!row) return null;
  return { ...row };
}

let _db = null;
let _initPromise = null;

export async function initDb(dbPath = process.env.DB_PATH || path.join(DATA_DIR, 'tutor.sqlite')) {
  if (_db) return _db;
  if (_initPromise) return _initPromise;

  _initPromise = (async () => {
    const tursoUrlRaw = String(process.env.TURSO_DATABASE_URL || '').trim();
    if (tursoUrlRaw) {
      const url = tursoUrlRaw.replace(/^libsql:\/\//i, 'https://');
      const authToken = String(process.env.TURSO_AUTH_TOKEN || '').trim();
      const client = createClient({ url, authToken });

      const wrapper = {
        mode: 'turso',
        async exec(sql) {
          const stmts = sql
            .split(';')
            .map((s) => s.trim())
            .filter(Boolean);
          for (const s of stmts) {
            await client.execute(s);
          }
        },
        async get(sql, params = []) {
          const res = await client.execute({ sql, args: params });
          return res.rows[0] ? normalizeRow(res.rows[0]) : null;
        },
        async all(sql, params = []) {
          const res = await client.execute({ sql, args: params });
          return res.rows.map(normalizeRow);
        },
        async run(sql, params = []) {
          const res = await client.execute({ sql, args: params });
          return {
            changes: Number(res.rowsAffected || 0),
            lastInsertRowid: res.lastInsertRowid !== undefined ? Number(res.lastInsertRowid) : 0,
          };
        },
        close() {
          if (typeof client.close === 'function') client.close();
        },
      };

      await wrapper.exec('PRAGMA foreign_keys = ON;');
      for (const stmt of SCHEMA_STATEMENTS) {
        await client.execute(stmt);
      }
      _db = wrapper;
      return _db;
    }

    // Local SQLite via Node 24 built-in node:sqlite (lazy-loaded so Turso works on Node 20/22)
    const { DatabaseSync } = await import('node:sqlite');
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const sqlite = new DatabaseSync(dbPath);
    sqlite.exec('PRAGMA journal_mode = WAL;');
    sqlite.exec('PRAGMA foreign_keys = ON;');
    for (const stmt of SCHEMA_STATEMENTS) {
      sqlite.exec(stmt);
    }

    const wrapper = {
      mode: 'local',
      async exec(sql) {
        sqlite.exec(sql);
      },
      async get(sql, params = []) {
        const row = sqlite.prepare(sql).get(...params);
        return row ? normalizeRow(row) : null;
      },
      async all(sql, params = []) {
        return sqlite.prepare(sql).all(...params).map(normalizeRow);
      },
      async run(sql, params = []) {
        const res = sqlite.prepare(sql).run(...params);
        return {
          changes: Number(res.changes || 0),
          lastInsertRowid: res.lastInsertRowid !== undefined ? Number(res.lastInsertRowid) : 0,
        };
      },
      close() {
        sqlite.close();
      },
    };

    _db = wrapper;
    return _db;
  })().catch((err) => {
    _initPromise = null;
    throw err;
  });

  return _initPromise;
}

export async function getSetting(db, key, fallback = '') {
  const row = await db.get('SELECT value FROM settings WHERE key = ?', [key]);
  return row ? row.value : fallback;
}

export async function setSetting(db, key, value) {
  await db.run(
    'INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    [key, String(value ?? '')]
  );
}
