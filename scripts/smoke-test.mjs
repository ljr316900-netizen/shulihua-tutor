import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const TEST_PORT = 3099;
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const TEMP_DB = path.join(os.tmpdir(), `shulihua-smoke-${Date.now()}.sqlite`);

async function waitForServer(timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/system-info`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('Server did not start within timeout');
}

function readLiveAiKey() {
  const liveDbPath = path.join(rootDir, 'data', 'tutor.sqlite');
  if (!fs.existsSync(liveDbPath)) return process.env.GEMINI_API_KEY || '';
  const db = new DatabaseSync(liveDbPath, { readOnly: true });
  const row = db.prepare("SELECT value FROM settings WHERE key = 'ai_api_key'").get();
  db.close();
  return row?.value || process.env.GEMINI_API_KEY || '';
}

async function run() {
  const liveKey = readLiveAiKey();
  assert.ok(liveKey, 'Expected ai_api_key to be configured in live DB or GEMINI_API_KEY');

  const child = spawn(process.execPath, ['--no-warnings', 'server/index.mjs'], {
    cwd: rootDir,
    env: { ...process.env, PORT: String(TEST_PORT), DB_PATH: TEMP_DB, SAVE_MEDIA_IN_DB: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stderr = '';
  let uploadedImageRel = '';
  child.stderr.on('data', (d) => { stderr += d.toString(); });

  try {
    await waitForServer();

    // 1. Static PWA assets & KaTeX local files
    for (const urlPath of [
      '/',
      '/manifest.webmanifest',
      '/sw.js',
      '/vendor/katex/katex.min.css',
      '/vendor/katex/katex.min.js',
      '/vendor/katex/contrib/mhchem.min.js',
      '/vendor/katex/contrib/auto-render.min.js',
    ]) {
      const r = await fetch(`${BASE}${urlPath}`);
      assert.equal(r.status, 200, `Expected 200 for ${urlPath}, got ${r.status}`);
    }

    // 2. PNG icon signature & Health check & System Info
    const iconRes = await fetch(`${BASE}/icons/icon-192.png`);
    assert.equal(iconRes.status, 200);
    const buf = Buffer.from(await iconRes.arrayBuffer());
    assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'Invalid PNG magic header');

    const healthRes = await (await fetch(`${BASE}/api/health`)).json();
    assert.equal(healthRes.ok, true);
    assert.equal(healthRes.status, 'healthy');

    const cloudSysRes = await (await fetch(`${BASE}/api/system-info`, {
      headers: {
        'x-forwarded-host': 'tutor.example.com',
        'x-forwarded-proto': 'https',
      },
    })).json();
    assert.equal(cloudSysRes.primaryUrl, 'https://tutor.example.com', 'Expected HTTPS cloud domain QR URL');

    // 3. Empty clean database has 0 fake seeded students or problems
    const initOverview = await (await fetch(`${BASE}/api/teacher/overview`, {
      headers: { 'x-teacher-pin': '8888' },
    })).json();
    assert.equal(initOverview.ok, true);
    assert.equal(initOverview.students.length, 0, 'Expected 0 fake demo students');
    assert.equal(initOverview.knowledgePoints.length, 0, 'Expected 0 knowledge points on fresh DB');

    // 4. Configure Gemini API Key on isolated temp DB & run AI connection test
    const setRes = await fetch(`${BASE}/api/teacher/settings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-teacher-pin': '8888' },
      body: JSON.stringify({ aiProvider: 'gemini', aiModel: 'gemini-3.5-flash-lite', aiApiKey: liveKey }),
    });
    assert.equal(setRes.status, 200);

    const testAi = await fetch(`${BASE}/api/teacher/ai-test`, {
      method: 'POST',
      headers: { 'x-teacher-pin': '8888' },
    });
    const testAiJson = await testAi.json();
    assert.equal(testAi.status, 200, `AI connection test failed: ${JSON.stringify(testAiJson)}`);
    assert.equal(testAiJson.ok, true);
    console.log('AI test ok via model:', testAiJson.usedModel, `${testAiJson.latencyMs}ms`);

    // 5. Create real student S01 (jjx)
    const createStu = await (await fetch(`${BASE}/api/teacher/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-teacher-pin': '8888' },
      body: JSON.stringify({ code: 'S01', name: 'jjx', grade: '高三', subjects: '数学·物理·化学' }),
    })).json();
    assert.equal(createStu.ok, true);
    const studentId = createStu.id;
    assert.ok(studentId > 0, 'Expected valid studentId');

    // 6. Knowledge Points CRUD + Import Upsert + AI Extraction
    const kpCreate = await (await fetch(`${BASE}/api/teacher/knowledge-points`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-teacher-pin': '8888' },
      body: JSON.stringify({
        subject: 'math',
        chapter: '导数专题',
        title: '切线放缩核心不等式',
        importance: 5,
        student_id: 0,
        core_notes: '$e^x \\ge x + 1$（$x=0$ 取等），$\\ln x \\le x - 1$（$x=1$ 取等）',
        methods: '1. 先代特殊值探路；2. 检验两边取等号条件是否同步。',
        pitfalls: '注意分母和定义域 $x > 0$。',
      }),
    })).json();
    assert.equal(kpCreate.ok, true);

    const importPayload = {
      points: [
        {
          subject: '物理',
          chapter: '电磁感应',
          title: '单棒切割磁感线动量守恒边界',
          importance: 4,
          core_notes: '双棒等宽导轨无外力时系统动量守恒 $m_1 v_1 + m_2 v_2 = m_1 v_0$。',
          methods: '画受力分析图 + 写流过电荷量 $q = \\frac{\\Delta\\Phi}{R}$。',
          pitfalls: '若两棒间距变化导致导轨长度不同，则动量不守恒！',
          example_qa: '终态达到共速后回路电流为 $0$。',
        },
      ],
      defaultSourceTag: '一轮讲义',
    };
    const imp1 = await (await fetch(`${BASE}/api/teacher/knowledge-points/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-teacher-pin': '8888' },
      body: JSON.stringify(importPayload),
    })).json();
    assert.equal(imp1.importedCount, 1);
    assert.equal(imp1.updatedCount, 0);

    const imp2 = await (await fetch(`${BASE}/api/teacher/knowledge-points/import`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-teacher-pin': '8888' },
      body: JSON.stringify(importPayload),
    })).json();
    assert.equal(imp2.importedCount, 0);
    assert.equal(imp2.updatedCount, 1, 'Expected upsert deduplication on second import');

    const aiExtract = await fetch(`${BASE}/api/teacher/knowledge-points/ai-extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-teacher-pin': '8888' },
      body: JSON.stringify({
        subject: 'chemistry',
        chapterHint: '化学平衡',
        rawText: '勒夏特列原理：改变影响平衡的一个条件，平衡向着减弱这种改变的方向移动；注意催化剂只改变速率不改变平衡转化率；恒容充惰性气体总压增大但各组分浓度不变平衡不移动。',
      }),
    });
    const aiExtractJson = await aiExtract.json();
    assert.equal(aiExtract.status, 200, `AI extract failed: ${JSON.stringify(aiExtractJson)}`);
    assert.ok(aiExtractJson.points.length >= 1, 'Expected at least 1 extracted knowledge point');
    console.log('AI knowledge extract ok:', aiExtractJson.points.length, 'points via', aiExtractJson.usedModel);

    // 7. Student manual mistake + multimodal AI mistake + DB media retrieval + status/ask
    const manualRes = await (await fetch(`${BASE}/api/student/S01/mistakes/manual`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subject: 'physics',
        title: '传送带共速突变漏讨论',
        rawText: '物块以初速度 v0 滑上顺时针转动的水平传送带，求摩擦力做功。',
        studentCause: '模型未识别',
        key_points: '传送带摩擦力分段',
      }),
    })).json();
    assert.equal(manualRes.ok, true);

    const png1x1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==';
    const analyzeRes = await fetch(`${BASE}/api/student/S01/mistakes/analyze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageBase64: png1x1,
        rawText: '已知函数 f(x) = e^x - a x 在 R 上有两个不同的零点，求实数 a 的取值范围。',
        studentCause: '不知道怎么求相切临界点',
      }),
    });
    const analyzeJson = await analyzeRes.json();
    assert.equal(analyzeRes.status, 200, `Mistake analyze failed: ${JSON.stringify(analyzeJson)}`);
    const m = analyzeJson.mistake;
    uploadedImageRel = m.source_image || '';
    const dbMediaRes = await fetch(`${BASE}${m.source_image}`);
    assert.equal(dbMediaRes.status, 200);
    const mediaBuf = Buffer.from(await dbMediaRes.arrayBuffer());
    assert.deepEqual([...mediaBuf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

    const statusRes = await (await fetch(`${BASE}/api/student/S01/mistakes/${m.id}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mastery_status: 'mastered' }),
    })).json();
    assert.equal(statusRes.mistake.mastery_status, 'mastered');

    const askRes = await (await fetch(`${BASE}/api/student/S01/mistakes/${m.id}/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '为什么临界切点恰好是 x=1？' }),
    })).json();
    assert.equal(askRes.ok, true);
    assert.equal(askRes.mistake.chats.length, 2);

    // 8. Teacher convert mistake to knowledge point
    const toKpRes = await (await fetch(`${BASE}/api/teacher/mistakes/${m.id}/to-knowledge`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-teacher-pin': '8888' },
      body: JSON.stringify({ chapter: '错题沉淀', shared: true }),
    })).json();
    assert.equal(toKpRes.ok, true);
    assert.ok(toKpRes.knowledgeId > 0);

    // 9. Teacher Mistake Summary stats + AI Summary generation + auth guard
    const unauth = await fetch(`${BASE}/api/teacher/mistake-summary/${studentId}`);
    assert.equal(unauth.status, 401);

    const sumStats = await (await fetch(`${BASE}/api/teacher/mistake-summary/${studentId}?days=30&subject=all`, {
      headers: { 'x-teacher-pin': '8888' },
    })).json();
    assert.equal(sumStats.ok, true);
    assert.equal(sumStats.stats.total, 2);
    assert.equal(sumStats.stats.masteredCount, 1);

    const sumGen = await fetch(`${BASE}/api/teacher/mistake-summary/${studentId}/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-teacher-pin': '8888' },
      body: JSON.stringify({ days: 30, subject: 'all' }),
    });
    const sumGenJson = await sumGen.json();
    assert.equal(sumGen.status, 200, `AI mistake summary failed: ${JSON.stringify(sumGenJson)}`);
    assert.ok(sumGenJson.summary.summary_markdown.length > 10);
    console.log('AI mistake summary ok via model:', sumGenJson.usedModel);

    // 10. Student bundle structure check
    const bundleRes = await (await fetch(`${BASE}/api/student/S01/bundle`)).json();
    assert.equal(bundleRes.ok, true);
    assert.equal(bundleRes.knowledgePoints.length, 3);
    assert.equal(bundleRes.mistakes.length, 2);
    assert.equal(bundleRes.mistakeSummaries.length, 1);
    assert.equal(bundleRes.mistakeStats.total, 2);

    // 11. Backup v4 & Restore check
    const backupRes = await (await fetch(`${BASE}/api/teacher/backup`, {
      headers: { 'x-teacher-pin': '8888' },
    })).json();
    assert.equal(backupRes.backup.version, 4);
    assert.equal(backupRes.backup.knowledge_points.length, 3);
    assert.equal(backupRes.backup.mistake_summaries.length, 1);

    const restoreRes = await (await fetch(`${BASE}/api/teacher/restore`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-teacher-pin': '8888' },
      body: JSON.stringify({ backup: backupRes.backup }),
    })).json();
    assert.equal(restoreRes.ok, true);

    console.log('ALL 3-PILLAR SMOKE TESTS (INCLUDING LIVE GEMINI AI) PASSED!');
  } finally {
    child.kill();
    await new Promise((r) => setTimeout(r, 400));
    for (const p of [TEMP_DB, `${TEMP_DB}-wal`, `${TEMP_DB}-shm`]) {
      if (fs.existsSync(p)) {
        try { fs.unlinkSync(p); } catch {}
      }
    }
    if (uploadedImageRel && uploadedImageRel.startsWith('/uploads/')) {
      const upFile = path.join(rootDir, 'data', 'uploads', path.basename(uploadedImageRel));
      if (fs.existsSync(upFile)) {
        try { fs.unlinkSync(upFile); } catch {}
      }
    }
    if (stderr.trim()) {
      console.log('[Server stderr]', stderr.trim());
    }
  }
}

run().catch((err) => {
  console.error('SMOKE TEST FAILED:', err);
  process.exit(1);
});
