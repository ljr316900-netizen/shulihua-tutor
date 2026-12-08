import { escapeHtml, formatRichText, renderMath, subjectBadge } from './math-render.js';

const SUBJECT_FILTERS = [
  { id: 'all', label: '全部学科' },
  { id: 'math', label: '数学' },
  { id: 'physics', label: '物理' },
  { id: 'chemistry', label: '化学' },
];

const STATUS_META = {
  learning: { label: '待攻克', badge: 'badge-danger' },
  reviewing: { label: '复习中', badge: 'badge-warn' },
  mastered: { label: '已掌握', badge: 'badge-success' },
};

const ERROR_CAUSES = [
  '审题漏隐含条件',
  '模型未识别',
  '公式前提用错',
  '计算与符号失误',
  '概念混淆',
  '规范表述扣分',
];

export async function compressImageFile(file, maxDim = 1280) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = reject;
      img.src = reader.result;
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function statusBadge(status) {
  const m = STATUS_META[status] || STATUS_META.learning;
  return `<span class="badge ${m.badge}">${m.label}</span>`;
}

function groupKnowledgeByChapter(points) {
  const groups = new Map();
  for (const kp of points) {
    const key = `${kp.subject}::${kp.chapter || '核心专题'}`;
    if (!groups.has(key)) {
      groups.set(key, {
        subject: kp.subject,
        chapter: kp.chapter || '核心专题',
        items: [],
      });
    }
    groups.get(key).items.push(kp);
  }
  return Array.from(groups.values());
}

