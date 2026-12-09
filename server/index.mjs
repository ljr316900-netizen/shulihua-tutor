import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';
import {
  getSetting,
  initDb,
  localDateStr,
  localDateTimeStr,
  ROOT_DIR,
  setSetting,
  UPLOADS_DIR,
} from './db.mjs';
import { seedIfEmpty } from './seed.mjs';
import {
  analyzeStudentMistake,
  askMistakeFollowUp,
  extractKnowledgePointsWithAI,
  maskApiKey,
  summarizeMistakesWithAI,
  testAiConnection,
} from './ai.mjs';

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const KATEX_DIR = path.join(ROOT_DIR, 'node_modules', 'katex', 'dist');
const PORT = Number(process.env.PORT || 3080);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.webm': 'audio/webm',
  '.ogg': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
};

let db;
let _readyPromise = null;

export async function ensureReady() {
  if (db) return db;
  if (_readyPromise) return _readyPromise;
  _readyPromise = (async () => {
    const initialized = await initDb();
    await seedIfEmpty(initialized);
    db = initialized;
    return db;
  })().catch((err) => {
    _readyPromise = null;
    throw err;
  });
  return _readyPromise;
}

function getLanIps() {
  const nets = os.networkInterfaces();
  const candidates = [];
  for (const [name, addrs] of Object.entries(nets)) {
    if (!addrs) continue;
    const lowerName = name.toLowerCase();
    const isVirtual = /vethernet|vmware|virtualbox|docker|wsl|loopback|tailscale|zerotier|hyper-v/.test(lowerName);
    for (const info of addrs) {
      if (info.family !== 'IPv4' || info.internal) continue;
      let score = isVirtual ? 1 : 10;
      if (info.address.startsWith('192.168.')) score += 5;
      else if (info.address.startsWith('10.')) score += 3;
      else if (info.address.startsWith('172.')) score += 2;
      candidates.push({ name, address: info.address, score });
    }
  }
  candidates.sort((a, b) => b.score - a.score);
  return candidates;
}

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

function sendError(res, status, message) {
  sendJson(res, status, { ok: false, error: message });
}

async function readBody(req, maxBytes = 15 * 1024 * 1024) {
  if (Buffer.isBuffer(req._rawBodyBuffer)) {
    if (req._rawBodyBuffer.length > maxBytes) {
      throw new Error('请求体积过大（超过15MB上限）');
    }
    if (!req._rawBodyBuffer.length) return {};
    try {
      return JSON.parse(req._rawBodyBuffer.toString('utf8'));
    } catch {
      throw new Error('JSON 格式无效');
    }
  }
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('请求体积过大（超过15MB上限）'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(text));
      } catch {
        reject(new Error('JSON 格式无效'));
      }
    });
    req.on('error', reject);
  });
}

async function saveBase64Upload(dataUrl, prefix = 'file') {
  if (!dataUrl || typeof dataUrl !== 'string') return '';
  if (dataUrl.startsWith('/uploads/')) return dataUrl;
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) return '';
  const mime = match[1].toLowerCase();
  const extMap = {
    'image/jpeg': '.jpg',
    'image/jpg': '.jpg',
    'image/png': '.png',
    'image/webp': '.webp',
    'audio/webm': '.webm',
    'audio/ogg': '.ogg',
    'audio/mpeg': '.mp3',
    'audio/mp4': '.m4a',
    'audio/x-m4a': '.m4a',
    'audio/wav': '.wav',
  };
  const ext = extMap[mime] || (mime.startsWith('audio/') ? '.webm' : '.bin');
  const filename = `${prefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`;

  if (db.mode === 'turso' || process.env.SAVE_MEDIA_IN_DB === '1') {
    await db.run(
      'INSERT INTO media_files (id, mime_type, data_base64, created_at) VALUES (?, ?, ?, ?)',
      [filename, mime, match[2], localDateTimeStr()]
    );
  } else {
    const fullPath = path.join(UPLOADS_DIR, filename);
    fs.writeFileSync(fullPath, Buffer.from(match[2], 'base64'));
  }
  return `/uploads/${filename}`;
}

function serveStaticFile(reqPath, baseDir, urlPrefix, res) {
  const rel = reqPath.slice(urlPrefix.length).replace(/^\/+/, '');
  const safePath = path.resolve(baseDir, rel || 'index.html');
  const resolvedBase = path.resolve(baseDir);
  if (safePath !== resolvedBase && !safePath.startsWith(resolvedBase + path.sep)) {
    res.writeHead(403);
    res.end('Forbidden');
    return true;
  }
  if (!fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
    return false;
  }
  const ext = path.extname(safePath).toLowerCase();
  const mime = MIME_TYPES[ext] || 'application/octet-stream';
  const headers = { 'Content-Type': mime };
  if (urlPrefix === '/vendor/katex/' || urlPrefix === '/icons/') {
    headers['Cache-Control'] = 'public, max-age=86400';
  } else if (safePath.endsWith('sw.js')) {
    headers['Cache-Control'] = 'no-cache';
  }
  res.writeHead(200, headers);
  fs.createReadStream(safePath).pipe(res);
  return true;
}

async function requireTeacher(req, res) {
  const pin = req.headers['x-teacher-pin'] || '';
  const expected = await getSetting(db, 'teacher_pin', process.env.TEACHER_PIN || '8888');
  if (String(pin) !== String(expected)) {
    sendError(res, 401, '教师口令错误或未登录');
    return false;
  }
  return true;
}

function normalizeSubject(val) {
  const s = String(val || '').trim().toLowerCase();
  if (s === 'physics' || s === '物理' || s === 'phy') return 'physics';
  if (s === 'chemistry' || s === '化学' || s === 'chem') return 'chemistry';
  return 'math';
}

async function getStudentByCode(code) {
  return db.get('SELECT * FROM students WHERE UPPER(code) = UPPER(?)', [String(code || '').trim()]);
}

async function hydrateMistakeRow(row) {
  let variant1 = {};
  let variant2 = {};
  try { variant1 = JSON.parse(row.variant1_json || '{}'); } catch {}
  try { variant2 = JSON.parse(row.variant2_json || '{}'); } catch {}
  const chats = await db.all('SELECT id, role, content, created_at FROM mistake_chats WHERE mistake_id = ? ORDER BY id ASC', [row.id]);
  return { ...row, variant1, variant2, chats };
}

function hydrateSummaryRow(row) {
  let weakPoints = [];
  try {
    const parsed = JSON.parse(row.weak_points_json || '[]');
    if (Array.isArray(parsed)) weakPoints = parsed;
  } catch {}
  return { ...row, weakPoints };
}

function computeMistakeStats(mistakes = []) {
  const bySubject = { math: 0, physics: 0, chemistry: 0 };
  let learningCount = 0;
  let reviewingCount = 0;
  let masteredCount = 0;
  const causeCounts = {};
  const kpCounts = {};

  for (const m of mistakes) {
    const subj = normalizeSubject(m.subject);
    bySubject[subj] = (bySubject[subj] || 0) + 1;

    if (m.mastery_status === 'mastered') masteredCount += 1;
    else if (m.mastery_status === 'reviewing') reviewingCount += 1;
    else learningCount += 1;

    if (m.student_cause) {
      for (const part of String(m.student_cause).split(/[，,;；、/]+/)) {
        const clean = part.trim();
        if (clean) causeCounts[clean] = (causeCounts[clean] || 0) + 1;
      }
    }
    if (m.key_points) {
      for (const part of String(m.key_points).split(/[\n，,;；、]+/)) {
        const clean = part.trim().replace(/^[-*\d.、\s]+/, '');
        if (clean && clean.length <= 28) {
          kpCounts[clean] = (kpCounts[clean] || 0) + 1;
        }
      }
    }
  }

  const toTop = (obj, limit) =>
    Object.entries(obj)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([name, count]) => ({ name, count }));

  return {
    total: mistakes.length,
    learningCount,
    reviewingCount,
    masteredCount,
    bySubject,
    topCauses: toTop(causeCounts, 6),
    topKeyPoints: toTop(kpCounts, 8),
  };
}

