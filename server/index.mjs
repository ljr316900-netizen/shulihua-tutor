import crypto from 'node:crypto';
import { exec } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import QRCode from 'qrcode';
import {
  getDb,
  getSetting,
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
  maskApiKey,
  parseTeacherProblemWithAI,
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

const db = getDb();
seedIfEmpty(db);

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

function saveBase64Upload(dataUrl, prefix = 'file') {
  if (!dataUrl || typeof dataUrl !== 'string') return '';
  if (dataUrl.startsWith('/uploads/')) return dataUrl;
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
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
  const fullPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, Buffer.from(match[2], 'base64'));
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

function requireTeacher(req, res) {
  const pin = req.headers['x-teacher-pin'] || '';
  const expected = getSetting(db, 'teacher_pin', '8888');
  if (String(pin) !== String(expected)) {
    sendError(res, 401, '教师口令错误或未登录');
    return false;
  }
  return true;
}

function computeNextReview(mastery, hintsUsed, prevInterval = 1) {
  const hints = Number(hintsUsed || 0);
  if (mastery === 'hard') {
    return { intervalDays: 1, nextDate: localDateStr(1) };
  }
  if (mastery === 'medium' || hints > 0) {
    return { intervalDays: 2, nextDate: localDateStr(2) };
  }
  // mastery === 'easy' && hints === 0 -> 1 -> 4 -> 10 -> 21
  let nextInterval = 4;
  if (prevInterval >= 10) nextInterval = 21;
  else if (prevInterval >= 4) nextInterval = 10;
  else nextInterval = 4;
  return { intervalDays: nextInterval, nextDate: localDateStr(nextInterval) };
}

function getStudentByCode(code) {
  return db.prepare('SELECT * FROM students WHERE UPPER(code) = UPPER(?)').get(String(code || '').trim());
}

function hydrateMistakeRow(row) {
  let variant1 = {};
  let variant2 = {};
  try { variant1 = JSON.parse(row.variant1_json || '{}'); } catch {}
  try { variant2 = JSON.parse(row.variant2_json || '{}'); } catch {}
  const chats = db.prepare('SELECT id, role, content, created_at FROM mistake_chats WHERE mistake_id = ? ORDER BY id ASC').all(row.id);
  return { ...row, variant1, variant2, chats };
}

function bumpStudentStreak(studentId) {
  const today = localDateStr(0);
  const yesterday = localDateStr(-1);
  const freshStudent = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
  let newStreak = Number(freshStudent.streak_days || 0);
  if (freshStudent.last_checkin_date === today) {
    newStreak = Math.max(1, newStreak);
  } else if (freshStudent.last_checkin_date === yesterday) {
    newStreak += 1;
  } else {
    newStreak = 1;
  }
  db.prepare('UPDATE students SET streak_days = ?, last_checkin_date = ? WHERE id = ?')
    .run(newStreak, today, studentId);
  return newStreak;
}

function buildStudentBundle(student) {
  const today = localDateStr(0);
  const allAssignments = db.prepare(`
    SELECT * FROM assignments WHERE student_id = ? ORDER BY scheduled_date ASC, id ASC
  `).all(student.id);

  const todayQueue = allAssignments.filter((a) => {
    if (a.status === 'pending' && a.scheduled_date <= today) return true;
    if (a.status === 'done' && a.next_review_date && a.next_review_date <= today) return true;
    return false;
  });

  const upcomingTasks = allAssignments.filter((a) => a.status === 'pending' && a.scheduled_date > today);
  const completedToday = allAssignments.filter((a) => a.status === 'done' && a.completed_at.startsWith(today));
  const recentFeedbacks = allAssignments
    .filter((a) => a.teacher_feedback && a.teacher_feedback.trim() !== '')
    .sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || ''))
    .slice(0, 8);

  const problems = db.prepare('SELECT * FROM problems ORDER BY id DESC').all();
  const cards = db.prepare('SELECT * FROM cards ORDER BY id DESC').all();
  const mistakes = db.prepare('SELECT * FROM student_mistakes WHERE student_id = ? ORDER BY id DESC').all(student.id).map(hydrateMistakeRow);

  const dailyLimit = Math.max(1, Number(getSetting(db, 'daily_ai_limit', '15')));
  const usedToday = mistakes.filter((m) => m.created_at.startsWith(today)).length;

  return {
    ok: true,
    studioName: getSetting(db, 'studio_name', '数理化私教冲刺中心'),
    todayDate: today,
    serverTime: localDateTimeStr(),
    student,
    todayQueue,
    upcomingTasks,
    completedTodayCount: completedToday.length,
    recentFeedbacks,
    problems,
    cards,
    mistakes,
    dailyAiLimit: dailyLimit,
    dailyAiRemaining: Math.max(0, dailyLimit - usedToday),
  };
}