export function renderStudentShell(appRoot, ctx) {
  const { bundle, activeTab, setTab, onLogout } = ctx;
  const student = bundle.student;
  const unmasteredCount = (bundle.mistakes || []).filter((m) => m.mastery_status !== 'mastered').length;

  appRoot.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <img src="/icons/icon-192.png" alt="Logo" />
          <div>
            <div class="brand-title">${escapeHtml(bundle.studioName)}</div>
            <div class="brand-sub">${escapeHtml(student.name)} · ${escapeHtml(student.code)} · ${escapeHtml(student.grade || '')}</div>
          </div>
        </div>
        <div class="topbar-actions">
          <span class="pill-status ${ctx.isOffline ? 'offline' : ''}">
            ${ctx.isOffline ? '离线缓存' : '已同步'}
          </span>
          <button class="btn btn-sm btn-ghost" id="btn-student-refresh">↻</button>
          <button class="btn btn-sm btn-ghost" id="btn-student-logout">切换</button>
        </div>
      </div>
    </header>

    <main class="main-wrap" id="student-main"></main>

    <nav class="bottom-nav">
      <button class="nav-item ${activeTab === 'knowledge' ? 'active' : ''}" data-tab="knowledge">
        <span class="nav-icon">📚</span>
        <span>考点整理</span>
      </button>
      <button class="nav-item ${activeTab === 'mistakes' ? 'active' : ''}" data-tab="mistakes">
        <span class="nav-icon">📸</span>
        <span>错题本${unmasteredCount ? `(${unmasteredCount})` : ''}</span>
      </button>
      <button class="nav-item ${activeTab === 'summary' ? 'active' : ''}" data-tab="summary">
        <span class="nav-icon">📊</span>
        <span>错题总结</span>
      </button>
    </nav>
  `;

  appRoot.querySelector('#btn-student-logout').addEventListener('click', onLogout);
  appRoot.querySelector('#btn-student-refresh').addEventListener('click', () => ctx.reloadBundle().catch((e) => ctx.toast(e.message, 'error')));
  appRoot.querySelectorAll('.bottom-nav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
  });

  const main = appRoot.querySelector('#student-main');
  if (activeTab === 'mistakes') {
    renderMistakesView(main, ctx);
  } else if (activeTab === 'summary') {
    renderSummaryView(main, ctx);
  } else {
    renderKnowledgeView(main, ctx);
  }
}

/* ==================== 1. 考点整理 ==================== */
function renderKnowledgeView(main, ctx) {
  const { bundle } = ctx;
  const allPoints = bundle.knowledgePoints || [];
  const allMistakes = bundle.mistakes || [];

  let subjectFilter = 'all';
  let searchQuery = '';

  main.innerHTML = `
    <div class="page-head">
      <div>
        <h2 class="page-title">📚 考点整理</h2>
        <p class="page-sub">共 ${allPoints.length} 条老师整理的专题考点，按学科与章节清晰归档</p>
      </div>
    </div>

    ${bundle.student.teacher_note ? `
      <div class="focus-box" style="margin-top:0;margin-bottom:14px;">
        <strong>📌 老师叮嘱：</strong>${escapeHtml(bundle.student.teacher_note)}
      </div>
    ` : ''}

    <div class="filter-bar">
      <div class="filter-pills" id="kp-subj-pills">
        ${SUBJECT_FILTERS.map((f) => `<button class="filter-pill ${f.id === subjectFilter ? 'active' : ''}" data-subj="${f.id}">${f.label}</button>`).join('')}
      </div>
      <input type="text" id="kp-search" placeholder="搜索章节、考点名称或公式关键词..." style="flex:1;min-width:180px;" />
    </div>

    <div id="kp-list-root"></div>
  `;

  const listRoot = main.querySelector('#kp-list-root');

  const drawList = () => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allPoints.filter((kp) => {
      if (subjectFilter !== 'all' && kp.subject !== subjectFilter) return false;
      if (!q) return true;
      const blob = `${kp.chapter} ${kp.title} ${kp.core_notes} ${kp.methods} ${kp.pitfalls}`.toLowerCase();
      return blob.includes(q);
    });

    if (!filtered.length) {
      listRoot.innerHTML = `
        <div class="empty-state">
          <div style="font-size:28px;margin-bottom:6px;">📘</div>
          <div style="font-weight:700;margin-bottom:4px;">暂无匹配的考点</div>
          <div style="font-size:13px;">${allPoints.length ? '试试换个筛选条件或搜索词' : '老师整理并导入资料后，考点会按章节自动出现在这里'}</div>
        </div>
      `;
      return;
    }

    const groups = groupKnowledgeByChapter(filtered);
    listRoot.innerHTML = groups.map((g, idx) => `
      <details class="chapter-group" ${idx < 3 || q ? 'open' : ''}>
        <summary class="chapter-header">
          <span style="display:flex;align-items:center;gap:8px;">
            ${subjectBadge(g.subject)}
            <span>${escapeHtml(g.chapter)}</span>
          </span>
          <span class="badge badge-neutral">${g.items.length} 条考点</span>
        </summary>
        <div class="chapter-body">
          ${g.items.map((kp) => {
            const relatedMistakes = allMistakes.filter(
              (m) => m.subject === kp.subject && (m.key_points.includes(kp.title.slice(0, 6)) || kp.title.includes(m.key_points.slice(0, 5)))
            ).length;
            return `
              <div class="kp-card">
                <div class="kp-head">
                  <div>
                    <div class="kp-title">${escapeHtml(kp.title)}</div>
                    <div style="margin-top:4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <span class="stars">${'★'.repeat(Math.max(1, Math.min(5, Number(kp.importance || 3))))}</span>
                      ${kp.student_id > 0 ? '<span class="badge badge-warn">专属强化</span>' : ''}
                      ${kp.source_tag ? `<span class="badge badge-neutral">${escapeHtml(kp.source_tag)}</span>` : ''}
                      ${relatedMistakes > 0 ? `<span class="badge badge-danger">关联错题 ${relatedMistakes} 道</span>` : ''}
                    </div>
                  </div>
                </div>
                <div class="kp-section-grid">
                  <div class="kp-block">
                    <div class="kp-block-label">📖 核心考点与结论</div>
                    <div>${formatRichText(kp.core_notes)}</div>
                  </div>
                  ${kp.methods ? `
                    <div class="kp-block methods">
                      <div class="kp-block-label">🧭 破题思路与方法</div>
                      <div>${formatRichText(kp.methods)}</div>
                    </div>
                  ` : ''}
                  ${kp.pitfalls ? `
                    <div class="kp-block pitfalls">
                      <div class="kp-block-label">⚠️ 易错避坑提醒</div>
                      <div>${formatRichText(kp.pitfalls)}</div>
                    </div>
                  ` : ''}
                  ${kp.example_qa ? `
                    <details class="hint-box" style="margin-top:0;">
                      <summary class="hint-trigger" style="list-style:none;font-size:13px;">
                        <span>💡 展开典型例题与要点</span>
                        <span>▾</span>
                      </summary>
                      <div class="hint-body">${formatRichText(kp.example_qa)}</div>
                    </details>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </details>
    `).join('');

    renderMath(listRoot);
  };

  main.querySelectorAll('#kp-subj-pills .filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      subjectFilter = btn.dataset.subj;
      main.querySelectorAll('#kp-subj-pills .filter-pill').forEach((b) => b.classList.toggle('active', b === btn));
      drawList();
    });
  });

  main.querySelector('#kp-search').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    drawList();
  });

  drawList();
}

/* ==================== 2. 错题本 ==================== */
function renderMistakesView(main, ctx) {
  const { bundle, activeMistakeId, setActiveMistakeId } = ctx;
  const allMistakes = bundle.mistakes || [];

  if (activeMistakeId) {
    const selected = allMistakes.find((m) => m.id === activeMistakeId);
    if (selected) {
      renderMistakeDetail(main, ctx, selected);
      return;
    }
  }

  let subjectFilter = 'all';
  let statusFilter = 'all';
  let searchQuery = '';

  main.innerHTML = `
    <div class="page-head">
      <div>
        <h2 class="page-title">📸 错题本</h2>
        <p class="page-sub">拍题 AI 拆解或手动存档，支持标注错因与追问</p>
      </div>
      <button class="btn btn-primary" id="btn-new-mistake">+ 录新错题</button>
    </div>

    <div class="filter-bar">
      <div class="filter-pills" id="mk-subj-pills">
        ${SUBJECT_FILTERS.map((f) => `<button class="filter-pill ${f.id === subjectFilter ? 'active' : ''}" data-subj="${f.id}">${f.label}</button>`).join('')}
      </div>
      <div class="filter-pills" id="mk-status-pills">
        <button class="filter-pill active" data-st="all">全部状态</button>
        <button class="filter-pill" data-st="learning">待攻克</button>
        <button class="filter-pill" data-st="reviewing">复习中</button>
        <button class="filter-pill" data-st="mastered">已掌握</button>
      </div>
      <input type="text" id="mk-search" placeholder="搜索错题标题、考点或错因..." style="flex:1;min-width:170px;" />
    </div>

    <div id="mk-list-root"></div>
  `;

  main.querySelector('#btn-new-mistake').addEventListener('click', () => openAddMistakeModal(ctx));

  const listRoot = main.querySelector('#mk-list-root');

  const drawList = () => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allMistakes.filter((m) => {
      if (subjectFilter !== 'all' && m.subject !== subjectFilter) return false;
      if (statusFilter !== 'all') {
        const st = m.mastery_status || 'learning';
        if (st !== statusFilter) return false;
      }
      if (!q) return true;
      const blob = `${m.title} ${m.key_points} ${m.student_cause} ${m.transcribed_stem}`.toLowerCase();
      return blob.includes(q);
    });

    if (!filtered.length) {
      listRoot.innerHTML = `
        <div class="empty-state">
          <div style="font-size:28px;margin-bottom:6px;">📸</div>
          <div style="font-weight:700;margin-bottom:4px;">当前条件下暂无错题</div>
          <div style="font-size:13px;">点击右上角「+ 录新错题」拍照或输入题目即可保存</div>
        </div>
      `;
      return;
    }

    listRoot.innerHTML = filtered.map((m) => `
      <div class="mistake-item" data-mid="${m.id}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            ${subjectBadge(m.subject)}
            ${statusBadge(m.mastery_status)}
            ${m.source_image ? '<span class="badge badge-neutral">📷 有原图</span>' : ''}
            ${m.teacher_comment ? '<span class="badge badge-warn">✍️ 师评</span>' : ''}
          </div>
          <span style="font-size:12px;color:var(--ink-light);">${escapeHtml((m.created_at || '').slice(0, 10))}</span>
        </div>
        <div style="font-weight:700;font-size:15px;margin-top:8px;">${escapeHtml(m.title)}</div>
        <div style="font-size:12.5px;color:var(--ink-muted);margin-top:4px;">
          考点：${escapeHtml(m.key_points || '未标')}${m.student_cause ? ` · 错因：${escapeHtml(m.student_cause)}` : ''}
        </div>
      </div>
    `).join('');

    listRoot.querySelectorAll('[data-mid]').forEach((el) => {
      el.addEventListener('click', () => setActiveMistakeId(Number(el.dataset.mid)));
    });
  };

  main.querySelectorAll('#mk-subj-pills .filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      subjectFilter = btn.dataset.subj;
      main.querySelectorAll('#mk-subj-pills .filter-pill').forEach((b) => b.classList.toggle('active', b === btn));
      drawList();
    });
  });

  main.querySelectorAll('#mk-status-pills .filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      statusFilter = btn.dataset.st;
      main.querySelectorAll('#mk-status-pills .filter-pill').forEach((b) => b.classList.toggle('active', b === btn));
      drawList();
    });
  });

  main.querySelector('#mk-search').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    drawList();
  });

  drawList();
}

function openAddMistakeModal(ctx) {
  const { bundle, api, openModal, toast, updateBundle } = ctx;
  const student = bundle.student;
  let imageBase64 = '';
  let mode = 'ai'; // 'ai' | 'manual'
  let selectedCauses = [];

  openModal(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <h3 style="margin:0;">📸 录入新错题</h3>
      <button class="btn btn-sm btn-outline" id="m-close">关闭</button>
    </div>

    <div class="filter-pills" style="margin-bottom:12px;">
      <button class="filter-pill active" id="mode-ai">✨ AI 拍题解析</button>
      <button class="filter-pill" id="mode-manual">📝 快速手动存档</button>
    </div>

    <div class="field">
      <label>上传错题照片（可选，手机拍题自动压缩上传）</label>
      <input type="file" id="m-file" accept="image/*" />
      <div id="m-img-preview"></div>
    </div>

    <div id="manual-extra" style="display:none;">
      <div class="grid-2">
        <div class="field">
          <label>学科</label>
          <select id="m-subject">
            <option value="math">数学</option>
            <option value="physics">物理</option>
            <option value="chemistry">化学</option>
          </select>
        </div>
        <div class="field">
          <label>错题标题</label>
          <input type="text" id="m-title" placeholder="例如：导数零点相切临界" />
        </div>
      </div>
    </div>

    <div class="field">
      <label>题目文字 / 补充描述（拍照不清晰时可补充）</label>
      <textarea id="m-raw-text" placeholder="可粘贴题目文字，或只传照片由 AI 识别..."></textarea>
    </div>

    <div class="field">
      <label>卡壳原因标签（点击可多选，也可在下方手写补充）</label>
      <div class="chip-group" id="m-cause-chips">
        ${ERROR_CAUSES.map((c) => `<button type="button" class="chip" data-c="${c}">${c}</button>`).join('')}
      </div>
      <input type="text" id="m-cause-input" style="margin-top:8px;" placeholder="例如：没看出定义域 x>0 / 漏了摩擦力反向" />
    </div>

    <div id="manual-fields" style="display:none;">
      <div class="field">
        <label>涉及考点</label>
        <input type="text" id="m-kp" placeholder="例如：均值不等式取等条件" />
      </div>
      <div class="field">
        <label>解题思路 / 正确答案（可选）</label>
        <textarea id="m-sol" placeholder="记录老师讲过的关键步骤或答案..."></textarea>
      </div>
      <div class="field">
        <label>易错避坑提醒（可选）</label>
        <input type="text" id="m-pit" placeholder="下次遇到同类题提醒自己注意什么" />
      </div>
    </div>

    <div id="m-loading" style="display:none;margin-bottom:10px;" class="ai-loading-pulse">
      🤖 AI 正在读题并提炼考点与变式题（约 5–15 秒）...
    </div>

    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;margin-top:12px;">
      <span id="m-quota" style="font-size:12px;color:var(--ink-light);">今日剩余 AI 解析：${bundle.dailyAiRemaining}/${bundle.dailyAiLimit} 次</span>
      <button class="btn btn-primary" id="m-submit">✨ 开始 AI 解析并保存</button>
    </div>
  `, (panel) => {
    const syncModeUi = () => {
      panel.querySelector('#mode-ai').classList.toggle('active', mode === 'ai');
      panel.querySelector('#mode-manual').classList.toggle('active', mode === 'manual');
      panel.querySelector('#manual-extra').style.display = mode === 'manual' ? 'block' : 'none';
      panel.querySelector('#manual-fields').style.display = mode === 'manual' ? 'block' : 'none';
      panel.querySelector('#m-quota').style.visibility = mode === 'ai' ? 'visible' : 'hidden';
      panel.querySelector('#m-submit').textContent = mode === 'ai' ? '✨ 开始 AI 解析并保存' : '💾 直接保存到错题本';
    };

    panel.querySelector('#m-close').addEventListener('click', () => openModal(null));
    panel.querySelector('#mode-ai').addEventListener('click', () => { mode = 'ai'; syncModeUi(); });
    panel.querySelector('#mode-manual').addEventListener('click', () => { mode = 'manual'; syncModeUi(); });

    panel.querySelectorAll('#m-cause-chips .chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const val = chip.dataset.c;
        chip.classList.toggle('selected');
        if (selectedCauses.includes(val)) selectedCauses = selectedCauses.filter((x) => x !== val);
        else selectedCauses.push(val);
      });
    });

    panel.querySelector('#m-file').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        imageBase64 = await compressImageFile(f);
        panel.querySelector('#m-img-preview').innerHTML = `<img src="${imageBase64}" class="img-preview" alt="错题预览" />`;
      } catch {
        toast('图片读取失败，请重试', 'error');
      }
    });

    panel.querySelector('#m-submit').addEventListener('click', async () => {
      const rawText = panel.querySelector('#m-raw-text').value.trim();
      const customCause = panel.querySelector('#m-cause-input').value.trim();
      const studentCause = [...selectedCauses, customCause].filter(Boolean).join('；');
      if (!imageBase64 && !rawText) {
        return toast('请先上传错题图片或输入题目文字', 'error');
      }

      const btn = panel.querySelector('#m-submit');
      btn.disabled = true;
      if (mode === 'ai') panel.querySelector('#m-loading').style.display = 'block';

      try {
        if (mode === 'ai') {
          const res = await api(`/api/student/${encodeURIComponent(student.code)}/mistakes/analyze`, {
            method: 'POST',
            body: { imageBase64, rawText, studentCause },
          });
          openModal(null);
          toast(`AI 解析完成（${res.usedModel}）！`, 'success');
          updateBundle(res.bundle, res.mistake.id);
        } else {
          const res = await api(`/api/student/${encodeURIComponent(student.code)}/mistakes/manual`, {
            method: 'POST',
            body: {
              subject: panel.querySelector('#m-subject').value,
              title: panel.querySelector('#m-title').value.trim(),
              imageBase64,
              rawText,
              studentCause,
              key_points: panel.querySelector('#m-kp').value.trim(),
              detailed_solution: panel.querySelector('#m-sol').value.trim(),
              pitfall_warning: panel.querySelector('#m-pit').value.trim(),
            },
          });
          openModal(null);
          toast('已保存到错题本！', 'success');
          updateBundle(res.bundle, res.mistake.id);
        }
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        panel.querySelector('#m-loading').style.display = 'none';
      }
    });
  });
}