async function queryFilteredMistakes(studentId, subject = 'all', days = 0) {
  const conditions = ['student_id = ?'];
  const params = [studentId];
  const subj = String(subject || 'all').toLowerCase();
  if (['math', 'physics', 'chemistry'].includes(subj)) {
    conditions.push('subject = ?');
    params.push(subj);
  }
  const rangeDays = Number(days || 0);
  if (rangeDays > 0) {
    conditions.push('substr(created_at, 1, 10) >= ?');
    params.push(localDateStr(-(rangeDays - 1)));
  }
  return db.all(`SELECT * FROM student_mistakes WHERE ${conditions.join(' AND ')} ORDER BY id DESC`, params);
}

async function bumpStudentStreak(studentId) {
  const today = localDateStr(0);
  const yesterday = localDateStr(-1);
  const freshStudent = await db.get('SELECT * FROM students WHERE id = ?', [studentId]);
  let newStreak = Number(freshStudent.streak_days || 0);
  if (freshStudent.last_checkin_date === today) {
    newStreak = Math.max(1, newStreak);
  } else if (freshStudent.last_checkin_date === yesterday) {
    newStreak += 1;
  } else {
    newStreak = 1;
  }
  await db.run('UPDATE students SET streak_days = ?, last_checkin_date = ? WHERE id = ?', [newStreak, today, studentId]);
  return newStreak;
}

async function buildStudentBundle(student) {
  const today = localDateStr(0);
  const knowledgePoints = await db.all(
    'SELECT * FROM knowledge_points WHERE student_id = 0 OR student_id = ? ORDER BY subject ASC, chapter ASC, importance DESC, id DESC',
    [student.id]
  );
  const rawMistakes = await db.all('SELECT * FROM student_mistakes WHERE student_id = ? ORDER BY id DESC', [student.id]);
  const mistakes = await Promise.all(rawMistakes.map(hydrateMistakeRow));
  const rawSummaries = await db.all(
    'SELECT * FROM mistake_summaries WHERE student_id = ? ORDER BY id DESC LIMIT 20',
    [student.id]
  );
  const mistakeSummaries = rawSummaries.map(hydrateSummaryRow);
  const mistakeStats = computeMistakeStats(mistakes);

  const dailyLimit = Math.max(1, Number(await getSetting(db, 'daily_ai_limit', '15')));
  const usedToday = mistakes.filter((m) => m.created_at.startsWith(today)).length;

  return {
    ok: true,
    studioName: await getSetting(db, 'studio_name', '数理化私教助手'),
    todayDate: today,
    serverTime: localDateTimeStr(),
    student,
    knowledgePoints,
    mistakes,
    mistakeSummaries,
    mistakeStats,
    dailyAiLimit: dailyLimit,
    dailyAiRemaining: Math.max(0, dailyLimit - usedToday),
  };
}

