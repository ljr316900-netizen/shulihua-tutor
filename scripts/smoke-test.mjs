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

    // 2. PNG icon signature verification
    const iconRes = await fetch(`${BASE}/icons/icon-192.png`);
    assert.equal(iconRes.status, 200);
    const buf = Buffer.from(await iconRes.arrayBuffer());
    assert.deepEqual([...buf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'Invalid PNG magic header');

    // 3. Health check, System info + QR code + Cloud reverse proxy domain detection
    const healthRes = await (await fetch(`${BASE}/api/health`)).json();
    assert.equal(healthRes.ok, true);
    assert.equal(healthRes.status, 'healthy');
    assert.equal(healthRes.storageMode, 'local');

    const sysRes = await (await fetch(`${BASE}/api/system-info`)).json();
    assert.equal(sysRes.ok, true);
    assert.ok(sysRes.qrDataUrl.startsWith('data:image/png;base64,'), 'QR data URL missing');

    const cloudSysRes = await (await fetch(`${BASE}/api/system-info`, {
      headers: {
        'x-forwarded-host': 'tutor.example.com',
        'x-forwarded-proto': 'https',
      },
    })).json();
    assert.equal(cloudSysRes.primaryUrl, 'https://tutor.example.com', 'Expected HTTPS cloud domain QR URL');

    // 4. Student bundle S01 (in isolated temp DB seeded with 3 students, 9 problems, 15 cards)
    const bundleRes = await (await fetch(`${BASE}/api/student/S01/bundle`)).json();
    assert.equal(bundleRes.ok, true);
    assert.equal(bundleRes.problems.length, 9, 'Expected 9 seeded problems');
    assert.equal(bundleRes.cards.length, 15, 'Expected 15 seeded cards');

    // 5. Configure Gemini API Key on isolated temp DB & run AI connection test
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

    // 6. Real Multimodal AI Mistake Analysis (image + high school math question)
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
    assert.equal(analyzeJson.ok, true);
    const m = analyzeJson.mistake;
    uploadedImageRel = m.source_image || '';
    assert.ok(m.transcribed_stem.length > 5, 'transcribed_stem missing');
    assert.ok(m.key_points.length > 5, 'key_points missing');
    assert.ok(m.method_summary.length > 5, 'method_summary missing');
    assert.ok(m.detailed_solution.length > 10, 'detailed_solution missing');
    assert.ok(m.variant1?.stem && m.variant1?.answer && m.variant1?.solution, 'variant1 incomplete');
    assert.ok(m.variant2?.stem && m.variant2?.answer && m.variant2?.solution, 'variant2 incomplete');
    assert.ok(m.source_image.startsWith('/uploads/'), 'Expected /uploads/ path for source_image');
    const dbMediaRes = await fetch(`${BASE}${m.source_image}`);
    assert.equal(dbMediaRes.status, 200, 'Expected DB-backed /uploads/ media file to return 200');
    const mediaBuf = Buffer.from(await dbMediaRes.arrayBuffer());
    assert.deepEqual([...mediaBuf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47], 'DB media PNG header mismatch');
    console.log('AI mistake analysis + DB media persistence ok:', m.title, '| model:', analyzeJson.usedModel);

    // 7. Variant checkoff -> mastery_status becomes 'mastered' after both
    await fetch(`${BASE}/api/student/S01/mistakes/${m.id}/variant-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ variantIndex: 1, status: 'mastered' }),
    });
    const v2Res = await (await fetch(`${BASE}/api/student/S01/mistakes/${m.id}/variant-status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ variantIndex: 2, status: 'mastered' }),
    })).json();
    assert.equal(v2Res.mistake.mastery_status, 'mastered');

    // 8. Follow-up question to AI tutor
    const askRes = await fetch(`${BASE}/api/student/S01/mistakes/${m.id}/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '为什么切点恰好是 x=1？' }),
    });
    const askJson = await askRes.json();
    assert.equal(askRes.status, 200, `Follow-up ask failed: ${JSON.stringify(askJson)}`);
    assert.ok(askJson.reply.length > 5, 'Follow-up reply empty');
    assert.equal(askJson.mistake.chats.length, 2, 'Expected 2 chat messages stored');

    // 9. Teacher promote mistake to public problems bank
    const promoRes = await fetch(`${BASE}/api/teacher/mistakes/${m.id}/promote`, {
      method: 'POST',
      headers: { 'x-teacher-pin': '8888' },
    });
    const promoJson = await promoRes.json();
    assert.equal(promoRes.status, 200);
    assert.ok(promoJson.problemId > 9, 'Expected newly promoted problem id');

    // 10. Teacher overview & report (with auth check)
    const unauth = await fetch(`${BASE}/api/teacher/report/1`);
    assert.equal(unauth.status, 401);
    const reportJson = await (await fetch(`${BASE}/api/teacher/report/1?days=7`, {
      headers: { 'x-teacher-pin': '8888' },
    })).json();
    assert.equal(reportJson.ok, true);
    assert.equal(reportJson.summary.aiMistakeCount, 1);

    console.log('ALL SMOKE TESTS (INCLUDING LIVE GEMINI MULTIMODAL AI) PASSED!');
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