function renderMistakeDetail(main, ctx, m) {
  const { bundle, api, toast, updateBundle, setActiveMistakeId } = ctx;
  const student = bundle.student;
  const hasVariants = Boolean(m.variant1?.stem || m.variant2?.stem);

  main.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px;">
      <button class="btn btn-sm btn-outline" id="btn-back-list">← 返回错题本</button>
      <button class="btn btn-sm btn-outline" id="btn-del-mistake" style="color:var(--danger);border-color:#fecdd3;">🗑️ 删除</button>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
          ${subjectBadge(m.subject)}
          ${statusBadge(m.mastery_status)}
          <span style="font-size:12px;color:var(--ink-light);">${escapeHtml(m.created_at || '')}</span>
        </div>
        <div class="action-row">
          <button class="btn btn-sm ${m.mastery_status === 'learning' ? 'btn-danger' : 'btn-outline'}" data-setst="learning">待攻克</button>
          <button class="btn btn-sm ${m.mastery_status === 'reviewing' ? 'btn-warn' : 'btn-outline'}" data-setst="reviewing">复习中</button>
          <button class="btn btn-sm ${m.mastery_status === 'mastered' ? 'btn-success' : 'btn-outline'}" data-setst="mastered">已掌握</button>
        </div>
      </div>

      <h2 style="margin:10px 0 8px;font-size:18px;">${escapeHtml(m.title)}</h2>

      <div style="font-size:13px;color:var(--ink-muted);margin-bottom:10px;">
        <strong>考点标签：</strong>${escapeHtml(m.key_points || '未标注')}
        ${m.student_cause ? ` ｜ <strong>卡壳错因：</strong>${escapeHtml(m.student_cause)}` : ''}
      </div>

      ${m.teacher_comment ? `
        <div class="feedback-alert" style="margin-bottom:12px;">
          <strong>👩‍🏫 老师批注：</strong>${escapeHtml(m.teacher_comment)}
        </div>
      ` : ''}

      ${m.source_image ? `<img src="${escapeHtml(m.source_image)}" class="img-preview" alt="错题原图" style="margin-bottom:12px;" />` : ''}

      <div class="stem-box">${formatRichText(m.transcribed_stem)}</div>

      ${m.method_summary ? `
        <div class="ai-method-box">
          <strong>🧭 核心破题方法：</strong><br />
          ${formatRichText(m.method_summary)}
        </div>
      ` : ''}

      ${m.detailed_solution ? `
        <div class="card-soft" style="margin-top:12px;">
          <div style="font-weight:700;margin-bottom:6px;">📝 规范解析</div>
          <div style="font-size:14px;line-height:1.75;">${formatRichText(m.detailed_solution)}</div>
        </div>
      ` : ''}

      ${m.pitfall_warning ? `
        <div class="pitfall-alert">
          <strong>⚠️ 避坑提醒：</strong>${formatRichText(m.pitfall_warning)}
        </div>
      ` : ''}
    </div>

    ${hasVariants ? `
      <div class="card">
        <h3 style="margin:0 0 8px;font-size:15.5px;">🎯 同类举一反三巩固</h3>
        ${[1, 2].map((idx) => {
          const v = idx === 1 ? m.variant1 : m.variant2;
          const st = idx === 1 ? m.variant1_status : m.variant2_status;
          if (!v?.stem) return '';
          return `
            <div class="variant-card">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;">
                <strong>变式 ${idx}：${escapeHtml(v.title || '同类巩固')}</strong>
                <span class="badge ${st === 'mastered' ? 'badge-success' : 'badge-neutral'}">${st === 'mastered' ? '已过关' : '待练习'}</span>
              </div>
              <div style="font-size:14px;">${formatRichText(v.stem)}</div>
              <details class="hint-box">
                <summary class="hint-trigger" style="list-style:none;font-size:13px;"><span>查看提示与答案解析</span><span>▾</span></summary>
                <div class="hint-body">
                  ${v.hint ? `<div><strong>思路提示：</strong>${formatRichText(v.hint)}</div>` : ''}
                  ${v.answer ? `<div style="margin-top:6px;"><strong>答案：</strong>${formatRichText(v.answer)}</div>` : ''}
                  ${v.solution ? `<div style="margin-top:6px;"><strong>解析：</strong>${formatRichText(v.solution)}</div>` : ''}
                </div>
              </details>
              <div class="action-row" style="margin-top:10px;">
                <button class="btn btn-sm btn-success" data-vidx="${idx}" data-vst="mastered">✓ 练会了</button>
                <button class="btn btn-sm btn-outline" data-vidx="${idx}" data-vst="retry">还需再练</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    ` : ''}

    <div class="card">
      <h3 style="margin:0 0 8px;font-size:15.5px;">💬 还有哪里没听懂？向 AI 助教追问</h3>
      <div class="chat-stream" id="chat-stream">
        ${(m.chats || []).length
          ? m.chats.map((c) => `<div class="chat-bubble ${c.role === 'user' ? 'user' : 'assistant'}">${formatRichText(c.content)}</div>`).join('')
          : '<div style="font-size:13px;color:var(--ink-light);">可以直接问：例如“第二步为什么能消掉这一项？”</div>'}
      </div>
      <div style="display:flex;gap:8px;margin-top:10px;">
        <input type="text" id="ask-input" placeholder="输入你的追问..." />
        <button class="btn btn-primary" id="btn-ask" style="white-space:nowrap;">发送</button>
      </div>
    </div>
  `;

  renderMath(main);

  main.querySelector('#btn-back-list').addEventListener('click', () => setActiveMistakeId(null));

  main.querySelector('#btn-del-mistake').addEventListener('click', async () => {
    if (!confirm('确定删除这道错题记录吗？')) return;
    try {
      const res = await api(`/api/student/${encodeURIComponent(student.code)}/mistakes/${m.id}`, { method: 'DELETE' });
      toast('已删除', 'info');
      setActiveMistakeId(null);
      updateBundle(res.bundle);
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  main.querySelectorAll('[data-setst]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const res = await api(`/api/student/${encodeURIComponent(student.code)}/mistakes/${m.id}/status`, {
          method: 'POST',
          body: { mastery_status: btn.dataset.setst },
        });
        toast('掌握状态已更新', 'success');
        updateBundle(res.bundle, m.id);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  main.querySelectorAll('[data-vidx]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        const res = await api(`/api/student/${encodeURIComponent(student.code)}/mistakes/${m.id}/variant-status`, {
          method: 'POST',
          body: { variantIndex: Number(btn.dataset.vidx), status: btn.dataset.vst },
        });
        toast('练习状态已保存', 'success');
        updateBundle(res.bundle, m.id);
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  const doAsk = async () => {
    const input = main.querySelector('#ask-input');
    const q = input.value.trim();
    if (!q) return;
    const btn = main.querySelector('#btn-ask');
    btn.disabled = true;
    btn.textContent = '思考中...';
    try {
      const res = await api(`/api/student/${encodeURIComponent(student.code)}/mistakes/${m.id}/ask`, {
        method: 'POST',
        body: { question: q },
      });
      input.value = '';
      updateBundle(res.bundle, m.id);
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
      btn.textContent = '发送';
    }
  };

  main.querySelector('#btn-ask').addEventListener('click', doAsk);
  main.querySelector('#ask-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doAsk();
  });
}

/* ==================== 3. 错题总结 ==================== */
function renderSummaryView(main, ctx) {
  const { bundle, api, toast, updateBundle } = ctx;
  const stats = bundle.mistakeStats || {
    total: 0,
    learningCount: 0,
    reviewingCount: 0,
    masteredCount: 0,
    bySubject: { math: 0, physics: 0, chemistry: 0 },
    topCauses: [],
    topKeyPoints: [],
  };
  const summaries = bundle.mistakeSummaries || [];
  const student = bundle.student;

  const totalSubj = Math.max(1, (stats.bySubject.math || 0) + (stats.bySubject.physics || 0) + (stats.bySubject.chemistry || 0));

  main.innerHTML = `
    <div class="page-head">
      <div>
        <h2 class="page-title">📊 错题总结</h2>
        <p class="page-sub">自动统计错因规律与薄弱考点，一键生成阶段复盘建议</p>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-num" style="color:var(--primary);">${stats.total}</div>
        <div class="kpi-label">累计错题</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-num" style="color:var(--danger);">${stats.learningCount + stats.reviewingCount}</div>
        <div class="kpi-label">待攻克 / 复习中</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-num" style="color:var(--success);">${stats.masteredCount}</div>
        <div class="kpi-label">已掌握</div>
      </div>
    </div>

    <div class="grid-2" style="margin-bottom:14px;">
      <div class="card" style="margin-bottom:0;">
        <h3 style="margin:0 0 10px;font-size:15px;">📚 学科错题分布</h3>
        ${[
          { key: 'math', name: '数学', color: 'var(--math)' },
          { key: 'physics', name: '物理', color: 'var(--physics)' },
          { key: 'chemistry', name: '化学', color: 'var(--chemistry)' },
        ].map((s) => {
          const cnt = stats.bySubject[s.key] || 0;
          const pct = stats.total ? Math.round((cnt / totalSubj) * 100) : 0;
          return `
            <div style="margin-bottom:10px;">
              <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:4px;">
                <span>${s.name}</span>
                <strong>${cnt} 道 (${pct}%)</strong>
              </div>
              <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${s.color};"></div></div>
            </div>
          `;
        }).join('')}
      </div>

      <div class="card" style="margin-bottom:0;">
        <h3 style="margin:0 0 10px;font-size:15px;">🔎 高频错因与薄弱考点</h3>
        <div style="margin-bottom:10px;">
          <div style="font-size:12px;color:var(--ink-light);margin-bottom:5px;">常见卡壳错因</div>
          <div class="action-row">
            ${stats.topCauses.length
              ? stats.topCauses.map((c) => `<span class="badge badge-danger">${escapeHtml(c.name)} ×${c.count}</span>`).join('')
              : '<span style="font-size:12.5px;color:var(--ink-light);">录错题时勾选错因后自动汇总</span>'}
          </div>
        </div>
        <div>
          <div style="font-size:12px;color:var(--ink-light);margin-bottom:5px;">高频涉及考点</div>
          <div class="action-row">
            ${stats.topKeyPoints.length
              ? stats.topKeyPoints.map((k) => `<span class="badge badge-math">${escapeHtml(k.name)} ×${k.count}</span>`).join('')
              : '<span style="font-size:12.5px;color:var(--ink-light);">暂无考点分布数据</span>'}
          </div>
        </div>
      </div>
    </div>

    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div>
          <h3 style="margin:0;font-size:15.5px;">✨ AI 阶段错题总结报告</h3>
          <div style="font-size:12.5px;color:var(--ink-light);margin-top:2px;">按时间范围与学科汇总你的失分规律和复习建议</div>
        </div>
        <div class="action-row">
          <select id="sum-days" style="width:auto;">
            <option value="7">近 7 天</option>
            <option value="30" selected>近 30 天</option>
            <option value="0">全部时间</option>
          </select>
          <select id="sum-subj" style="width:auto;">
            <option value="all">数理化全科</option>
            <option value="math">仅数学</option>
            <option value="physics">仅物理</option>
            <option value="chemistry">仅化学</option>
          </select>
          <button class="btn btn-primary" id="btn-gen-summary">✨ 生成我的错题总结</button>
        </div>
      </div>
      <div id="sum-loading" style="display:none;margin-top:12px;" class="ai-loading-pulse">
        🤖 AI 正在统计你的错题规律并撰写复盘建议...
      </div>
    </div>

    <div id="sum-list-root">
      ${summaries.length ? summaries.map((s) => `
        <div class="summary-card">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
            <strong style="font-size:15.5px;">${escapeHtml(s.title)}</strong>
            <div class="action-row">
              <span class="badge badge-neutral">${s.created_by === 'teacher' ? '老师生成' : 'AI复盘'}</span>
              <span class="badge badge-neutral">覆盖 ${s.mistake_count} 题</span>
              <span style="font-size:12px;color:var(--ink-light);">${escapeHtml((s.created_at || '').slice(0, 16))}</span>
            </div>
          </div>
          ${(s.weakPoints || []).length ? `
            <div class="action-row" style="margin-top:8px;">
              ${s.weakPoints.map((w) => `<span class="badge badge-warn">${escapeHtml(w)}</span>`).join('')}
            </div>
          ` : ''}
          ${s.next_focus ? `
            <div class="focus-box">
              <strong>🎯 下次课优先攻克重点：</strong><br />
              ${formatRichText(s.next_focus)}
            </div>
          ` : ''}
          <div style="font-size:14px;line-height:1.75;margin-top:8px;">${formatRichText(s.summary_markdown)}</div>
        </div>
      `).join('') : `
        <div class="empty-state">
          <div style="font-size:26px;margin-bottom:6px;">📊</div>
          <div style="font-weight:700;margin-bottom:4px;">还没有阶段错题总结</div>
          <div style="font-size:13px;">先在「错题本」录几道错题，再点击上方「✨ 生成我的错题总结」</div>
        </div>
      `}
    </div>
  `;

  renderMath(main);

  main.querySelector('#btn-gen-summary').addEventListener('click', async () => {
    const btn = main.querySelector('#btn-gen-summary');
    const loading = main.querySelector('#sum-loading');
    btn.disabled = true;
    loading.style.display = 'block';
    try {
      const res = await api(`/api/student/${encodeURIComponent(student.code)}/mistake-summary/generate`, {
        method: 'POST',
        body: {
          days: Number(main.querySelector('#sum-days').value),
          subject: main.querySelector('#sum-subj').value,
        },
      });
      toast(`错题总结已生成（${res.usedModel}）！`, 'success');
      updateBundle(res.bundle);
    } catch (err) {
      toast(err.message, 'error');
      btn.disabled = false;
      loading.style.display = 'none';
    }
  });
}