function processSingleCompletion(student, payload) {
  const today = localDateStr(0);
  const now = localDateTimeStr();
  const itemType = payload.itemType === 'card' ? 'card' : 'problem';
  const itemId = Number(payload.itemId);
  const mastery = ['easy', 'medium', 'hard'].includes(payload.mastery) ? payload.mastery : 'medium';
  const hintsUsed = Number(payload.hintsUsed || 0);
  const errorTags = Array.isArray(payload.errorTags) ? payload.errorTags : [];
  const studentNote = String(payload.studentNote || '').slice(0, 600);
  const scratchImage = payload.scratchImageBase64
    ? saveBase64Upload(payload.scratchImageBase64, `scratch-s${student.id}`)
    : String(payload.scratchImage || '');

  let assignment = null;
  if (payload.assignmentId) {
    assignment = db.prepare('SELECT * FROM assignments WHERE id = ? AND student_id = ?')
      .get(Number(payload.assignmentId), student.id);
  }
  if (!assignment) {
    assignment = db.prepare('SELECT * FROM assignments WHERE student_id = ? AND item_type = ? AND item_id = ? ORDER BY id DESC LIMIT 1')
      .get(student.id, itemType, itemId);
  }

  const prevInterval = assignment ? Number(assignment.interval_days || 1) : 1;
  const { intervalDays, nextDate } = computeNextReview(mastery, hintsUsed, prevInterval);

  if (assignment) {
    db.prepare(`
      UPDATE assignments
      SET status = 'done',
          mastery = ?,
          hints_used = ?,
          error_tags = ?,
          student_note = ?,
          scratch_image = CASE WHEN ? != '' THEN ? ELSE scratch_image END,
          next_review_date = ?,
          interval_days = ?,
          completed_at = ?
      WHERE id = ?
    `).run(
      mastery,
      hintsUsed,
      JSON.stringify(errorTags),
      studentNote,
      scratchImage,
      scratchImage,
      nextDate,
      intervalDays,
      now,
      assignment.id
    );
  } else {
    db.prepare(`
      INSERT INTO assignments (student_id, item_type, item_id, scheduled_date, status, mastery, hints_used, error_tags, student_note, scratch_image, teacher_feedback, next_review_date, interval_days, completed_at)
      VALUES (?, ?, ?, ?, 'done', ?, ?, ?, ?, ?, '', ?, ?, ?)
    `).run(
      student.id, itemType, itemId, today, mastery, hintsUsed,
      JSON.stringify(errorTags), studentNote, scratchImage, nextDate, intervalDays, now
    );
  }

  db.prepare(`
    INSERT INTO review_logs (student_id, item_type, item_id, mastery, hints_used, error_tags, scratch_image, teacher_feedback, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, '', ?)
  `).run(student.id, itemType, itemId, mastery, hintsUsed, JSON.stringify(errorTags), scratchImage, now);

  // Update streak days accurately
  const newStreak = bumpStudentStreak(student.id);

  return { intervalDays, nextDate, streakDays: newStreak, scratchImage };
}

function buildReportData(studentId, days = 7) {
  const student = db.prepare('SELECT * FROM students WHERE id = ?').get(studentId);
  if (!student) return null;
  const startDate = localDateStr(-(days - 1));
  const logs = db.prepare(`
    SELECT * FROM review_logs
    WHERE student_id = ? AND substr(created_at, 1, 10) >= ?
    ORDER BY created_at DESC
  `).all(studentId, startDate);

  const problemsById = new Map(db.prepare('SELECT * FROM problems').all().map((p) => [p.id, p]));
  const cardsById = new Map(db.prepare('SELECT * FROM cards').all().map((c) => [c.id, c]));

  const activeDates = new Set(logs.map((l) => l.created_at.slice(0, 10)));
  const problemLogs = logs.filter((l) => l.item_type === 'problem');
  const zeroHintEasy = problemLogs.filter((l) => l.mastery === 'easy' && Number(l.hints_used) === 0).length;
  const independentRate = problemLogs.length ? Math.round((zeroHintEasy / problemLogs.length) * 100) : 0;

  const subjectCounts = { math: 0, physics: 0, chemistry: 0 };
  const masteredModels = [];
  const needRetryModels = [];
  const errorTagCounts = {};

  for (const log of logs) {
    let subj = 'math';
    let label = '';
    if (log.item_type === 'problem') {
      const p = problemsById.get(log.item_id);
      if (p) {
        subj = p.subject;
        label = `${p.model_name}（${p.title.slice(0, 16)}）`;
      }
    } else {
      const c = cardsById.get(log.item_id);
      if (c) {
        subj = c.subject;
        label = c.category;
      }
    }
    subjectCounts[subj] = (subjectCounts[subj] || 0) + 1;

    if (log.item_type === 'problem' && label) {
      if (log.mastery === 'easy' && Number(log.hints_used) === 0 && !masteredModels.includes(label)) {
        masteredModels.push(label);
      } else if (log.mastery !== 'easy' && !needRetryModels.includes(label)) {
        needRetryModels.push(label);
      }
    }

    try {
      const tags = JSON.parse(log.error_tags || '[]');
      for (const tag of tags) {
        errorTagCounts[tag] = (errorTagCounts[tag] || 0) + 1;
      }
    } catch {
      // ignore invalid json
    }
  }

  const pendingAssignments = db.prepare(`
    SELECT COUNT(*) AS cnt FROM assignments WHERE student_id = ? AND status = 'pending' AND scheduled_date <= ?
  `).get(studentId, localDateStr(0)).cnt;

  const periodMistakes = db.prepare(`
    SELECT subject, title, mastery_status FROM student_mistakes
    WHERE student_id = ? AND substr(created_at, 1, 10) >= ?
    ORDER BY id DESC
  `).all(studentId, startDate);

  return {
    ok: true,
    studioName: getSetting(db, 'studio_name', '数理化私教冲刺中心'),
    periodStart: startDate,
    periodEnd: localDateStr(0),
    days,
    student,
    summary: {
      totalCompletions: logs.length,
      problemCount: problemLogs.length,
      cardCount: logs.length - problemLogs.length,
      activeDays: activeDates.size,
      independentRate,
      pendingToday: pendingAssignments,
      subjectCounts,
      aiMistakeCount: periodMistakes.length,
      aiMistakeMasteredCount: periodMistakes.filter((m) => m.mastery_status === 'mastered').length,
    },
    masteredModels: masteredModels.slice(0, 8),
    needRetryModels: needRetryModels.slice(0, 6),
    errorTagCounts,
    recentLogs: logs.slice(0, 12).map((l) => {
      const item = l.item_type === 'problem' ? problemsById.get(l.item_id) : cardsById.get(l.item_id);
      return {
        ...l,
        itemTitle: item ? (item.title || item.front.slice(0, 28)) : `#${l.item_id}`,
        subject: item ? item.subject : 'math',
      };
    }),
  };
}