export async function handleHttpRequest(req, res) {
  try {
    await ensureReady();
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = decodeURIComponent(parsedUrl.pathname);

    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, x-teacher-pin',
      });
      res.end();
      return;
    }

    // Static assets + media_files DB fallback
    if (req.method === 'GET' && !pathname.startsWith('/api/')) {
      if (pathname.startsWith('/vendor/katex/')) {
        if (serveStaticFile(pathname, KATEX_DIR, '/vendor/katex/', res)) return;
      } else if (pathname.startsWith('/uploads/')) {
        if (serveStaticFile(pathname, UPLOADS_DIR, '/uploads/', res)) return;
        const fileId = path.basename(pathname);
        if (fileId) {
          const media = await db.get('SELECT mime_type, data_base64 FROM media_files WHERE id = ?', [fileId]);
          if (media) {
            const buf = Buffer.from(media.data_base64, 'base64');
            res.writeHead(200, {
              'Content-Type': media.mime_type || 'application/octet-stream',
              'Content-Length': buf.length,
              'Cache-Control': 'public, max-age=31536000, immutable',
            });
            res.end(buf);
            return;
          }
        }
      } else {
        const target = pathname === '/' ? '/index.html' : pathname;
        if (serveStaticFile(target, PUBLIC_DIR, '/', res)) return;
        if (!path.extname(target) && serveStaticFile('/index.html', PUBLIC_DIR, '/', res)) return;
      }
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    // Health check for cloud container platforms
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, {
        ok: true,
        status: 'healthy',
        storageMode: db.mode,
        uptimeSec: Math.floor(process.uptime()),
      });
    }

    // System info & LAN/Cloud QR Code
    if (req.method === 'GET' && pathname === '/api/system-info') {
      const ips = getLanIps();
      const primaryIp = ips[0]?.address || '127.0.0.1';
      const lanUrl = `http://${primaryIp}:${PORT}`;

      const isNonPublicHost = (hostWithPort) => {
        const hostName = String(hostWithPort || '').split(':')[0].toLowerCase();
        return (
          !hostName ||
          hostName === 'localhost' ||
          hostName === '127.0.0.1' ||
          hostName.endsWith('.qcloudteo.com') ||
          hostName.includes('.scf.') ||
          /^10\./.test(hostName) ||
          /^192\.168\./.test(hostName) ||
          /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostName)
        );
      };

      const envPublicUrl = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
      const rawClientOrigin = String(parsedUrl.searchParams.get('origin') || '').trim().replace(/\/+$/, '');
      let validClientOrigin = '';
      if (/^https?:\/\/[a-zA-Z0-9.-]+(?::\d+)?$/.test(rawClientOrigin)) {
        try {
          const parsedOrigin = new URL(rawClientOrigin);
          if (!isNonPublicHost(parsedOrigin.host)) {
            validClientOrigin = parsedOrigin.origin;
          }
        } catch {}
      }

      const fwdHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      const fwdProto = String(req.headers['x-forwarded-proto'] || req._protocol || 'http').split(',')[0].trim();

      const primaryUrl = envPublicUrl || validClientOrigin || (!isNonPublicHost(fwdHost) ? `${fwdProto}://${fwdHost}` : lanUrl);
      const qrDataUrl = await QRCode.toDataURL(primaryUrl, { width: 280, margin: 2 });
      const students = await db.all('SELECT id, code, name, grade FROM students ORDER BY id ASC');
      sendJson(res, 200, {
        ok: true,
        studioName: await getSetting(db, 'studio_name', '数理化私教助手'),
        port: PORT,
        storageMode: db.mode,
        lanIps: ips,
        primaryUrl,
        localUrl: `http://localhost:${PORT}`,
        qrDataUrl,
        students,
        todayDate: localDateStr(0),
      });
      return;
    }

    // Teacher Auth
    if (req.method === 'POST' && pathname === '/api/auth/teacher') {
      const body = await readBody(req);
      const expected = await getSetting(db, 'teacher_pin', process.env.TEACHER_PIN || '8888');
      if (String(body.pin || '') !== String(expected)) {
        return sendError(res, 401, '教师口令不正确（默认初始口令为 8888）');
      }
      return sendJson(res, 200, { ok: true, studioName: await getSetting(db, 'studio_name', '数理化私教助手') });
    }

    // Student Bundle
    const bundleMatch = pathname.match(/^\/api\/student\/([^/]+)\/bundle$/);
    if (req.method === 'GET' && bundleMatch) {
      const student = await getStudentByCode(bundleMatch[1]);
      if (!student) return sendError(res, 404, `未找到学生口令「${bundleMatch[1]}」，请向老师确认`);
      return sendJson(res, 200, await buildStudentBundle(student));
    }

    // Student Manual Mistake Save (No AI)
    const manualMistakeMatch = pathname.match(/^\/api\/student\/([^/]+)\/mistakes\/manual$/);
    if (req.method === 'POST' && manualMistakeMatch) {
      const student = await getStudentByCode(manualMistakeMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      const b = await readBody(req);
      const imageBase64 = String(b.imageBase64 || '');
      const rawText = String(b.rawText || '').trim();
      const title = String(b.title || '').trim() || (rawText ? rawText.slice(0, 26) : '手动录入错题');
      if (!imageBase64 && !rawText) {
        return sendError(res, 400, '请上传错题照片或填写题干文字');
      }
      const sourceImagePath = imageBase64 ? await saveBase64Upload(imageBase64, `mistake-s${student.id}`) : '';
      const now = localDateTimeStr();
      const ins = await db.run(
        `INSERT INTO student_mistakes (
          student_id, subject, title, source_image, has_diagram, transcribed_stem, student_cause,
          key_points, method_summary, detailed_solution, pitfall_warning,
          variant1_json, variant2_json, variant1_status, variant2_status,
          mastery_status, next_review_date, teacher_comment, last_interaction_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '{}', 'pending', 'pending', 'learning', ?, '', '', ?)`,
        [
          student.id,
          normalizeSubject(b.subject),
          title.slice(0, 80),
          sourceImagePath,
          sourceImagePath ? 1 : 0,
          rawText || '（详见错题原图）',
          String(b.studentCause || '').trim(),
          String(b.key_points || '').trim() || '待整理考点',
          String(b.method_summary || '').trim(),
          String(b.detailed_solution || '').trim(),
          String(b.pitfall_warning || '').trim(),
          localDateStr(2),
          now,
        ]
      );
      const newMistake = await hydrateMistakeRow(await db.get('SELECT * FROM student_mistakes WHERE id = ?', [Number(ins.lastInsertRowid)]));
      return sendJson(res, 200, {
        ok: true,
        mistake: newMistake,
        bundle: await buildStudentBundle(await getStudentByCode(student.code)),
      });
    }

    // Student AI Mistake Upload & Analysis
    const analyzeMistakeMatch = pathname.match(/^\/api\/student\/([^/]+)\/mistakes\/analyze$/);
    if (req.method === 'POST' && analyzeMistakeMatch) {
      const student = await getStudentByCode(analyzeMistakeMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      const body = await readBody(req);
      const imageBase64 = String(body.imageBase64 || '');
      const rawText = String(body.rawText || '').trim();
      const studentCause = String(body.studentCause || '').trim();
      if (!imageBase64 && !rawText) {
        return sendError(res, 400, '请上传错题照片或输入题目文字');
      }

      const today = localDateStr(0);
      const dailyLimit = Math.max(1, Number(await getSetting(db, 'daily_ai_limit', '15')));
      const usedRow = await db.get(
        'SELECT COUNT(*) AS cnt FROM student_mistakes WHERE student_id = ? AND substr(created_at, 1, 10) = ?',
        [student.id, today]
      );
      if ((usedRow?.cnt || 0) >= dailyLimit) {
        return sendError(res, 429, `今日 AI 错题分析次数已达上限 (${dailyLimit} 次/天)，明天再来或联系老师调高额度。`);
      }

      const sourceImagePath = imageBase64 ? await saveBase64Upload(imageBase64, `mistake-s${student.id}`) : '';
      const aiRes = await analyzeStudentMistake(db, {
        imageBase64,
        rawText,
        studentCause,
        studentGrade: student.grade,
      });
      const p = aiRes.parsed;
      const now = localDateTimeStr();
      const nextReviewDate = localDateStr(2);

      const ins = await db.run(
        `INSERT INTO student_mistakes (
          student_id, subject, title, source_image, has_diagram, transcribed_stem, student_cause,
          key_points, method_summary, detailed_solution, pitfall_warning,
          variant1_json, variant2_json, variant1_status, variant2_status,
          mastery_status, next_review_date, teacher_comment, last_interaction_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', 'learning', ?, '', ?, ?)`,
        [
          student.id,
          ['math', 'physics', 'chemistry'].includes(p.subject) ? p.subject : 'math',
          String(p.title || 'AI 错题整理').slice(0, 80),
          sourceImagePath,
          p.has_diagram ? 1 : 0,
          String(p.transcribed_stem || rawText),
          studentCause,
          String(p.key_points || ''),
          String(p.method_summary || ''),
          String(p.detailed_solution || ''),
          String(p.pitfall_warning || ''),
          JSON.stringify(p.variant1 || {}),
          JSON.stringify(p.variant2 || {}),
          nextReviewDate,
          aiRes.interactionId || '',
          now,
        ]
      );

      await bumpStudentStreak(student.id);
      const newMistake = await hydrateMistakeRow(await db.get('SELECT * FROM student_mistakes WHERE id = ?', [Number(ins.lastInsertRowid)]));
      return sendJson(res, 200, {
        ok: true,
        usedModel: aiRes.usedModel,
        mistake: newMistake,
        bundle: await buildStudentBundle(await getStudentByCode(student.code)),
      });
    }

    // Student Mistake Variant Practice Checkoff
    const variantStatusMatch = pathname.match(/^\/api\/student\/([^/]+)\/mistakes\/(\d+)\/variant-status$/);
    if (req.method === 'POST' && variantStatusMatch) {
      const student = await getStudentByCode(variantStatusMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      const mistakeId = Number(variantStatusMatch[2]);
      const m = await db.get('SELECT * FROM student_mistakes WHERE id = ? AND student_id = ?', [mistakeId, student.id]);
      if (!m) return sendError(res, 404, '未找到该错题');
      const b = await readBody(req);
      const idx = Number(b.variantIndex);
      const st = b.status === 'mastered' ? 'mastered' : 'retry';
      let v1 = m.variant1_status;
      let v2 = m.variant2_status;
      if (idx === 1) v1 = st;
      else if (idx === 2) v2 = st;
      else return sendError(res, 400, 'variantIndex 必须为 1 或 2');

      const bothMastered = v1 === 'mastered' && v2 === 'mastered';
      const masteryStatus = bothMastered ? 'mastered' : 'learning';
      const nextReview = bothMastered ? localDateStr(7) : localDateStr(1);

      await db.run(
        'UPDATE student_mistakes SET variant1_status = ?, variant2_status = ?, mastery_status = ?, next_review_date = ? WHERE id = ?',
        [v1, v2, masteryStatus, nextReview, mistakeId]
      );

      return sendJson(res, 200, {
        ok: true,
        mistake: await hydrateMistakeRow(await db.get('SELECT * FROM student_mistakes WHERE id = ?', [mistakeId])),
        bundle: await buildStudentBundle(await getStudentByCode(student.code)),
      });
    }

    // Student AI Mistake Follow-up Question
    const mistakeAskMatch = pathname.match(/^\/api\/student\/([^/]+)\/mistakes\/(\d+)\/ask$/);
    if (req.method === 'POST' && mistakeAskMatch) {
      const student = await getStudentByCode(mistakeAskMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      const mistakeId = Number(mistakeAskMatch[2]);
      const m = await db.get('SELECT * FROM student_mistakes WHERE id = ? AND student_id = ?', [mistakeId, student.id]);
      if (!m) return sendError(res, 404, '未找到该错题');
      const b = await readBody(req);
      const question = String(b.question || '').trim();
      if (!question) return sendError(res, 400, '请输入你的追问内容');

      const chatHistory = await db.all('SELECT role, content FROM mistake_chats WHERE mistake_id = ? ORDER BY id ASC', [mistakeId]);
      const aiRes = await askMistakeFollowUp(db, { mistake: m, chatHistory, question });
      const now = localDateTimeStr();
      await db.run('INSERT INTO mistake_chats (mistake_id, role, content, created_at) VALUES (?, ?, ?, ?)', [mistakeId, 'user', question, now]);
      await db.run('INSERT INTO mistake_chats (mistake_id, role, content, created_at) VALUES (?, ?, ?, ?)', [mistakeId, 'assistant', aiRes.reply, now]);
      if (aiRes.interactionId) {
        await db.run('UPDATE student_mistakes SET last_interaction_id = ? WHERE id = ?', [aiRes.interactionId, mistakeId]);
      }

      return sendJson(res, 200, {
        ok: true,
        usedModel: aiRes.usedModel,
        reply: aiRes.reply,
        mistake: await hydrateMistakeRow(await db.get('SELECT * FROM student_mistakes WHERE id = ?', [mistakeId])),
        bundle: await buildStudentBundle(await getStudentByCode(student.code)),
      });
    }

    // Student Update Mistake Mastery Status
    const statusMistakeMatch = pathname.match(/^\/api\/student\/([^/]+)\/mistakes\/(\d+)\/status$/);
    if (req.method === 'POST' && statusMistakeMatch) {
      const student = await getStudentByCode(statusMistakeMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      const mistakeId = Number(statusMistakeMatch[2]);
      const m = await db.get('SELECT * FROM student_mistakes WHERE id = ? AND student_id = ?', [mistakeId, student.id]);
      if (!m) return sendError(res, 404, '未找到该错题');
      const b = await readBody(req);
      const allowedStatus = ['learning', 'reviewing', 'mastered'];
      const nextStatus = allowedStatus.includes(b.mastery_status) ? b.mastery_status : m.mastery_status;
      const nextCause = b.student_cause !== undefined ? String(b.student_cause).trim() : m.student_cause;
      const nextKp = b.key_points !== undefined ? String(b.key_points).trim() : m.key_points;
      const nextReview = nextStatus === 'mastered' ? localDateStr(7) : localDateStr(1);

      await db.run(
        'UPDATE student_mistakes SET mastery_status = ?, student_cause = ?, key_points = ?, next_review_date = ? WHERE id = ?',
        [nextStatus, nextCause, nextKp, nextReview, mistakeId]
      );
      return sendJson(res, 200, {
        ok: true,
        mistake: await hydrateMistakeRow(await db.get('SELECT * FROM student_mistakes WHERE id = ?', [mistakeId])),
        bundle: await buildStudentBundle(await getStudentByCode(student.code)),
      });
    }

    // Student Generate AI Mistake Summary
    const studentSummaryGenMatch = pathname.match(/^\/api\/student\/([^/]+)\/mistake-summary\/generate$/);
    if (req.method === 'POST' && studentSummaryGenMatch) {
      const student = await getStudentByCode(studentSummaryGenMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      const b = await readBody(req);
      const days = Number(b.days || 30);
      const subject = String(b.subject || 'all').toLowerCase();
      const mistakes = await queryFilteredMistakes(student.id, subject, days);
      if (!mistakes.length) {
        return sendError(res, 400, '当前筛选范围内还没有错题，请先录入错题后再总结');
      }
      const aiRes = await summarizeMistakesWithAI(db, {
        student,
        mistakes,
        subjectFilter: subject,
        rangeDays: days,
      });
      const p = aiRes.parsed;
      const now = localDateTimeStr();
      const weakPointsJson = JSON.stringify(Array.isArray(p.weak_points) ? p.weak_points : []);
      const ins = await db.run(
        `INSERT INTO mistake_summaries (student_id, subject_filter, range_days, mistake_count, title, summary_markdown, weak_points_json, next_focus, created_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'student', ?)`,
        [
          student.id,
          subject,
          days,
          mistakes.length,
          String(p.title || '我的错题复盘总结').slice(0, 120),
          String(p.summary_markdown || ''),
          weakPointsJson,
          String(p.next_focus || ''),
          now,
        ]
      );
      const summary = hydrateSummaryRow(await db.get('SELECT * FROM mistake_summaries WHERE id = ?', [Number(ins.lastInsertRowid)]));
      return sendJson(res, 200, {
        ok: true,
        usedModel: aiRes.usedModel,
        summary,
        bundle: await buildStudentBundle(await getStudentByCode(student.code)),
      });
    }

    // Student Delete Mistake
    const delMistakeMatch = pathname.match(/^\/api\/student\/([^/]+)\/mistakes\/(\d+)$/);
    if (req.method === 'DELETE' && delMistakeMatch) {
      const student = await getStudentByCode(delMistakeMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      await db.run('DELETE FROM student_mistakes WHERE id = ? AND student_id = ?', [Number(delMistakeMatch[2]), student.id]);
      return sendJson(res, 200, { ok: true, bundle: await buildStudentBundle(await getStudentByCode(student.code)) });
    }

    // Protected Teacher APIs
    if (pathname.startsWith('/api/teacher/')) {
      if (!(await requireTeacher(req, res))) return;

      if (req.method === 'GET' && pathname === '/api/teacher/overview') {
        const today = localDateStr(0);
        const rawStudents = await db.all('SELECT * FROM students ORDER BY id ASC');
        const students = [];
        for (const s of rawStudents) {
          const totalRow = await db.get('SELECT COUNT(*) AS cnt FROM student_mistakes WHERE student_id = ?', [s.id]);
          const unmasteredRow = await db.get(
            "SELECT COUNT(*) AS cnt FROM student_mistakes WHERE student_id = ? AND mastery_status != 'mastered'",
            [s.id]
          );
          students.push({
            ...s,
            mistakeTotal: totalRow?.cnt || 0,
            mistakeUnmastered: unmasteredRow?.cnt || 0,
          });
        }
        const knowledgePoints = await db.all(
          'SELECT * FROM knowledge_points ORDER BY subject ASC, chapter ASC, importance DESC, id DESC'
        );
        const aiKey = (await getSetting(db, 'ai_api_key', '')) || process.env.GEMINI_API_KEY || '';
        const deepseekKey = (await getSetting(db, 'deepseek_api_key', '')) || process.env.DEEPSEEK_API_KEY || '';
        const deepseekEnabledSetting = await getSetting(db, 'deepseek_enabled', deepseekKey ? '1' : '0');
        const rawMistakes = await db.all(`
          SELECT m.*, s.name AS student_name, s.code AS student_code
          FROM student_mistakes m
          JOIN students s ON s.id = m.student_id
          ORDER BY m.id DESC
          LIMIT 150
        `);
        const studentMistakes = [];
        for (const row of rawMistakes) {
          studentMistakes.push({
            ...(await hydrateMistakeRow(row)),
            student_name: row.student_name,
            student_code: row.student_code,
          });
        }
        const rawSummaries = await db.all(`
          SELECT ms.*, s.name AS student_name, s.code AS student_code
          FROM mistake_summaries ms
          JOIN students s ON s.id = ms.student_id
          ORDER BY ms.id DESC
          LIMIT 40
        `);
        const mistakeSummaries = rawSummaries.map((r) => ({
          ...hydrateSummaryRow(r),
          student_name: r.student_name,
          student_code: r.student_code,
        }));

        const studioName = await getSetting(db, 'studio_name', '数理化私教助手');
        return sendJson(res, 200, {
          ok: true,
          todayDate: today,
          storageMode: db.mode,
          studioName,
          settings: {
            studioName,
            storageMode: db.mode,
            aiProvider: await getSetting(db, 'ai_provider', 'gemini'),
            aiBaseUrl: await getSetting(db, 'ai_base_url', 'https://api.openai.com/v1'),
            aiModel: await getSetting(db, 'ai_model', 'gemini-3.5-flash'),
            dailyAiLimit: Number(await getSetting(db, 'daily_ai_limit', '15')),
            hasAiKey: Boolean(aiKey),
            maskedAiKey: maskApiKey(aiKey),
            deepseekEnabled: Boolean(deepseekKey) && deepseekEnabledSetting !== '0',
            deepseekModel: await getSetting(db, 'deepseek_model', 'deepseek-chat'),
            deepseekBaseUrl: await getSetting(db, 'deepseek_base_url', 'https://api.deepseek.com'),
            hasDeepseekKey: Boolean(deepseekKey),
            maskedDeepseekKey: maskApiKey(deepseekKey),
          },
          students,
          knowledgePoints,
          studentMistakes,
          mistakeSummaries,
        });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/students') {
        const b = await readBody(req);
        const code = String(b.code || '').trim().toUpperCase();
        const name = String(b.name || '').trim();
        if (!code || !name) return sendError(res, 400, '学生口令和姓名不能为空');
        let studentId = Number(b.id || 0);
        if (studentId) {
          await db.run(
            'UPDATE students SET code = ?, name = ?, grade = ?, subjects = ?, target_score = ?, next_lesson_at = ?, teacher_note = ? WHERE id = ?',
            [code, name, b.grade || '高三', b.subjects || '数学·物理·化学', b.target_score || '', b.next_lesson_at || '', b.teacher_note || '', studentId]
          );
        } else {
          const ins = await db.run(
            "INSERT INTO students (code, name, grade, subjects, target_score, next_lesson_at, teacher_note, streak_days, last_checkin_date, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, '', ?)",
            [code, name, b.grade || '高三', b.subjects || '数学·物理·化学', b.target_score || '', b.next_lesson_at || '', b.teacher_note || '', localDateTimeStr()]
          );
          studentId = Number(ins.lastInsertRowid || 0);
        }
        return sendJson(res, 200, { ok: true, id: studentId });
      }

      const delStudentMatch = pathname.match(/^\/api\/teacher\/students\/(\d+)$/);
      if (req.method === 'DELETE' && delStudentMatch) {
        await db.run('DELETE FROM students WHERE id = ?', [Number(delStudentMatch[1])]);
        return sendJson(res, 200, { ok: true });
      }

      // Knowledge Points CRUD + Batch Import + AI Extract
      if (req.method === 'POST' && pathname === '/api/teacher/knowledge-points') {
        const b = await readBody(req);
        const title = String(b.title || '').trim();
        const coreNotes = String(b.core_notes || '').trim();
        if (!title || !coreNotes) return sendError(res, 400, '考点标题和核心结论不能为空');
        const subj = normalizeSubject(b.subject);
        const chapter = String(b.chapter || '核心专题').trim();
        const importance = Math.max(1, Math.min(5, Number(b.importance || 3)));
        const studentId = Math.max(0, Number(b.student_id || 0));
        const now = localDateTimeStr();

        if (b.id) {
          await db.run(
            `UPDATE knowledge_points
             SET subject=?, chapter=?, title=?, importance=?, student_id=?, core_notes=?, methods=?, pitfalls=?, example_qa=?, source_tag=?, updated_at=?
             WHERE id=?`,
            [
              subj,
              chapter,
              title,
              importance,
              studentId,
              coreNotes,
              String(b.methods || '').trim(),
              String(b.pitfalls || '').trim(),
              String(b.example_qa || '').trim(),
              String(b.source_tag || '').trim(),
              now,
              Number(b.id),
            ]
          );
          return sendJson(res, 200, { ok: true, id: Number(b.id) });
        }

        const ins = await db.run(
          `INSERT INTO knowledge_points (subject, chapter, title, importance, student_id, core_notes, methods, pitfalls, example_qa, source_tag, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            subj,
            chapter,
            title,
            importance,
            studentId,
            coreNotes,
            String(b.methods || '').trim(),
            String(b.pitfalls || '').trim(),
            String(b.example_qa || '').trim(),
            String(b.source_tag || '').trim(),
            now,
            now,
          ]
        );
        return sendJson(res, 200, { ok: true, id: Number(ins.lastInsertRowid) });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/knowledge-points/import') {
        const b = await readBody(req);
        const rawList = Array.isArray(b) ? b : Array.isArray(b.points) ? b.points : Array.isArray(b.knowledge_points) ? b.knowledge_points : null;
        if (!rawList || !rawList.length) {
          return sendError(res, 400, '请提供非空的考点数组（points）');
        }
        const mode = b.mode === 'append' ? 'append' : 'upsert';
        const defaultStudentId = Math.max(0, Number(b.defaultStudentId || 0));
        const defaultSourceTag = String(b.defaultSourceTag || '一键导入考点包').trim();
        const now = localDateTimeStr();

        let importedCount = 0;
        let updatedCount = 0;

        for (const item of rawList) {
          const title = String(item?.title || '').trim();
          const coreNotes = String(item?.core_notes || item?.content || '').trim();
          if (!title || !coreNotes) continue;
          const subj = normalizeSubject(item.subject);
          const chapter = String(item.chapter || '核心专题').trim();
          const importance = Math.max(1, Math.min(5, Number(item.importance || 3)));
          const studentId = Math.max(0, Number(item.student_id !== undefined ? item.student_id : defaultStudentId));
          const methods = String(item.methods || '').trim();
          const pitfalls = String(item.pitfalls || '').trim();
          const exampleQa = String(item.example_qa || '').trim();
          const sourceTag = String(item.source_tag || defaultSourceTag).trim();

          let existing = null;
          if (mode === 'upsert') {
            existing = await db.get(
              'SELECT id FROM knowledge_points WHERE subject = ? AND chapter = ? AND title = ? AND student_id = ? LIMIT 1',
              [subj, chapter, title, studentId]
            );
          }
          if (existing) {
            await db.run(
              `UPDATE knowledge_points SET importance=?, core_notes=?, methods=?, pitfalls=?, example_qa=?, source_tag=?, updated_at=? WHERE id=?`,
              [importance, coreNotes, methods, pitfalls, exampleQa, sourceTag, now, existing.id]
            );
            updatedCount += 1;
          } else {
            await db.run(
              `INSERT INTO knowledge_points (subject, chapter, title, importance, student_id, core_notes, methods, pitfalls, example_qa, source_tag, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [subj, chapter, title, importance, studentId, coreNotes, methods, pitfalls, exampleQa, sourceTag, now, now]
            );
            importedCount += 1;
          }
        }

        if (importedCount + updatedCount === 0) {
          return sendError(res, 400, '没有识别到有效的考点条目（每条需包含 title 和 core_notes）');
        }
        return sendJson(res, 200, {
          ok: true,
          importedCount,
          updatedCount,
          total: importedCount + updatedCount,
        });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/knowledge-points/ai-extract') {
        const b = await readBody(req);
        if (!b.rawText && !b.imageBase64) {
          return sendError(res, 400, '请上传讲义/板书图片或粘贴资料文字');
        }
        const result = await extractKnowledgePointsWithAI(db, {
          subject: b.subject || 'auto',
          chapterHint: b.chapterHint || '',
          sourceTag: b.sourceTag || '',
          rawText: b.rawText || '',
          imageBase64: b.imageBase64 || '',
        });
        return sendJson(res, 200, { ok: true, ...result });
      }

      const delKpMatch = pathname.match(/^\/api\/teacher\/knowledge-points\/(\d+)$/);
      if (req.method === 'DELETE' && delKpMatch) {
        await db.run('DELETE FROM knowledge_points WHERE id = ?', [Number(delKpMatch[1])]);
        return sendJson(res, 200, { ok: true });
      }

      // Teacher Mistake Management
      if (req.method === 'POST' && pathname === '/api/teacher/mistakes/create') {
        const b = await readBody(req);
        const studentId = Number(b.studentId);
        const student = await db.get('SELECT * FROM students WHERE id = ?', [studentId]);
        if (!student) return sendError(res, 404, '请选择有效的学生');
        const imageBase64 = String(b.imageBase64 || '');
        const rawText = String(b.rawText || '').trim();
        const studentCause = String(b.studentCause || '').trim();
        if (!imageBase64 && !rawText) {
          return sendError(res, 400, '请上传错题图片或输入题目文字');
        }
        const sourceImagePath = imageBase64 ? await saveBase64Upload(imageBase64, `mistake-s${student.id}`) : '';
        const now = localDateTimeStr();

        let subject = normalizeSubject(b.subject);
        let title = String(b.title || '').trim();
        let hasDiagram = sourceImagePath ? 1 : 0;
        let transcribedStem = rawText || '（详见错题原图）';
        let keyPoints = String(b.key_points || '').trim();
        let methodSummary = String(b.method_summary || '').trim();
        let detailedSolution = String(b.detailed_solution || '').trim();
        let pitfallWarning = String(b.pitfall_warning || '').trim();
        let variant1 = {};
        let variant2 = {};
        let interactionId = '';
        let usedModel = '';

        if (b.useAi) {
          const aiRes = await analyzeStudentMistake(db, {
            imageBase64,
            rawText,
            studentCause,
            studentGrade: student.grade,
          });
          const p = aiRes.parsed;
          subject = normalizeSubject(p.subject);
          title = String(p.title || title || 'AI 错题整理').slice(0, 80);
          hasDiagram = p.has_diagram ? 1 : 0;
          transcribedStem = String(p.transcribed_stem || rawText || '（详见错题原图）');
          keyPoints = String(p.key_points || '');
          methodSummary = String(p.method_summary || '');
          detailedSolution = String(p.detailed_solution || '');
          pitfallWarning = String(p.pitfall_warning || '');
          variant1 = p.variant1 || {};
          variant2 = p.variant2 || {};
          interactionId = aiRes.interactionId || '';
          usedModel = aiRes.usedModel || '';
        }

        const ins = await db.run(
          `INSERT INTO student_mistakes (
            student_id, subject, title, source_image, has_diagram, transcribed_stem, student_cause,
            key_points, method_summary, detailed_solution, pitfall_warning,
            variant1_json, variant2_json, variant1_status, variant2_status,
            mastery_status, next_review_date, teacher_comment, last_interaction_id, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', 'learning', ?, ?, ?, ?)`,
          [
            student.id,
            subject,
            (title || rawText.slice(0, 26) || '老师录入错题').slice(0, 80),
            sourceImagePath,
            hasDiagram,
            transcribedStem,
            studentCause,
            keyPoints || '待整理考点',
            methodSummary,
            detailedSolution,
            pitfallWarning,
            JSON.stringify(variant1),
            JSON.stringify(variant2),
            localDateStr(2),
            String(b.teacher_comment || '').trim(),
            interactionId,
            now,
          ]
        );
        return sendJson(res, 200, {
          ok: true,
          id: Number(ins.lastInsertRowid),
          usedModel,
        });
      }

      const updateMistakeMatch = pathname.match(/^\/api\/teacher\/mistakes\/(\d+)\/update$/);
      if (req.method === 'POST' && updateMistakeMatch) {
        const mistakeId = Number(updateMistakeMatch[1]);
        const m = await db.get('SELECT * FROM student_mistakes WHERE id = ?', [mistakeId]);
        if (!m) return sendError(res, 404, '未找到该错题');
        const b = await readBody(req);
        const allowedStatus = ['learning', 'reviewing', 'mastered'];
        await db.run(
          `UPDATE student_mistakes
           SET subject=?, title=?, transcribed_stem=?, student_cause=?, key_points=?, method_summary=?, detailed_solution=?, pitfall_warning=?, mastery_status=?, teacher_comment=?
           WHERE id=?`,
          [
            b.subject !== undefined ? normalizeSubject(b.subject) : m.subject,
            b.title !== undefined ? String(b.title).trim() : m.title,
            b.transcribed_stem !== undefined ? String(b.transcribed_stem) : m.transcribed_stem,
            b.student_cause !== undefined ? String(b.student_cause).trim() : m.student_cause,
            b.key_points !== undefined ? String(b.key_points).trim() : m.key_points,
            b.method_summary !== undefined ? String(b.method_summary) : m.method_summary,
            b.detailed_solution !== undefined ? String(b.detailed_solution) : m.detailed_solution,
            b.pitfall_warning !== undefined ? String(b.pitfall_warning) : m.pitfall_warning,
            allowedStatus.includes(b.mastery_status) ? b.mastery_status : m.mastery_status,
            b.teacher_comment !== undefined ? String(b.teacher_comment).trim() : m.teacher_comment,
            mistakeId,
          ]
        );
        return sendJson(res, 200, { ok: true });
      }

      const teacherDelMistakeMatch = pathname.match(/^\/api\/teacher\/mistakes\/(\d+)$/);
      if (req.method === 'DELETE' && teacherDelMistakeMatch) {
        await db.run('DELETE FROM student_mistakes WHERE id = ?', [Number(teacherDelMistakeMatch[1])]);
        return sendJson(res, 200, { ok: true });
      }

      const toKnowledgeMatch = pathname.match(/^\/api\/teacher\/mistakes\/(\d+)\/to-knowledge$/);
      if (req.method === 'POST' && toKnowledgeMatch) {
        const m = await db.get('SELECT * FROM student_mistakes WHERE id = ?', [Number(toKnowledgeMatch[1])]);
        if (!m) return sendError(res, 404, '未找到该错题');
        const b = await readBody(req);
        const now = localDateTimeStr();
        const studentScope = b.shared ? 0 : m.student_id;
        const chapter = String(b.chapter || '错题沉淀专题').trim();
        const exampleQa = `**【原题】**\n${m.transcribed_stem}\n\n**【规范解析】**\n${m.detailed_solution}`;
        const ins = await db.run(
          `INSERT INTO knowledge_points (subject, chapter, title, importance, student_id, core_notes, methods, pitfalls, example_qa, source_tag, created_at, updated_at)
           VALUES (?, ?, ?, 4, ?, ?, ?, ?, ?, '错题沉淀', ?, ?)`,
          [
            normalizeSubject(m.subject),
            chapter,
            String(b.title || m.title).trim(),
            studentScope,
            m.key_points || m.title,
            m.method_summary || '',
            m.pitfall_warning || m.student_cause || '',
            exampleQa,
            now,
            now,
          ]
        );
        return sendJson(res, 200, { ok: true, knowledgeId: Number(ins.lastInsertRowid) });
      }

      // Teacher Mistake Summary Analytics + AI Generation
      const summaryGenMatch = pathname.match(/^\/api\/teacher\/mistake-summary\/(\d+)\/generate$/);
      if (req.method === 'POST' && summaryGenMatch) {
        const studentId = Number(summaryGenMatch[1]);
        const student = await db.get('SELECT * FROM students WHERE id = ?', [studentId]);
        if (!student) return sendError(res, 404, '未找到该学生');
        const b = await readBody(req);
        const days = Number(b.days ?? 30);
        const subject = String(b.subject || 'all').toLowerCase();
        const mistakes = await queryFilteredMistakes(studentId, subject, days);
        if (!mistakes.length) {
          return sendError(res, 400, '该筛选范围内暂无错题记录，无法生成 AI 总结');
        }
        const aiRes = await summarizeMistakesWithAI(db, {
          student,
          mistakes,
          subjectFilter: subject,
          rangeDays: days,
        });
        const p = aiRes.parsed;
        const now = localDateTimeStr();
        const weakPointsJson = JSON.stringify(Array.isArray(p.weak_points) ? p.weak_points : []);
        const ins = await db.run(
          `INSERT INTO mistake_summaries (student_id, subject_filter, range_days, mistake_count, title, summary_markdown, weak_points_json, next_focus, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'teacher', ?)`,
          [
            studentId,
            subject,
            days,
            mistakes.length,
            String(p.title || `${student.name} · 阶段错题复盘`).slice(0, 120),
            String(p.summary_markdown || ''),
            weakPointsJson,
            String(p.next_focus || ''),
            now,
          ]
        );
        const summary = hydrateSummaryRow(await db.get('SELECT * FROM mistake_summaries WHERE id = ?', [Number(ins.lastInsertRowid)]));
        return sendJson(res, 200, { ok: true, usedModel: aiRes.usedModel, summary });
      }

      const summaryGetMatch = pathname.match(/^\/api\/teacher\/mistake-summary\/(\d+)$/);
      if (req.method === 'GET' && summaryGetMatch) {
        const studentId = Number(summaryGetMatch[1]);
        const student = await db.get('SELECT * FROM students WHERE id = ?', [studentId]);
        if (!student) return sendError(res, 404, '未找到该学生');
        const days = Number(parsedUrl.searchParams.get('days') ?? 30);
        const subject = String(parsedUrl.searchParams.get('subject') || 'all').toLowerCase();
        const rawMistakes = await queryFilteredMistakes(studentId, subject, days);
        const stats = computeMistakeStats(rawMistakes);
        const rawSummaries = await db.all(
          'SELECT * FROM mistake_summaries WHERE student_id = ? ORDER BY id DESC LIMIT 20',
          [studentId]
        );
        return sendJson(res, 200, {
          ok: true,
          studioName: await getSetting(db, 'studio_name', '数理化私教助手'),
          student,
          days,
          subject,
          stats,
          mistakes: rawMistakes.map((m) => ({
            id: m.id,
            subject: m.subject,
            title: m.title,
            student_cause: m.student_cause,
            key_points: m.key_points,
            mastery_status: m.mastery_status,
            teacher_comment: m.teacher_comment,
            created_at: m.created_at,
          })),
          summaries: rawSummaries.map(hydrateSummaryRow),
        });
      }

      const delSummaryMatch = pathname.match(/^\/api\/teacher\/mistake-summary\/(\d+)$/);
      if (req.method === 'DELETE' && delSummaryMatch) {
        await db.run('DELETE FROM mistake_summaries WHERE id = ?', [Number(delSummaryMatch[1])]);
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/clean-workspace') {
        const b = await readBody(req);
        await db.exec('DELETE FROM review_logs; DELETE FROM assignments; DELETE FROM cards; DELETE FROM problems;');
        let deletedDemoCount = 0;
        if (b.clearDemoStudents) {
          const demoNames = ['林知夏', '周子昂', '陈思远'];
          for (const dName of demoNames) {
            const r = await db.run('DELETE FROM students WHERE name = ?', [dName]);
            deletedDemoCount += Number(r.changes || 0);
          }
        }
        let ensuredStudentId = 0;
        if (b.ensureStudent && b.ensureStudent.code && b.ensureStudent.name) {
          const code = String(b.ensureStudent.code).trim().toUpperCase();
          const name = String(b.ensureStudent.name).trim();
          const existing = await getStudentByCode(code);
          if (existing) {
            ensuredStudentId = existing.id;
            await db.run(
              'UPDATE students SET name = ?, grade = ?, subjects = ? WHERE id = ?',
              [name, b.ensureStudent.grade || '高三', b.ensureStudent.subjects || '数学·物理·化学', existing.id]
            );
          } else {
            const ins = await db.run(
              "INSERT INTO students (code, name, grade, subjects, target_score, next_lesson_at, teacher_note, streak_days, last_checkin_date, created_at) VALUES (?, ?, ?, ?, '', '', '', 0, '', ?)",
              [code, name, b.ensureStudent.grade || '高三', b.ensureStudent.subjects || '数学·物理·化学', localDateTimeStr()]
            );
            ensuredStudentId = Number(ins.lastInsertRowid || 0);
          }
        }
        return sendJson(res, 200, { ok: true, deletedDemoCount, ensuredStudentId });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/settings') {
        const b = await readBody(req);
        if (b.studioName !== undefined) await setSetting(db, 'studio_name', b.studioName);
        if (b.newPin && String(b.newPin).trim().length >= 4) {
          await setSetting(db, 'teacher_pin', String(b.newPin).trim());
        }
        if (b.aiProvider !== undefined) await setSetting(db, 'ai_provider', b.aiProvider.trim());
        if (b.aiBaseUrl !== undefined) await setSetting(db, 'ai_base_url', b.aiBaseUrl.trim());
        if (b.aiModel !== undefined) await setSetting(db, 'ai_model', b.aiModel.trim());
        if (b.dailyAiLimit !== undefined) await setSetting(db, 'daily_ai_limit', String(Math.max(1, Number(b.dailyAiLimit || 15))));
        if (b.aiApiKey !== undefined && b.aiApiKey !== '') await setSetting(db, 'ai_api_key', b.aiApiKey.trim());
        if (b.deepseekEnabled !== undefined) {
          await setSetting(db, 'deepseek_enabled', b.deepseekEnabled ? '1' : '0');
        }
        if (b.deepseekBaseUrl !== undefined && b.deepseekBaseUrl.trim() !== '') {
          await setSetting(db, 'deepseek_base_url', b.deepseekBaseUrl.trim().replace(/\/+$/, ''));
        }
        if (b.deepseekModel !== undefined && b.deepseekModel.trim() !== '') {
          await setSetting(db, 'deepseek_model', b.deepseekModel.trim());
        }
        if (b.deepseekApiKey !== undefined && b.deepseekApiKey.trim() !== '') {
          await setSetting(db, 'deepseek_api_key', b.deepseekApiKey.trim());
          if (b.deepseekEnabled === undefined) {
            await setSetting(db, 'deepseek_enabled', '1');
          }
        }
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/ai-test') {
        const result = await testAiConnection(db);
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (req.method === 'GET' && pathname === '/api/teacher/backup') {
        const backup = {
          version: 4,
          exportedAt: localDateTimeStr(),
          settings: await db.all("SELECT key, value FROM settings WHERE key NOT IN ('ai_api_key', 'deepseek_api_key')"),
          students: await db.all('SELECT * FROM students'),
          knowledge_points: await db.all('SELECT * FROM knowledge_points'),
          student_mistakes: await db.all('SELECT * FROM student_mistakes'),
          mistake_chats: await db.all('SELECT * FROM mistake_chats'),
          mistake_summaries: await db.all('SELECT * FROM mistake_summaries'),
          media_files: await db.all('SELECT * FROM media_files'),
          problems: await db.all('SELECT * FROM problems'),
          cards: await db.all('SELECT * FROM cards'),
        };
        return sendJson(res, 200, { ok: true, backup });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/restore') {
        const b = await readBody(req);
        const data = b.backup || b;
        if (!Array.isArray(data.students)) {
          return sendError(res, 400, '备份文件格式不正确');
        }
        await db.exec('DELETE FROM mistake_summaries; DELETE FROM knowledge_points; DELETE FROM mistake_chats; DELETE FROM student_mistakes; DELETE FROM review_logs; DELETE FROM assignments; DELETE FROM cards; DELETE FROM problems; DELETE FROM students; DELETE FROM media_files;');
        for (const s of data.students) {
          await db.run(
            'INSERT INTO students (id, code, name, grade, subjects, target_score, next_lesson_at, teacher_note, streak_days, last_checkin_date, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [s.id, s.code, s.name, s.grade, s.subjects, s.target_score || '', s.next_lesson_at || '', s.teacher_note || '', s.streak_days || 0, s.last_checkin_date || '', s.created_at || localDateTimeStr()]
          );
        }
        for (const kp of (data.knowledge_points || [])) {
          await db.run(
            'INSERT INTO knowledge_points (id, subject, chapter, title, importance, student_id, core_notes, methods, pitfalls, example_qa, source_tag, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [kp.id, normalizeSubject(kp.subject), kp.chapter, kp.title, kp.importance || 3, kp.student_id || 0, kp.core_notes, kp.methods || '', kp.pitfalls || '', kp.example_qa || '', kp.source_tag || '', kp.created_at || localDateTimeStr(), kp.updated_at || localDateTimeStr()]
          );
        }
        for (const m of (data.student_mistakes || [])) {
          await db.run(
            'INSERT INTO student_mistakes (id, student_id, subject, title, source_image, has_diagram, transcribed_stem, student_cause, key_points, method_summary, detailed_solution, pitfall_warning, variant1_json, variant2_json, variant1_status, variant2_status, mastery_status, next_review_date, teacher_comment, last_interaction_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [m.id, m.student_id, m.subject, m.title, m.source_image || '', m.has_diagram || 0, m.transcribed_stem, m.student_cause || '', m.key_points, m.method_summary, m.detailed_solution, m.pitfall_warning || '', m.variant1_json || '{}', m.variant2_json || '{}', m.variant1_status || 'pending', m.variant2_status || 'pending', m.mastery_status || 'learning', m.next_review_date || '', m.teacher_comment || '', m.last_interaction_id || '', m.created_at || localDateTimeStr()]
          );
        }
        for (const ch of (data.mistake_chats || [])) {
          await db.run(
            'INSERT INTO mistake_chats (id, mistake_id, role, content, created_at) VALUES (?,?,?,?,?)',
            [ch.id, ch.mistake_id, ch.role, ch.content, ch.created_at || localDateTimeStr()]
          );
        }
        for (const ms of (data.mistake_summaries || [])) {
          await db.run(
            'INSERT INTO mistake_summaries (id, student_id, subject_filter, range_days, mistake_count, title, summary_markdown, weak_points_json, next_focus, created_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
            [ms.id, ms.student_id, ms.subject_filter || 'all', ms.range_days || 30, ms.mistake_count || 0, ms.title, ms.summary_markdown, ms.weak_points_json || '[]', ms.next_focus || '', ms.created_by || 'teacher', ms.created_at || localDateTimeStr()]
          );
        }
        for (const mf of (data.media_files || [])) {
          await db.run(
            'INSERT INTO media_files (id, mime_type, data_base64, created_at) VALUES (?,?,?,?)',
            [mf.id, mf.mime_type, mf.data_base64, mf.created_at || localDateTimeStr()]
          );
        }
        for (const p of (data.problems || [])) {
          await db.run(
            'INSERT INTO problems (id, subject, grade_tag, model_name, title, difficulty, stem, stem_image, hint1, hint2, solution, solution_image, audio_url, answer_check, pitfalls, lab_link, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
            [p.id, p.subject, p.grade_tag, p.model_name, p.title, p.difficulty, p.stem, p.stem_image || '', p.hint1, p.hint2, p.solution, p.solution_image || '', p.audio_url || '', p.answer_check || '', p.pitfalls || '', p.lab_link || '', p.created_at || localDateTimeStr()]
          );
        }
        for (const c of (data.cards || [])) {
          await db.run(
            'INSERT INTO cards (id, subject, card_type, category, front, is_true, back_conclusion, precondition, trap_example, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
            [c.id, c.subject, c.card_type, c.category, c.front, c.is_true, c.back_conclusion, c.precondition || '', c.trap_example || '', c.created_at || localDateTimeStr()]
          );
        }
        return sendJson(res, 200, { ok: true });
      }
    }

    sendError(res, 404, `未知接口: ${pathname}`);
  } catch (err) {
    console.error('[Server Error]', err);
    sendError(res, 500, err.message || '服务器内部错误');
  }
}

const server = http.createServer(handleHttpRequest);

async function boot() {
  await ensureReady();

  server.listen(PORT, '0.0.0.0', () => {
    const ips = getLanIps();
    const primaryIp = ips[0]?.address || '127.0.0.1';
    console.log('====================================================');
    console.log(`  高中数理化私教桌面系统已启动！(${db.mode === 'turso' ? '☁️ Turso 云数据库模式' : '💾 本地 SQLite 模式'})`);
    console.log(`  电脑端地址: http://localhost:${PORT}`);
    console.log(`  手机扫码/局域网地址: http://${primaryIp}:${PORT}`);
    console.log(`  示例学生口令: S01 / S02 / S03  |  教师初始口令: 8888`);
    console.log('====================================================');

    if (process.argv.includes('--open') && process.platform === 'win32') {
      exec(`start "" "http://localhost:${PORT}"`);
    }
  });
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  boot().catch((err) => {
    console.error('[Boot Failed]', err);
    process.exit(1);
  });
}