const server = http.createServer(async (req, res) => {
  try {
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

    // Static assets
    if (req.method === 'GET' && !pathname.startsWith('/api/')) {
      if (pathname.startsWith('/vendor/katex/')) {
        if (serveStaticFile(pathname, KATEX_DIR, '/vendor/katex/', res)) return;
      } else if (pathname.startsWith('/uploads/')) {
        if (serveStaticFile(pathname, UPLOADS_DIR, '/uploads/', res)) return;
      } else {
        const target = pathname === '/' ? '/index.html' : pathname;
        if (serveStaticFile(target, PUBLIC_DIR, '/', res)) return;
        // SPA fallback for non-file routes
        if (!path.extname(target) && serveStaticFile('/index.html', PUBLIC_DIR, '/', res)) return;
      }
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    // Health check for cloud container platforms
    if (req.method === 'GET' && pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, status: 'healthy', uptimeSec: Math.floor(process.uptime()) });
    }

    // System info & LAN/Cloud QR Code
    if (req.method === 'GET' && pathname === '/api/system-info') {
      const ips = getLanIps();
      const primaryIp = ips[0]?.address || '127.0.0.1';
      const lanUrl = `http://${primaryIp}:${PORT}`;

      const envPublicUrl = String(process.env.PUBLIC_URL || '').trim().replace(/\/+$/, '');
      const fwdHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
      const fwdProto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
      const hostNameOnly = fwdHost.split(':')[0].toLowerCase();
      const isPrivateOrLocal =
        !hostNameOnly ||
        hostNameOnly === 'localhost' ||
        hostNameOnly === '127.0.0.1' ||
        /^10\./.test(hostNameOnly) ||
        /^192\.168\./.test(hostNameOnly) ||
        /^172\.(1[6-9]|2\d|3[0-1])\./.test(hostNameOnly);

      const primaryUrl = envPublicUrl || (!isPrivateOrLocal ? `${fwdProto}://${fwdHost}` : lanUrl);
      const qrDataUrl = await QRCode.toDataURL(primaryUrl, { width: 280, margin: 2 });
      const students = db.prepare('SELECT id, code, name, grade FROM students ORDER BY id ASC').all();
      sendJson(res, 200, {
        ok: true,
        studioName: getSetting(db, 'studio_name', '数理化私教冲刺中心'),
        port: PORT,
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
      const expected = getSetting(db, 'teacher_pin', '8888');
      if (String(body.pin || '') !== String(expected)) {
        return sendError(res, 401, '教师口令不正确（默认初始口令为 8888）');
      }
      return sendJson(res, 200, { ok: true, studioName: getSetting(db, 'studio_name', '数理化私教冲刺中心') });
    }

    // Student Bundle
    const bundleMatch = pathname.match(/^\/api\/student\/([^/]+)\/bundle$/);
    if (req.method === 'GET' && bundleMatch) {
      const student = getStudentByCode(bundleMatch[1]);
      if (!student) return sendError(res, 404, `未找到学生口令「${bundleMatch[1]}」，请向老师确认`);
      return sendJson(res, 200, buildStudentBundle(student));
    }

    // Student Complete Task (supports single or batch offline queue)
    const completeMatch = pathname.match(/^\/api\/student\/([^/]+)\/complete$/);
    if (req.method === 'POST' && completeMatch) {
      const student = getStudentByCode(completeMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      const body = await readBody(req);
      const items = Array.isArray(body.items) ? body.items : [body];
      const results = [];
      for (const item of items) {
        results.push(processSingleCompletion(student, item));
      }
      return sendJson(res, 200, {
        ok: true,
        processed: results.length,
        latest: results[results.length - 1],
        bundle: buildStudentBundle(getStudentByCode(student.code)),
      });
    }

    // Student AI Mistake Upload & Analysis
    const analyzeMistakeMatch = pathname.match(/^\/api\/student\/([^/]+)\/mistakes\/analyze$/);
    if (req.method === 'POST' && analyzeMistakeMatch) {
      const student = getStudentByCode(analyzeMistakeMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      const body = await readBody(req);
      const imageBase64 = String(body.imageBase64 || '');
      const rawText = String(body.rawText || '').trim();
      const studentCause = String(body.studentCause || '').trim();
      if (!imageBase64 && !rawText) {
        return sendError(res, 400, '请上传错题照片或输入题目文字');
      }

      const today = localDateStr(0);
      const dailyLimit = Math.max(1, Number(getSetting(db, 'daily_ai_limit', '15')));
      const usedToday = db.prepare("SELECT COUNT(*) AS cnt FROM student_mistakes WHERE student_id = ? AND substr(created_at, 1, 10) = ?")
        .get(student.id, today).cnt;
      if (usedToday >= dailyLimit) {
        return sendError(res, 429, `今日 AI 错题分析次数已达上限 (${dailyLimit} 次/天)，明天再来或联系老师调高额度。`);
      }

      const sourceImagePath = imageBase64 ? saveBase64Upload(imageBase64, `mistake-s${student.id}`) : '';
      const aiRes = await analyzeStudentMistake(db, {
        imageBase64,
        rawText,
        studentCause,
        studentGrade: student.grade,
      });
      const p = aiRes.parsed;
      const now = localDateTimeStr();
      const nextReviewDate = localDateStr(2);

      const ins = db.prepare(`
        INSERT INTO student_mistakes (
          student_id, subject, title, source_image, has_diagram, transcribed_stem, student_cause,
          key_points, method_summary, detailed_solution, pitfall_warning,
          variant1_json, variant2_json, variant1_status, variant2_status,
          mastery_status, next_review_date, teacher_comment, last_interaction_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 'pending', 'learning', ?, '', ?, ?)
      `).run(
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
        now
      );

      bumpStudentStreak(student.id);
      const newMistake = hydrateMistakeRow(db.prepare('SELECT * FROM student_mistakes WHERE id = ?').get(Number(ins.lastInsertRowid)));
      return sendJson(res, 200, {
        ok: true,
        usedModel: aiRes.usedModel,
        mistake: newMistake,
        bundle: buildStudentBundle(getStudentByCode(student.code)),
      });
    }

    // Student Mistake Variant Practice Checkoff
    const variantStatusMatch = pathname.match(/^\/api\/student\/([^/]+)\/mistakes\/(\d+)\/variant-status$/);
    if (req.method === 'POST' && variantStatusMatch) {
      const student = getStudentByCode(variantStatusMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      const mistakeId = Number(variantStatusMatch[2]);
      const m = db.prepare('SELECT * FROM student_mistakes WHERE id = ? AND student_id = ?').get(mistakeId, student.id);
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

      db.prepare(`
        UPDATE student_mistakes
        SET variant1_status = ?, variant2_status = ?, mastery_status = ?, next_review_date = ?
        WHERE id = ?
      `).run(v1, v2, masteryStatus, nextReview, mistakeId);

      return sendJson(res, 200, {
        ok: true,
        mistake: hydrateMistakeRow(db.prepare('SELECT * FROM student_mistakes WHERE id = ?').get(mistakeId)),
        bundle: buildStudentBundle(getStudentByCode(student.code)),
      });
    }

    // Student AI Mistake Follow-up Question
    const mistakeAskMatch = pathname.match(/^\/api\/student\/([^/]+)\/mistakes\/(\d+)\/ask$/);
    if (req.method === 'POST' && mistakeAskMatch) {
      const student = getStudentByCode(mistakeAskMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      const mistakeId = Number(mistakeAskMatch[2]);
      const m = db.prepare('SELECT * FROM student_mistakes WHERE id = ? AND student_id = ?').get(mistakeId, student.id);
      if (!m) return sendError(res, 404, '未找到该错题');
      const b = await readBody(req);
      const question = String(b.question || '').trim();
      if (!question) return sendError(res, 400, '请输入你的追问内容');

      const chatHistory = db.prepare('SELECT role, content FROM mistake_chats WHERE mistake_id = ? ORDER BY id ASC').all(mistakeId);
      const aiRes = await askMistakeFollowUp(db, { mistake: m, chatHistory, question });
      const now = localDateTimeStr();
      db.prepare('INSERT INTO mistake_chats (mistake_id, role, content, created_at) VALUES (?, ?, ?, ?)')
        .run(mistakeId, 'user', question, now);
      db.prepare('INSERT INTO mistake_chats (mistake_id, role, content, created_at) VALUES (?, ?, ?, ?)')
        .run(mistakeId, 'assistant', aiRes.reply, now);
      if (aiRes.interactionId) {
        db.prepare('UPDATE student_mistakes SET last_interaction_id = ? WHERE id = ?').run(aiRes.interactionId, mistakeId);
      }

      return sendJson(res, 200, {
        ok: true,
        usedModel: aiRes.usedModel,
        reply: aiRes.reply,
        mistake: hydrateMistakeRow(db.prepare('SELECT * FROM student_mistakes WHERE id = ?').get(mistakeId)),
        bundle: buildStudentBundle(getStudentByCode(student.code)),
      });
    }

    // Student Delete Mistake
    const delMistakeMatch = pathname.match(/^\/api\/student\/([^/]+)\/mistakes\/(\d+)$/);
    if (req.method === 'DELETE' && delMistakeMatch) {
      const student = getStudentByCode(delMistakeMatch[1]);
      if (!student) return sendError(res, 404, '学生不存在');
      db.prepare('DELETE FROM student_mistakes WHERE id = ? AND student_id = ?').run(Number(delMistakeMatch[2]), student.id);
      return sendJson(res, 200, { ok: true, bundle: buildStudentBundle(getStudentByCode(student.code)) });
    }

    // iOS Scriptable Desktop Widget API
    const widgetMatch = pathname.match(/^\/api\/widget\/([^/]+)$/);
    if (req.method === 'GET' && widgetMatch) {
      const student = getStudentByCode(widgetMatch[1]);
      if (!student) {
        return sendJson(res, 404, { ok: false, error: '口令无效' }, { 'Access-Control-Allow-Origin': '*' });
      }
      const bundle = buildStudentBundle(student);
      const cards = bundle.cards;
      const dayIndex = new Date().getDate();
      const featured = cards[dayIndex % Math.max(1, cards.length)] || null;
      const totalToday = bundle.todayQueue.length + bundle.completedTodayCount;
      const offlinePack = cards.slice(0, 12).map((c) => ({
        subject: c.subject,
        category: c.category,
        front: c.front,
        back: c.back_conclusion,
        precondition: c.precondition,
      }));
      return sendJson(
        res,
        200,
        {
          ok: true,
          studioName: bundle.studioName,
          studentName: student.name,
          code: student.code,
          streakDays: student.streak_days,
          pendingCount: bundle.todayQueue.length,
          completedTodayCount: bundle.completedTodayCount,
          totalTodayCount: totalToday,
          nextLessonAt: student.next_lesson_at,
          teacherNote: student.teacher_note,
          featuredCard: featured
            ? {
                subject: featured.subject,
                category: featured.category,
                front: featured.front,
                back: featured.back_conclusion,
                precondition: featured.precondition,
              }
            : null,
          offlinePack,
          updatedAt: localDateTimeStr(),
        },
        { 'Access-Control-Allow-Origin': '*' }
      );
    }

    // Protected Teacher APIs
    if (pathname.startsWith('/api/teacher/')) {
      if (!requireTeacher(req, res)) return;

      if (req.method === 'GET' && pathname === '/api/teacher/overview') {
        const today = localDateStr(0);
        const students = db.prepare('SELECT * FROM students ORDER BY id ASC').all().map((s) => {
          const pending = db.prepare('SELECT COUNT(*) AS cnt FROM assignments WHERE student_id = ? AND status = ? AND scheduled_date <= ?')
            .get(s.id, 'pending', today).cnt;
          const doneToday = db.prepare("SELECT COUNT(*) AS cnt FROM assignments WHERE student_id = ? AND status = 'done' AND completed_at LIKE ?")
            .get(s.id, `${today}%`).cnt;
          return { ...s, pendingCount: pending, doneTodayCount: doneToday };
        });
        const problems = db.prepare('SELECT * FROM problems ORDER BY id DESC').all();
        const cards = db.prepare('SELECT * FROM cards ORDER BY id DESC').all();
        const recentSubmissions = db.prepare(`
          SELECT a.*, s.name AS student_name, s.code AS student_code
          FROM assignments a
          JOIN students s ON s.id = a.student_id
          WHERE a.status = 'done'
          ORDER BY a.completed_at DESC
          LIMIT 30
        `).all();
        const aiKey = getSetting(db, 'ai_api_key', '') || process.env.GEMINI_API_KEY || '';
        const studentMistakes = db.prepare(`
          SELECT m.*, s.name AS student_name, s.code AS student_code
          FROM student_mistakes m
          JOIN students s ON s.id = m.student_id
          ORDER BY m.id DESC
          LIMIT 60
        `).all().map((row) => ({
          ...hydrateMistakeRow(row),
          student_name: row.student_name,
          student_code: row.student_code,
        }));
        return sendJson(res, 200, {
          ok: true,
          todayDate: today,
          studioName: getSetting(db, 'studio_name', '数理化私教冲刺中心'),
          settings: {
            studioName: getSetting(db, 'studio_name', '数理化私教冲刺中心'),
            aiProvider: getSetting(db, 'ai_provider', 'gemini'),
            aiBaseUrl: getSetting(db, 'ai_base_url', 'https://api.openai.com/v1'),
            aiModel: getSetting(db, 'ai_model', 'gemini-3.5-flash-lite'),
            dailyAiLimit: Number(getSetting(db, 'daily_ai_limit', '15')),
            hasAiKey: Boolean(aiKey),
            maskedAiKey: maskApiKey(aiKey),
          },
          students,
          problems,
          cards,
          recentSubmissions,
          studentMistakes,
        });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/students') {
        const b = await readBody(req);
        const code = String(b.code || '').trim().toUpperCase();
        const name = String(b.name || '').trim();
        if (!code || !name) return sendError(res, 400, '学生口令和姓名不能为空');
        if (b.id) {
          db.prepare(`
            UPDATE students SET code = ?, name = ?, grade = ?, subjects = ?, target_score = ?, next_lesson_at = ?, teacher_note = ?
            WHERE id = ?
          `).run(code, name, b.grade || '高三', b.subjects || '数学·物理·化学', b.target_score || '', b.next_lesson_at || '', b.teacher_note || '', Number(b.id));
        } else {
          db.prepare(`
            INSERT INTO students (code, name, grade, subjects, target_score, next_lesson_at, teacher_note, streak_days, last_checkin_date, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, '', ?)
          `).run(code, name, b.grade || '高三', b.subjects || '数学·物理·化学', b.target_score || '', b.next_lesson_at || '', b.teacher_note || '', localDateTimeStr());
        }
        return sendJson(res, 200, { ok: true });
      }

      const delStudentMatch = pathname.match(/^\/api\/teacher\/students\/(\d+)$/);
      if (req.method === 'DELETE' && delStudentMatch) {
        db.prepare('DELETE FROM students WHERE id = ?').run(Number(delStudentMatch[1]));
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/assign') {
        const b = await readBody(req);
        const studentId = Number(b.studentId);
        const items = Array.isArray(b.items) ? b.items : [];
        const daysSpan = Math.max(1, Math.min(14, Number(b.daysSpan || 1)));
        const startOffset = Number(b.startOffset || 0);
        if (!studentId || !items.length) return sendError(res, 400, '请选择学生与至少一项任务');

        const insertStmt = db.prepare(`
          INSERT INTO assignments (student_id, item_type, item_id, scheduled_date, status, mastery, hints_used, error_tags, student_note, scratch_image, teacher_feedback, next_review_date, interval_days, completed_at)
          VALUES (?, ?, ?, ?, 'pending', '', 0, '[]', '', '', '', '', 1, '')
        `);
        items.forEach((item, idx) => {
          const dayOffset = startOffset + (idx % daysSpan);
          const dateStr = localDateStr(dayOffset);
          insertStmt.run(studentId, item.itemType === 'card' ? 'card' : 'problem', Number(item.itemId), dateStr);
        });
        return sendJson(res, 200, { ok: true, assignedCount: items.length });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/problems') {
        const b = await readBody(req);
        if (!b.title || !b.stem) return sendError(res, 400, '母题标题和题干不能为空');
        const stemImg = b.stemImageBase64 ? saveBase64Upload(b.stemImageBase64, 'stem') : (b.stem_image || '');
        const solImg = b.solutionImageBase64 ? saveBase64Upload(b.solutionImageBase64, 'sol') : (b.solution_image || '');
        const audioUrl = b.audioBase64 ? saveBase64Upload(b.audioBase64, 'voice') : (b.audio_url || '');

        if (b.id) {
          db.prepare(`
            UPDATE problems
            SET subject=?, grade_tag=?, model_name=?, title=?, difficulty=?, stem=?, stem_image=?, hint1=?, hint2=?, solution=?, solution_image=?, audio_url=?, answer_check=?, pitfalls=?, lab_link=?
            WHERE id=?
          `).run(
            b.subject || 'math', b.grade_tag || '高三', b.model_name || '核心母题', b.title,
            Number(b.difficulty || 3), b.stem, stemImg, b.hint1 || '', b.hint2 || '', b.solution || '',
            solImg, audioUrl, b.answer_check || '', b.pitfalls || '', b.lab_link || '', Number(b.id)
          );
          return sendJson(res, 200, { ok: true, id: Number(b.id) });
        }

        const resInfo = db.prepare(`
          INSERT INTO problems (subject, grade_tag, model_name, title, difficulty, stem, stem_image, hint1, hint2, solution, solution_image, audio_url, answer_check, pitfalls, lab_link, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          b.subject || 'math', b.grade_tag || '高三', b.model_name || '核心母题', b.title,
          Number(b.difficulty || 3), b.stem, stemImg, b.hint1 || '', b.hint2 || '', b.solution || '',
          solImg, audioUrl, b.answer_check || '', b.pitfalls || '', b.lab_link || '', localDateTimeStr()
        );
        return sendJson(res, 200, { ok: true, id: Number(resInfo.lastInsertRowid) });
      }

      const delProbMatch = pathname.match(/^\/api\/teacher\/problems\/(\d+)$/);
      if (req.method === 'DELETE' && delProbMatch) {
        db.prepare('DELETE FROM problems WHERE id = ?').run(Number(delProbMatch[1]));
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/cards') {
        const b = await readBody(req);
        if (!b.front || !b.back_conclusion) return sendError(res, 400, '卡片正面与结论不能为空');
        if (b.id) {
          db.prepare(`
            UPDATE cards SET subject=?, card_type=?, category=?, front=?, is_true=?, back_conclusion=?, precondition=?, trap_example=?
            WHERE id=?
          `).run(
            b.subject || 'math', b.card_type || 'pitfall_tf', b.category || '高频考点', b.front,
            b.is_true ? 1 : 0, b.back_conclusion, b.precondition || '', b.trap_example || '', Number(b.id)
          );
          return sendJson(res, 200, { ok: true, id: Number(b.id) });
        }
        const resInfo = db.prepare(`
          INSERT INTO cards (subject, card_type, category, front, is_true, back_conclusion, precondition, trap_example, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          b.subject || 'math', b.card_type || 'pitfall_tf', b.category || '高频考点', b.front,
          b.is_true ? 1 : 0, b.back_conclusion, b.precondition || '', b.trap_example || '', localDateTimeStr()
        );
        return sendJson(res, 200, { ok: true, id: Number(resInfo.lastInsertRowid) });
      }

      const delCardMatch = pathname.match(/^\/api\/teacher\/cards\/(\d+)$/);
      if (req.method === 'DELETE' && delCardMatch) {
        db.prepare('DELETE FROM cards WHERE id = ?').run(Number(delCardMatch[1]));
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/feedback') {
        const b = await readBody(req);
        const assignmentId = Number(b.assignmentId);
        const feedback = String(b.teacherFeedback || '').trim();
        const requireRedo = Boolean(b.requireRedo);
        if (!assignmentId) return sendError(res, 400, '缺少作答记录 ID');
        const today = localDateStr(0);
        if (requireRedo) {
          db.prepare(`
            UPDATE assignments SET teacher_feedback = ?, status = 'pending', scheduled_date = ?, next_review_date = ?
            WHERE id = ?
          `).run(feedback, today, today, assignmentId);
        } else {
          db.prepare('UPDATE assignments SET teacher_feedback = ? WHERE id = ?').run(feedback, assignmentId);
        }
        return sendJson(res, 200, { ok: true });
      }

      const reportMatch = pathname.match(/^\/api\/teacher\/report\/(\d+)$/);
      if (req.method === 'GET' && reportMatch) {
        const days = Number(parsedUrl.searchParams.get('days') || 7);
        const report = buildReportData(Number(reportMatch[1]), Math.max(1, Math.min(30, days)));
        if (!report) return sendError(res, 404, '未找到该学生');
        return sendJson(res, 200, report);
      }

      if (req.method === 'POST' && pathname === '/api/teacher/settings') {
        const b = await readBody(req);
        if (b.studioName !== undefined) setSetting(db, 'studio_name', b.studioName);
        if (b.newPin && String(b.newPin).trim().length >= 4) {
          setSetting(db, 'teacher_pin', String(b.newPin).trim());
        }
        if (b.aiProvider !== undefined) setSetting(db, 'ai_provider', b.aiProvider.trim());
        if (b.aiBaseUrl !== undefined) setSetting(db, 'ai_base_url', b.aiBaseUrl.trim());
        if (b.aiModel !== undefined) setSetting(db, 'ai_model', b.aiModel.trim());
        if (b.dailyAiLimit !== undefined) setSetting(db, 'daily_ai_limit', String(Math.max(1, Number(b.dailyAiLimit || 15))));
        if (b.aiApiKey !== undefined && b.aiApiKey !== '') setSetting(db, 'ai_api_key', b.aiApiKey.trim());
        return sendJson(res, 200, { ok: true });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/ai-test') {
        const result = await testAiConnection(db);
        return sendJson(res, 200, { ok: true, ...result });
      }

      const commentMistakeMatch = pathname.match(/^\/api\/teacher\/mistakes\/(\d+)\/comment$/);
      if (req.method === 'POST' && commentMistakeMatch) {
        const b = await readBody(req);
        db.prepare('UPDATE student_mistakes SET teacher_comment = ? WHERE id = ?')
          .run(String(b.teacherComment || '').trim(), Number(commentMistakeMatch[1]));
        return sendJson(res, 200, { ok: true });
      }

      const promoteMistakeMatch = pathname.match(/^\/api\/teacher\/mistakes\/(\d+)\/promote$/);
      if (req.method === 'POST' && promoteMistakeMatch) {
        const m = db.prepare('SELECT * FROM student_mistakes WHERE id = ?').get(Number(promoteMistakeMatch[1]));
        if (!m) return sendError(res, 404, '未找到该错题');
        const st = db.prepare('SELECT grade FROM students WHERE id = ?').get(m.student_id);
        let v1 = {};
        try { v1 = JSON.parse(m.variant1_json || '{}'); } catch {}
        const hint2Text = `${m.method_summary}${v1.stem ? `\n\n【同类巩固练手】\n${v1.stem}` : ''}`;
        const resInfo = db.prepare(`
          INSERT INTO problems (subject, grade_tag, model_name, title, difficulty, stem, stem_image, hint1, hint2, solution, solution_image, audio_url, answer_check, pitfalls, lab_link, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', '', ?, '', ?)
        `).run(
          m.subject,
          st?.grade || '高中',
          '学生错题精选',
          m.title,
          3,
          m.transcribed_stem,
          m.source_image || '',
          m.key_points,
          hint2Text,
          m.detailed_solution,
          m.pitfall_warning || '',
          localDateTimeStr()
        );
        return sendJson(res, 200, { ok: true, problemId: Number(resInfo.lastInsertRowid) });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/ai-parse') {
        const b = await readBody(req);
        if (!b.rawText && !b.imageBase64) return sendError(res, 400, '请提供题目文字或拍题图片');
        const result = await parseTeacherProblemWithAI(db, { rawText: b.rawText, imageBase64: b.imageBase64 });
        return sendJson(res, 200, { ok: true, ...result });
      }

      if (req.method === 'GET' && pathname === '/api/teacher/backup') {
        const backup = {
          version: 2,
          exportedAt: localDateTimeStr(),
          settings: db.prepare("SELECT key, value FROM settings WHERE key != 'ai_api_key'").all(),
          students: db.prepare('SELECT * FROM students').all(),
          problems: db.prepare('SELECT * FROM problems').all(),
          cards: db.prepare('SELECT * FROM cards').all(),
          assignments: db.prepare('SELECT * FROM assignments').all(),
          review_logs: db.prepare('SELECT * FROM review_logs').all(),
          student_mistakes: db.prepare('SELECT * FROM student_mistakes').all(),
          mistake_chats: db.prepare('SELECT * FROM mistake_chats').all(),
        };
        return sendJson(res, 200, { ok: true, backup });
      }

      if (req.method === 'POST' && pathname === '/api/teacher/restore') {
        const b = await readBody(req);
        const data = b.backup || b;
        if (!Array.isArray(data.students) || !Array.isArray(data.problems)) {
          return sendError(res, 400, '备份文件格式不正确');
        }
        db.exec('DELETE FROM mistake_chats; DELETE FROM student_mistakes; DELETE FROM review_logs; DELETE FROM assignments; DELETE FROM cards; DELETE FROM problems; DELETE FROM students;');
        for (const s of data.students) {
          db.prepare('INSERT INTO students (id, code, name, grade, subjects, target_score, next_lesson_at, teacher_note, streak_days, last_checkin_date, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
            .run(s.id, s.code, s.name, s.grade, s.subjects, s.target_score || '', s.next_lesson_at || '', s.teacher_note || '', s.streak_days || 0, s.last_checkin_date || '', s.created_at || localDateTimeStr());
        }
        for (const p of data.problems) {
          db.prepare('INSERT INTO problems (id, subject, grade_tag, model_name, title, difficulty, stem, stem_image, hint1, hint2, solution, solution_image, audio_url, answer_check, pitfalls, lab_link, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
            .run(p.id, p.subject, p.grade_tag, p.model_name, p.title, p.difficulty, p.stem, p.stem_image || '', p.hint1, p.hint2, p.solution, p.solution_image || '', p.audio_url || '', p.answer_check || '', p.pitfalls || '', p.lab_link || '', p.created_at || localDateTimeStr());
        }
        for (const c of (data.cards || [])) {
          db.prepare('INSERT INTO cards (id, subject, card_type, category, front, is_true, back_conclusion, precondition, trap_example, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
            .run(c.id, c.subject, c.card_type, c.category, c.front, c.is_true, c.back_conclusion, c.precondition || '', c.trap_example || '', c.created_at || localDateTimeStr());
        }
        for (const a of (data.assignments || [])) {
          db.prepare('INSERT INTO assignments (id, student_id, item_type, item_id, scheduled_date, status, mastery, hints_used, error_tags, student_note, scratch_image, teacher_feedback, next_review_date, interval_days, completed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
            .run(a.id, a.student_id, a.item_type, a.item_id, a.scheduled_date, a.status, a.mastery || '', a.hints_used || 0, a.error_tags || '[]', a.student_note || '', a.scratch_image || '', a.teacher_feedback || '', a.next_review_date || '', a.interval_days || 1, a.completed_at || '');
        }
        for (const l of (data.review_logs || [])) {
          db.prepare('INSERT INTO review_logs (id, student_id, item_type, item_id, mastery, hints_used, error_tags, scratch_image, teacher_feedback, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
            .run(l.id, l.student_id, l.item_type, l.item_id, l.mastery, l.hints_used || 0, l.error_tags || '[]', l.scratch_image || '', l.teacher_feedback || '', l.created_at || localDateTimeStr());
        }
        for (const m of (data.student_mistakes || [])) {
          db.prepare(`INSERT INTO student_mistakes (id, student_id, subject, title, source_image, has_diagram, transcribed_stem, student_cause, key_points, method_summary, detailed_solution, pitfall_warning, variant1_json, variant2_json, variant1_status, variant2_status, mastery_status, next_review_date, teacher_comment, last_interaction_id, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
            .run(m.id, m.student_id, m.subject, m.title, m.source_image || '', m.has_diagram || 0, m.transcribed_stem, m.student_cause || '', m.key_points, m.method_summary, m.detailed_solution, m.pitfall_warning || '', m.variant1_json, m.variant2_json, m.variant1_status || 'pending', m.variant2_status || 'pending', m.mastery_status || 'learning', m.next_review_date || '', m.teacher_comment || '', m.last_interaction_id || '', m.created_at || localDateTimeStr());
        }
        for (const ch of (data.mistake_chats || [])) {
          db.prepare('INSERT INTO mistake_chats (id, mistake_id, role, content, created_at) VALUES (?,?,?,?,?)')
            .run(ch.id, ch.mistake_id, ch.role, ch.content, ch.created_at || localDateTimeStr());
        }
        return sendJson(res, 200, { ok: true });
      }
    }

    sendError(res, 404, `未知接口: ${pathname}`);
  } catch (err) {
    console.error('[Server Error]', err);
    sendError(res, 500, err.message || '服务器内部错误');
  }
});

server.listen(PORT, '0.0.0.0', () => {
  const ips = getLanIps();
  const primaryIp = ips[0]?.address || '127.0.0.1';
  console.log('====================================================');
  console.log(`  高中数理化私教桌面系统已启动！`);
  console.log(`  电脑端地址: http://localhost:${PORT}`);
  console.log(`  手机扫码/局域网地址: http://${primaryIp}:${PORT}`);
  console.log(`  示例学生口令: S01 / S02  |  教师初始口令: 8888`);
  console.log('====================================================');

  if (process.argv.includes('--open') && process.platform === 'win32') {
    exec(`start "" "http://localhost:${PORT}"`);
  }
});
