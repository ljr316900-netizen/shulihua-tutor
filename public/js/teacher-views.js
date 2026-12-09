import { escapeHtml, formatRichText, renderMath, subjectBadge } from './math-render.js';
import { compressImageFile } from './student-views.js';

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

export function renderTeacherShell(appRoot, ctx) {
  const { overview, activeTab, setTab, onLogout } = ctx;
  const kpCount = (overview.knowledgePoints || []).length;
  const mkCount = (overview.studentMistakes || []).length;

  appRoot.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <img src="/icons/icon-192.png" alt="Logo" />
          <div>
            <div class="brand-title">${escapeHtml(overview.studioName)} · 教师工作台</div>
            <div class="brand-sub">${overview.students.length} 名学生 · ${kpCount} 条考点 · ${mkCount} 道错题 · ${overview.storageMode === 'turso' ? '☁️ 云端 Turso' : '💾 本地 SQLite'}</div>
          </div>
        </div>
        <div class="topbar-actions">
          <button class="btn btn-sm btn-ghost" id="btn-teacher-refresh">↻ 刷新</button>
          <button class="btn btn-sm btn-ghost" id="btn-teacher-logout">退出</button>
        </div>
      </div>
    </header>

    <main class="main-wrap teacher-mode">
      <div class="teacher-tabs no-print">
        <button class="tab-pill ${activeTab === 'knowledge' ? 'active' : ''}" data-tt="knowledge">📚 考点整理</button>
        <button class="tab-pill ${activeTab === 'mistakes' ? 'active' : ''}" data-tt="mistakes">📸 错题本(${mkCount})</button>
        <button class="tab-pill ${activeTab === 'summary' ? 'active' : ''}" data-tt="summary">📊 错题总结</button>
        <button class="tab-pill ${activeTab === 'settings' ? 'active' : ''}" data-tt="settings">⚙️ 学生与设置</button>
      </div>
      <div id="teacher-main"></div>
    </main>
  `;

  appRoot.querySelector('#btn-teacher-logout').addEventListener('click', onLogout);
  appRoot.querySelector('#btn-teacher-refresh').addEventListener('click', () => ctx.reloadOverview());
  appRoot.querySelectorAll('[data-tt]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tt)));

  const main = appRoot.querySelector('#teacher-main');
  if (activeTab === 'mistakes') renderTeacherMistakes(main, ctx);
  else if (activeTab === 'summary') renderTeacherSummary(main, ctx);
  else if (activeTab === 'settings') renderTeacherSettings(main, ctx);
  else renderTeacherKnowledge(main, ctx);
}

/* ==================== 1. 考点整理（导入 + AI整合 + 管理） ==================== */
function renderTeacherKnowledge(main, ctx) {
  const { overview, api, toast, reloadOverview } = ctx;
  const points = overview.knowledgePoints || [];
  const students = overview.students || [];
  const studentMap = new Map(students.map((s) => [Number(s.id), s]));

  let scopeFilter = 'all';
  let subjectFilter = 'all';
  let searchQuery = '';

  main.innerHTML = `
    <div class="page-head">
      <div>
        <h2 class="page-title">📚 考点整理库</h2>
        <p class="page-sub">把家教资料发给 AI 助手后一键导入，或直接上传讲义/板书提炼考点</p>
      </div>
      <div class="action-row">
        <button class="btn btn-primary" id="btn-kp-import">📥 一键导入考点包</button>
        <button class="btn btn-outline" id="btn-kp-ai">✨ 上传资料 AI 整合</button>
        <button class="btn btn-secondary" id="btn-kp-add">+ 手动新增</button>
      </div>
    </div>

    <div class="filter-bar">
      <select id="kp-scope" style="width:auto;min-width:140px;">
        <option value="all">全部可见范围</option>
        <option value="0">仅全员通用考点</option>
        ${students.map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.code)}) 专属</option>`).join('')}
      </select>
      <div class="filter-pills" id="tkp-subj-pills">
        ${SUBJECT_FILTERS.map((f) => `<button class="filter-pill ${f.id === subjectFilter ? 'active' : ''}" data-subj="${f.id}">${f.label}</button>`).join('')}
      </div>
      <input type="text" id="tkp-search" placeholder="搜索章节、标题、方法或公式..." style="flex:1;min-width:170px;" />
    </div>

    <div id="tkp-list-root"></div>
  `;

  main.querySelector('#btn-kp-import').addEventListener('click', () => openImportKnowledgeModal(ctx));
  main.querySelector('#btn-kp-ai').addEventListener('click', () => openAiExtractModal(ctx));
  main.querySelector('#btn-kp-add').addEventListener('click', () => openKnowledgeEditModal(ctx, null));

  const listRoot = main.querySelector('#tkp-list-root');

  const drawList = () => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = points.filter((kp) => {
      if (scopeFilter !== 'all' && Number(kp.student_id || 0) !== Number(scopeFilter)) return false;
      if (subjectFilter !== 'all' && kp.subject !== subjectFilter) return false;
      if (!q) return true;
      const blob = `${kp.chapter} ${kp.title} ${kp.core_notes} ${kp.methods} ${kp.pitfalls} ${kp.source_tag}`.toLowerCase();
      return blob.includes(q);
    });

    if (!filtered.length) {
      listRoot.innerHTML = `
        <div class="empty-state">
          <div style="font-size:28px;margin-bottom:6px;">📚</div>
          <div style="font-weight:700;margin-bottom:4px;">当前筛选下暂无考点</div>
          <div style="font-size:13px;">点击上方「📥 一键导入考点包」或「✨ 上传资料 AI 整合」即可快速建库</div>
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
            const st = Number(kp.student_id || 0) > 0 ? studentMap.get(Number(kp.student_id)) : null;
            return `
              <div class="kp-card">
                <div class="kp-head">
                  <div>
                    <div class="kp-title">${escapeHtml(kp.title)}</div>
                    <div style="margin-top:4px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                      <span class="stars">${'★'.repeat(Math.max(1, Math.min(5, Number(kp.importance || 3))))}</span>
                      <span class="badge ${st ? 'badge-warn' : 'badge-neutral'}">${st ? `专属：${escapeHtml(st.name)}` : '全员通用'}</span>
                      ${kp.source_tag ? `<span class="badge badge-neutral">${escapeHtml(kp.source_tag)}</span>` : ''}
                    </div>
                  </div>
                  <div class="action-row">
                    <button class="btn btn-sm btn-outline" data-edit-kp="${kp.id}">✏️ 编辑</button>
                    <button class="btn btn-sm btn-outline" data-del-kp="${kp.id}" style="color:var(--danger);border-color:#fecdd3;">删除</button>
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
                    <div class="kp-block example">
                      <div class="kp-block-label">💡 典型例题与答案</div>
                      <div>${formatRichText(kp.example_qa)}</div>
                    </div>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </details>
    `).join('');

    renderMath(listRoot);

    listRoot.querySelectorAll('[data-edit-kp]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const kp = points.find((x) => x.id === Number(btn.dataset.editKp));
        if (kp) openKnowledgeEditModal(ctx, kp);
      });
    });

    listRoot.querySelectorAll('[data-del-kp]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('确定删除这条考点吗？')) return;
        try {
          await api(`/api/teacher/knowledge-points/${btn.dataset.delKp}`, { method: 'DELETE' });
          toast('考点已删除', 'info');
          await reloadOverview();
        } catch (err) {
          toast(err.message, 'error');
        }
      });
    });
  };

  main.querySelector('#kp-scope').addEventListener('change', (e) => {
    scopeFilter = e.target.value;
    drawList();
  });
  main.querySelectorAll('#tkp-subj-pills .filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      subjectFilter = btn.dataset.subj;
      main.querySelectorAll('#tkp-subj-pills .filter-pill').forEach((b) => b.classList.toggle('active', b === btn));
      drawList();
    });
  });
  main.querySelector('#tkp-search').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    drawList();
  });

  drawList();
}

function openImportKnowledgeModal(ctx) {
  const { overview, api, openModal, toast, reloadOverview } = ctx;
  const students = overview.students || [];

  const SAMPLE_JSON = JSON.stringify({
    points: [
      {
        subject: 'math',
        chapter: '导数与函数',
        title: '指对同构不等式常见模型',
        importance: 5,
        core_notes: '常见同构母函数：$g(x)=x e^x$、$g(x)=x+e^x$、$g(x)=\\frac{\\ln x}{x}$，核心是将含 $e^x$ 与 $\\ln x$ 的式子化为两侧同结构。',
        methods: '1. 看到 $a e^x$ 化为 $e^{x+\\ln a}$；\n2. 看到 $x \\ln x$ 化为 $\\ln x \\cdot e^{\\ln x}$；\n3. 利用母函数单调性去外层符号。',
        pitfalls: '化简前务必注意定义域 $x>0$ 与参数 $a>0$ 的分类讨论，否则会漏掉 $a\\le 0$ 情形。',
        example_qa: '若 $e^x + x \\ge a + \\ln a$（$a>0$），即 $g(x) \\ge g(\\ln a)$，由 $g(t)=e^t+t$ 单调递增得 $x \\ge \\ln a$。',
      },
    ],
  }, null, 2);

  openModal(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <h3 style="margin:0;">📥 一键导入考点包（JSON）</h3>
      <button class="btn btn-sm btn-outline" id="imp-close">关闭</button>
    </div>

    <p style="margin:0 0 10px;font-size:13px;color:var(--ink-muted);">
      把您整合好的 JSON 考点包直接粘贴到下方，或选择 <code>.json</code> 文件上传，同名考点会自动覆盖更新不重复。
    </p>

    <div class="grid-2">
      <div class="field">
        <label>默认适用学生</label>
        <select id="imp-student">
          <option value="0">全员通用</option>
          ${students.map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.code)})</option>`).join('')}
        </select>
      </div>
      <div class="field">
        <label>导入模式</label>
        <select id="imp-mode">
          <option value="upsert">智能去重更新（同专题同标题自动覆盖）</option>
          <option value="append">全部作为新条目追加</option>
        </select>
      </div>
    </div>

    <div class="field">
      <label>来源标签（可选）</label>
      <input type="text" id="imp-tag" placeholder="例如：高三一轮专题讲义" />
    </div>

    <div class="field">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:5px;">
        <label style="margin:0;">选择 JSON 文件或粘贴 JSON 内容</label>
        <button type="button" class="btn btn-sm btn-secondary" id="imp-sample">填入示例格式</button>
      </div>
      <input type="file" id="imp-file" accept=".json,application/json" style="margin-bottom:8px;" />
      <textarea id="imp-json" style="min-height:170px;font-family:ui-monospace,Consolas,monospace;font-size:12.5px;" placeholder='粘贴 {"points":[...]} 或 [...]'></textarea>
    </div>

    <div id="imp-preview" style="font-size:13px;color:var(--ink-muted);margin-bottom:10px;"></div>

    <div style="display:flex;justify-content:flex-end;gap:8px;">
      <button class="btn btn-primary" id="imp-submit">📥 确认导入</button>
    </div>
  `, (panel) => {
    const jsonBox = panel.querySelector('#imp-json');
    const previewEl = panel.querySelector('#imp-preview');

    const parseInput = () => {
      const raw = jsonBox.value.trim();
      if (!raw) {
        previewEl.innerHTML = '';
        return null;
      }
      try {
        const parsed = JSON.parse(raw);
        const list = Array.isArray(parsed) ? parsed : (parsed.points || parsed.knowledge_points || []);
        if (!Array.isArray(list) || !list.length) {
          previewEl.innerHTML = '<span style="color:var(--danger);">未检测到 points 数组条目</span>';
          return null;
        }
        const valid = list.filter((x) => x && x.title && (x.core_notes || x.content));
        previewEl.innerHTML = `<span style="color:var(--success);font-weight:700;">✓ 已识别 ${valid.length} 条有效考点</span>`;
        return valid;
      } catch (e) {
        previewEl.innerHTML = `<span style="color:var(--danger);">JSON 语法错误：${escapeHtml(e.message)}</span>`;
        return null;
      }
    };

    panel.querySelector('#imp-close').addEventListener('click', () => openModal(null));
    panel.querySelector('#imp-sample').addEventListener('click', () => {
      jsonBox.value = SAMPLE_JSON;
      parseInput();
    });
    jsonBox.addEventListener('input', parseInput);
    panel.querySelector('#imp-file').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      jsonBox.value = await f.text();
      parseInput();
    });

    panel.querySelector('#imp-submit').addEventListener('click', async () => {
      const valid = parseInput();
      if (!valid || !valid.length) return toast('请提供格式正确的考点包 JSON', 'error');
      const btn = panel.querySelector('#imp-submit');
      btn.disabled = true;
      try {
        const res = await api('/api/teacher/knowledge-points/import', {
          method: 'POST',
          body: {
            points: valid,
            mode: panel.querySelector('#imp-mode').value,
            defaultStudentId: Number(panel.querySelector('#imp-student').value),
            defaultSourceTag: panel.querySelector('#imp-tag').value.trim(),
          },
        });
        openModal(null);
        toast(`导入成功！新增 ${res.importedCount} 条，更新 ${res.updatedCount} 条`, 'success');
        await reloadOverview();
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
      }
    });
  });
}

function openAiExtractModal(ctx) {
  const { overview, api, openModal, toast, reloadOverview } = ctx;
  const students = overview.students || [];
  let imageBase64 = '';
  let extractedPoints = [];

  openModal(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <h3 style="margin:0;">✨ 上传资料 AI 整合考点</h3>
      <button class="btn btn-sm btn-outline" id="aiex-close">关闭</button>
    </div>

    <div id="aiex-step1">
      <div class="grid-2">
        <div class="field">
          <label>学科倾向</label>
          <select id="aiex-subj">
            <option value="auto">自动识别</option>
            <option value="math">数学</option>
            <option value="physics">物理</option>
            <option value="chemistry">化学</option>
          </select>
        </div>
        <div class="field">
          <label>适用学生</label>
          <select id="aiex-student">
            <option value="0">全员通用</option>
            ${students.map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.code)})</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="grid-2">
        <div class="field">
          <label>专题章节参考（可选）</label>
          <input type="text" id="aiex-chapter" placeholder="例如：电磁感应与单棒模型" />
        </div>
        <div class="field">
          <label>资料来源标签（可选）</label>
          <input type="text" id="aiex-tag" placeholder="例如：周六备课讲义" />
        </div>
      </div>

      <div class="field">
        <label>上传讲义/板书照片（可选，支持手机拍照）</label>
        <input type="file" id="aiex-file" accept="image/*" />
        <div id="aiex-img-preview"></div>
      </div>

      <div class="field">
        <label>或粘贴资料文字 / 大纲笔记</label>
        <textarea id="aiex-text" style="min-height:110px;" placeholder="把讲义文字、公式笔记或题目片段粘到这里..."></textarea>
      </div>

      <div id="aiex-loading" style="display:none;margin-bottom:10px;" class="ai-loading-pulse">
        🤖 AI 正在提炼并结构化考点（约 6–18 秒）...
      </div>

      <div style="display:flex;justify-content:flex-end;">
        <button class="btn btn-primary" id="aiex-run">✨ 开始 AI 整合提炼</button>
      </div>
    </div>

    <div id="aiex-step2" style="display:none;">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <strong id="aiex-result-title">AI 已提炼以下考点，请勾选确认后保存：</strong>
        <button class="btn btn-sm btn-outline" id="aiex-back">← 重新识别</button>
      </div>
      <div id="aiex-preview-list"></div>
      <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:12px;">
        <button class="btn btn-success" id="aiex-save">📥 确认导入选中考点</button>
      </div>
    </div>
  `, (panel) => {
    panel.querySelector('#aiex-close').addEventListener('click', () => openModal(null));

    panel.querySelector('#aiex-file').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      try {
        imageBase64 = await compressImageFile(f);
        panel.querySelector('#aiex-img-preview').innerHTML = `<img src="${imageBase64}" class="img-preview" alt="资料预览" />`;
      } catch {
        toast('图片读取失败', 'error');
      }
    });

    panel.querySelector('#aiex-back').addEventListener('click', () => {
      panel.querySelector('#aiex-step1').style.display = 'block';
      panel.querySelector('#aiex-step2').style.display = 'none';
    });

    panel.querySelector('#aiex-run').addEventListener('click', async () => {
      const rawText = panel.querySelector('#aiex-text').value.trim();
      if (!imageBase64 && !rawText) return toast('请上传资料照片或粘贴资料文字', 'error');
      const btn = panel.querySelector('#aiex-run');
      const loading = panel.querySelector('#aiex-loading');
      btn.disabled = true;
      loading.style.display = 'block';
      try {
        const res = await api('/api/teacher/knowledge-points/ai-extract', {
          method: 'POST',
          body: {
            subject: panel.querySelector('#aiex-subj').value,
            chapterHint: panel.querySelector('#aiex-chapter').value.trim(),
            sourceTag: panel.querySelector('#aiex-tag').value.trim(),
            rawText,
            imageBase64,
          },
        });
        extractedPoints = res.points || [];
        if (!extractedPoints.length) {
          toast('AI 未能识别出有效考点，请补充更清晰的文字或图片', 'error');
          return;
        }

        const listEl = panel.querySelector('#aiex-preview-list');
        listEl.innerHTML = extractedPoints.map((pt, i) => `
          <div class="card-soft" style="margin-bottom:10px;">
            <label style="display:flex;align-items:center;gap:8px;font-weight:700;margin-bottom:6px;cursor:pointer;">
              <input type="checkbox" class="aiex-chk" data-idx="${i}" checked style="width:auto;" />
              ${subjectBadge(pt.subject)}
              <span>#${i + 1}</span>
            </label>
            <div class="grid-2" style="margin-bottom:6px;">
              <input type="text" class="aiex-ch" data-idx="${i}" value="${escapeHtml(pt.chapter || '')}" placeholder="章节" />
              <input type="text" class="aiex-ti" data-idx="${i}" value="${escapeHtml(pt.title || '')}" placeholder="考点标题" />
            </div>
            <div style="font-size:12.5px;color:var(--ink-muted);">${escapeHtml((pt.core_notes || '').slice(0, 140))}${(pt.core_notes || '').length > 140 ? '...' : ''}</div>
          </div>
        `).join('');

        panel.querySelector('#aiex-result-title').textContent = `AI（${res.usedModel}）提炼了 ${extractedPoints.length} 条考点：`;
        panel.querySelector('#aiex-step1').style.display = 'none';
        panel.querySelector('#aiex-step2').style.display = 'block';
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        loading.style.display = 'none';
      }
    });

    panel.querySelector('#aiex-save').addEventListener('click', async () => {
      const selected = [];
      panel.querySelectorAll('.aiex-chk').forEach((chk) => {
        if (!chk.checked) return;
        const i = Number(chk.dataset.idx);
        const pt = { ...extractedPoints[i] };
        pt.chapter = panel.querySelector(`.aiex-ch[data-idx="${i}"]`).value.trim() || pt.chapter;
        pt.title = panel.querySelector(`.aiex-ti[data-idx="${i}"]`).value.trim() || pt.title;
        selected.push(pt);
      });
      if (!selected.length) return toast('请至少勾选一条考点', 'error');

      const btn = panel.querySelector('#aiex-save');
      btn.disabled = true;
      try {
        const res = await api('/api/teacher/knowledge-points/import', {
          method: 'POST',
          body: {
            points: selected,
            mode: 'upsert',
            defaultStudentId: Number(panel.querySelector('#aiex-student').value),
            defaultSourceTag: panel.querySelector('#aiex-tag').value.trim() || 'AI资料整合',
          },
        });
        openModal(null);
        toast(`成功保存 ${res.total} 条考点！`, 'success');
        await reloadOverview();
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
      }
    });
  });
}

function openKnowledgeEditModal(ctx, existing) {
  const { overview, api, openModal, toast, reloadOverview } = ctx;
  const students = overview.students || [];
  const kp = existing || {
    subject: 'math',
    chapter: '',
    title: '',
    importance: 4,
    student_id: 0,
    core_notes: '',
    methods: '',
    pitfalls: '',
    example_qa: '',
    source_tag: '',
  };

  openModal(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <h3 style="margin:0;">${existing ? '✏️ 编辑考点' : '+ 手动新增考点'}</h3>
      <button class="btn btn-sm btn-outline" id="kpe-close">关闭</button>
    </div>

    <div class="grid-3">
      <div class="field">
        <label>学科</label>
        <select id="kpe-subj">
          <option value="math" ${kp.subject === 'math' ? 'selected' : ''}>数学</option>
          <option value="physics" ${kp.subject === 'physics' ? 'selected' : ''}>物理</option>
          <option value="chemistry" ${kp.subject === 'chemistry' ? 'selected' : ''}>化学</option>
        </select>
      </div>
      <div class="field">
        <label>专题章节</label>
        <input type="text" id="kpe-ch" value="${escapeHtml(kp.chapter)}" placeholder="例如：导数与函数" />
      </div>
      <div class="field">
        <label>重要程度 (1~5)</label>
        <select id="kpe-imp">
          ${[5, 4, 3, 2, 1].map((n) => `<option value="${n}" ${Number(kp.importance) === n ? 'selected' : ''}>${n} 星</option>`).join('')}
        </select>
      </div>
    </div>

    <div class="grid-2">
      <div class="field">
        <label>考点标题</label>
        <input type="text" id="kpe-title" value="${escapeHtml(kp.title)}" placeholder="例如：圆锥曲线中点弦点差法" />
      </div>
      <div class="field">
        <label>可见范围</label>
        <select id="kpe-student">
          <option value="0" ${Number(kp.student_id || 0) === 0 ? 'selected' : ''}>全员通用</option>
          ${students.map((s) => `<option value="${s.id}" ${Number(kp.student_id) === Number(s.id) ? 'selected' : ''}>专属：${escapeHtml(s.name)} (${escapeHtml(s.code)})</option>`).join('')}
        </select>
      </div>
    </div>

    <div class="field">
      <label>核心考点与公式结论（必填，支持 $...$ 与 \\ce{...}）</label>
      <textarea id="kpe-core" style="min-height:90px;">${escapeHtml(kp.core_notes)}</textarea>
    </div>

    <div class="field">
      <label>破题思路与通用方法</label>
      <textarea id="kpe-methods" style="min-height:80px;">${escapeHtml(kp.methods)}</textarea>
    </div>

    <div class="field">
      <label>高频易错与避坑</label>
      <textarea id="kpe-pitfalls" style="min-height:68px;">${escapeHtml(kp.pitfalls)}</textarea>
    </div>

    <div class="grid-2">
      <div class="field">
        <label>典型例题与答案（可选）</label>
        <textarea id="kpe-ex" style="min-height:70px;">${escapeHtml(kp.example_qa)}</textarea>
      </div>
      <div class="field">
        <label>资料来源标签（可选）</label>
        <input type="text" id="kpe-tag" value="${escapeHtml(kp.source_tag)}" placeholder="例如：期中专题整理" />
      </div>
    </div>

    <div style="display:flex;justify-content:flex-end;gap:8px;">
      <button class="btn btn-primary" id="kpe-save">💾 保存考点</button>
    </div>
  `, (panel) => {
    panel.querySelector('#kpe-close').addEventListener('click', () => openModal(null));
    panel.querySelector('#kpe-save').addEventListener('click', async () => {
      const title = panel.querySelector('#kpe-title').value.trim();
      const coreNotes = panel.querySelector('#kpe-core').value.trim();
      if (!title || !coreNotes) return toast('考点标题和核心结论不能为空', 'error');
      const btn = panel.querySelector('#kpe-save');
      btn.disabled = true;
      try {
        await api('/api/teacher/knowledge-points', {
          method: 'POST',
          body: {
            id: existing?.id || undefined,
            subject: panel.querySelector('#kpe-subj').value,
            chapter: panel.querySelector('#kpe-ch').value.trim() || '核心专题',
            title,
            importance: Number(panel.querySelector('#kpe-imp').value),
            student_id: Number(panel.querySelector('#kpe-student').value),
            core_notes: coreNotes,
            methods: panel.querySelector('#kpe-methods').value.trim(),
            pitfalls: panel.querySelector('#kpe-pitfalls').value.trim(),
            example_qa: panel.querySelector('#kpe-ex').value.trim(),
            source_tag: panel.querySelector('#kpe-tag').value.trim(),
          },
        });
        openModal(null);
        toast('考点已保存！', 'success');
        await reloadOverview();
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
      }
    });
  });
}

/* ==================== 2. 错题本管理 ==================== */
function renderTeacherMistakes(main, ctx) {
  const { overview, activeMistakeId, setActiveMistakeId } = ctx;
  const students = overview.students || [];
  const allMistakes = overview.studentMistakes || [];

  if (activeMistakeId) {
    const selected = allMistakes.find((m) => m.id === activeMistakeId);
    if (selected) {
      renderTeacherMistakeDetail(main, ctx, selected);
      return;
    }
  }

  let studentFilter = 'all';
  let subjectFilter = 'all';
  let statusFilter = 'all';
  let searchQuery = '';

  main.innerHTML = `
    <div class="page-head">
      <div>
        <h2 class="page-title">📸 学生错题本管理</h2>
        <p class="page-sub">查看学生上传的错题，批注纠错或一键沉淀为专题考点</p>
      </div>
      <button class="btn btn-primary" id="btn-tm-create">+ 帮学生录错题</button>
    </div>

    <div class="filter-bar">
      <select id="tmk-student" style="width:auto;min-width:130px;">
        <option value="all">全部学生</option>
        ${students.map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.code)})</option>`).join('')}
      </select>
      <div class="filter-pills" id="tmk-subj-pills">
        ${SUBJECT_FILTERS.map((f) => `<button class="filter-pill ${f.id === subjectFilter ? 'active' : ''}" data-subj="${f.id}">${f.label}</button>`).join('')}
      </div>
      <div class="filter-pills" id="tmk-status-pills">
        <button class="filter-pill active" data-st="all">全部状态</button>
        <button class="filter-pill" data-st="learning">待攻克</button>
        <button class="filter-pill" data-st="reviewing">复习中</button>
        <button class="filter-pill" data-st="mastered">已掌握</button>
      </div>
      <input type="text" id="tmk-search" placeholder="搜索标题、考点或错因..." style="flex:1;min-width:160px;" />
    </div>

    <div id="tmk-list-root"></div>
  `;

  main.querySelector('#btn-tm-create').addEventListener('click', () => openTeacherCreateMistakeModal(ctx));

  const listRoot = main.querySelector('#tmk-list-root');

  const drawList = () => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = allMistakes.filter((m) => {
      if (studentFilter !== 'all' && Number(m.student_id) !== Number(studentFilter)) return false;
      if (subjectFilter !== 'all' && m.subject !== subjectFilter) return false;
      if (statusFilter !== 'all' && (m.mastery_status || 'learning') !== statusFilter) return false;
      if (!q) return true;
      const blob = `${m.title} ${m.key_points} ${m.student_cause} ${m.transcribed_stem} ${m.student_name}`.toLowerCase();
      return blob.includes(q);
    });

    if (!filtered.length) {
      listRoot.innerHTML = `
        <div class="empty-state">
          <div style="font-size:28px;margin-bottom:6px;">📸</div>
          <div style="font-weight:700;margin-bottom:4px;">暂无匹配的错题记录</div>
          <div style="font-size:13px;">学生端拍题上传或点击右上角「+ 帮学生录错题」都会汇总在这里</div>
        </div>
      `;
      return;
    }

    listRoot.innerHTML = filtered.map((m) => `
      <div class="mistake-item" data-tmid="${m.id}">
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
            <span class="badge badge-neutral">${escapeHtml(m.student_name)} · ${escapeHtml(m.student_code)}</span>
            ${subjectBadge(m.subject)}
            ${statusBadge(m.mastery_status)}
            ${m.source_image ? '<span class="badge badge-neutral">📷 原图</span>' : ''}
            ${m.teacher_comment ? '<span class="badge badge-warn">已批注</span>' : ''}
          </div>
          <span style="font-size:12px;color:var(--ink-light);">${escapeHtml((m.created_at || '').slice(0, 16))}</span>
        </div>
        <div style="font-weight:700;font-size:15px;margin-top:8px;">${escapeHtml(m.title)}</div>
        <div style="font-size:12.5px;color:var(--ink-muted);margin-top:4px;">
          考点：${escapeHtml(m.key_points || '未标')}${m.student_cause ? ` ｜ 错因：${escapeHtml(m.student_cause)}` : ''}
        </div>
      </div>
    `).join('');

    listRoot.querySelectorAll('[data-tmid]').forEach((el) => {
      el.addEventListener('click', () => setActiveMistakeId(Number(el.dataset.tmid)));
    });
  };

  main.querySelector('#tmk-student').addEventListener('change', (e) => {
    studentFilter = e.target.value;
    drawList();
  });
  main.querySelectorAll('#tmk-subj-pills .filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      subjectFilter = btn.dataset.subj;
      main.querySelectorAll('#tmk-subj-pills .filter-pill').forEach((b) => b.classList.toggle('active', b === btn));
      drawList();
    });
  });
  main.querySelectorAll('#tmk-status-pills .filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      statusFilter = btn.dataset.st;
      main.querySelectorAll('#tmk-status-pills .filter-pill').forEach((b) => b.classList.toggle('active', b === btn));
      drawList();
    });
  });
  main.querySelector('#tmk-search').addEventListener('input', (e) => {
    searchQuery = e.target.value;
    drawList();
  });

  drawList();
}

function openTeacherCreateMistakeModal(ctx) {
  const { overview, api, openModal, toast, reloadOverview } = ctx;
  const students = overview.students || [];
  if (!students.length) {
    toast('请先在「⚙️ 学生与设置」中新增至少一位学生', 'error');
    return;
  }
  let imageBase64 = '';
  let useAi = true;

  openModal(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <h3 style="margin:0;">📸 帮学生录入错题</h3>
      <button class="btn btn-sm btn-outline" id="tmc-close">关闭</button>
    </div>

    <div class="filter-pills" style="margin-bottom:12px;">
      <button class="filter-pill active" id="tmc-mode-ai">✨ 上传后 AI 自动拆解</button>
      <button class="filter-pill" id="tmc-mode-manual">📝 手动直接存档</button>
    </div>

    <div class="grid-2">
      <div class="field">
        <label>归属学生</label>
        <select id="tmc-student">
          ${students.map((s) => `<option value="${s.id}">${escapeHtml(s.name)} (${escapeHtml(s.code)})</option>`).join('')}
        </select>
      </div>
      <div class="field" id="tmc-subj-wrap" style="display:none;">
        <label>学科</label>
        <select id="tmc-subj">
          <option value="math">数学</option>
          <option value="physics">物理</option>
          <option value="chemistry">化学</option>
        </select>
      </div>
    </div>

    <div class="field" id="tmc-title-wrap" style="display:none;">
      <label>错题标题</label>
      <input type="text" id="tmc-title" placeholder="例如：数列放缩裂项漏项" />
    </div>

    <div class="field">
      <label>错题图片（可选）</label>
      <input type="file" id="tmc-file" accept="image/*" />
      <div id="tmc-img-preview"></div>
    </div>

    <div class="field">
      <label>题目文字描述（图片+文字结合识别更准）</label>
      <textarea id="tmc-raw" placeholder="粘贴题目文本或说明..."></textarea>
    </div>

    <div class="grid-2">
      <div class="field">
        <label>学生错因</label>
        <input type="text" id="tmc-cause" placeholder="例如：公式前提漏验证" />
      </div>
      <div class="field">
        <label>老师批注（可选）</label>
        <input type="text" id="tmc-comment" placeholder="课上重点叮嘱..." />
      </div>
    </div>

    <div id="tmc-manual-extra" style="display:none;">
      <div class="field">
        <label>考点标签</label>
        <input type="text" id="tmc-kp" placeholder="例如：导数单调性讨论" />
      </div>
      <div class="field">
        <label>解题步骤 / 避坑提醒</label>
        <textarea id="tmc-sol" placeholder="规范解析..."></textarea>
      </div>
    </div>

    <div id="tmc-loading" style="display:none;margin-bottom:10px;" class="ai-loading-pulse">
      🤖 AI 正在解析题目并生成变式例题...
    </div>

    <div style="display:flex;justify-content:flex-end;">
      <button class="btn btn-primary" id="tmc-save">✨ AI 解析并保存</button>
    </div>
  `, (panel) => {
    const syncUi = () => {
      panel.querySelector('#tmc-mode-ai').classList.toggle('active', useAi);
      panel.querySelector('#tmc-mode-manual').classList.toggle('active', !useAi);
      panel.querySelector('#tmc-subj-wrap').style.display = useAi ? 'none' : 'block';
      panel.querySelector('#tmc-title-wrap').style.display = useAi ? 'none' : 'block';
      panel.querySelector('#tmc-manual-extra').style.display = useAi ? 'none' : 'block';
      panel.querySelector('#tmc-save').textContent = useAi ? '✨ AI 解析并保存' : '💾 保存错题';
    };

    panel.querySelector('#tmc-close').addEventListener('click', () => openModal(null));
    panel.querySelector('#tmc-mode-ai').addEventListener('click', () => { useAi = true; syncUi(); });
    panel.querySelector('#tmc-mode-manual').addEventListener('click', () => { useAi = false; syncUi(); });

    panel.querySelector('#tmc-file').addEventListener('change', async (e) => {
      const f = e.target.files[0];
      if (!f) return;
      imageBase64 = await compressImageFile(f);
      panel.querySelector('#tmc-img-preview').innerHTML = `<img src="${imageBase64}" class="img-preview" alt="预览" />`;
    });

    panel.querySelector('#tmc-save').addEventListener('click', async () => {
      const rawText = panel.querySelector('#tmc-raw').value.trim();
      if (!imageBase64 && !rawText) return toast('请上传错题图片或输入文字', 'error');
      const btn = panel.querySelector('#tmc-save');
      btn.disabled = true;
      if (useAi) panel.querySelector('#tmc-loading').style.display = 'block';
      try {
        await api('/api/teacher/mistakes/create', {
          method: 'POST',
          body: {
            studentId: Number(panel.querySelector('#tmc-student').value),
            useAi,
            subject: panel.querySelector('#tmc-subj').value,
            title: panel.querySelector('#tmc-title').value.trim(),
            imageBase64,
            rawText,
            studentCause: panel.querySelector('#tmc-cause').value.trim(),
            teacher_comment: panel.querySelector('#tmc-comment').value.trim(),
            key_points: panel.querySelector('#tmc-kp').value.trim(),
            detailed_solution: panel.querySelector('#tmc-sol').value.trim(),
          },
        });
        openModal(null);
        toast('错题录入成功！', 'success');
        await reloadOverview();
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
        panel.querySelector('#tmc-loading').style.display = 'none';
      }
    });
  });
}

function renderTeacherMistakeDetail(main, ctx, m) {
  const { api, toast, reloadOverview, setActiveMistakeId } = ctx;

  main.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:12px;">
      <button class="btn btn-sm btn-outline" id="tmd-back">← 返回错题列表</button>
      <div class="action-row">
        <button class="btn btn-sm btn-primary" id="tmd-to-kp">📚 沉淀为专题考点</button>
        <button class="btn btn-sm btn-outline" id="tmd-del" style="color:var(--danger);border-color:#fecdd3;">🗑️ 删除</button>
      </div>
    </div>

    <div class="card">
      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
        <span class="badge badge-neutral">${escapeHtml(m.student_name)} · ${escapeHtml(m.student_code)}</span>
        ${subjectBadge(m.subject)}
        ${statusBadge(m.mastery_status)}
        <span style="font-size:12px;color:var(--ink-light);">${escapeHtml(m.created_at || '')}</span>
      </div>
      <h2 style="margin:0 0 10px;font-size:18px;">${escapeHtml(m.title)}</h2>
      ${m.source_image ? `<img src="${escapeHtml(m.source_image)}" class="img-preview" alt="错题原图" style="margin-bottom:12px;" />` : ''}
      <div class="stem-box">${formatRichText(m.transcribed_stem)}</div>
      ${m.method_summary ? `
        <div class="ai-method-box">
          <strong>🧭 核心破题方法：</strong><br />${formatRichText(m.method_summary)}
        </div>
      ` : ''}
      ${m.detailed_solution ? `
        <div class="card-soft" style="margin-top:12px;">
          <div style="font-weight:700;margin-bottom:6px;">📝 规范解析</div>
          <div style="font-size:14px;line-height:1.75;">${formatRichText(m.detailed_solution)}</div>
        </div>
      ` : ''}
      ${m.pitfall_warning ? `
        <div class="pitfall-alert"><strong>⚠️ 避坑提醒：</strong>${formatRichText(m.pitfall_warning)}</div>
      ` : ''}
      ${(m.chats || []).length ? `
        <div class="card-soft" style="margin-top:12px;">
          <div style="font-weight:700;margin-bottom:6px;">💬 学生追问记录</div>
          <div class="chat-stream">
            ${m.chats.map((c) => `<div class="chat-bubble ${c.role === 'user' ? 'user' : 'assistant'}">${formatRichText(c.content)}</div>`).join('')}
          </div>
        </div>
      ` : ''}
    </div>

    <div class="card">
      <h3 style="margin:0 0 10px;font-size:15.5px;">✍️ 教师批注与状态修订</h3>
      <div class="grid-2">
        <div class="field">
          <label>掌握状态</label>
          <select id="tmd-status">
            <option value="learning" ${m.mastery_status === 'learning' ? 'selected' : ''}>待攻克</option>
            <option value="reviewing" ${m.mastery_status === 'reviewing' ? 'selected' : ''}>复习中</option>
            <option value="mastered" ${m.mastery_status === 'mastered' ? 'selected' : ''}>已掌握</option>
          </select>
        </div>
        <div class="field">
          <label>错因标签</label>
          <input type="text" id="tmd-cause" value="${escapeHtml(m.student_cause || '')}" />
        </div>
      </div>
      <div class="field">
        <label>考点标签</label>
        <input type="text" id="tmd-kp" value="${escapeHtml(m.key_points || '')}" />
      </div>
      <div class="field">
        <label>教师批注（学生端可见）</label>
        <textarea id="tmd-comment" placeholder="写下针对性批注或下次上课提问要点...">${escapeHtml(m.teacher_comment || '')}</textarea>
      </div>
      <div style="display:flex;justify-content:flex-end;">
        <button class="btn btn-primary" id="tmd-save">💾 保存修改</button>
      </div>
    </div>
  `;

  renderMath(main);

  main.querySelector('#tmd-back').addEventListener('click', () => setActiveMistakeId(null));

  main.querySelector('#tmd-save').addEventListener('click', async () => {
    try {
      await api(`/api/teacher/mistakes/${m.id}/update`, {
        method: 'POST',
        body: {
          mastery_status: main.querySelector('#tmd-status').value,
          student_cause: main.querySelector('#tmd-cause').value.trim(),
          key_points: main.querySelector('#tmd-kp').value.trim(),
          teacher_comment: main.querySelector('#tmd-comment').value.trim(),
        },
      });
      toast('批注与状态已保存', 'success');
      await reloadOverview();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  main.querySelector('#tmd-to-kp').addEventListener('click', async () => {
    const ch = prompt('请输入要归档到的专题章节名称：', '错题沉淀专题');
    if (ch === null) return;
    const shared = confirm('是否设为【全员通用】考点？\n点「确定」全员可见，点「取消」仅该学生可见。');
    try {
      await api(`/api/teacher/mistakes/${m.id}/to-knowledge`, {
        method: 'POST',
        body: { chapter: ch.trim() || '错题沉淀专题', shared },
      });
      toast('已成功沉淀至「考点整理」库！', 'success');
      await reloadOverview();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  main.querySelector('#tmd-del').addEventListener('click', async () => {
    if (!confirm('确定彻底删除这道错题吗？')) return;
    try {
      await api(`/api/teacher/mistakes/${m.id}`, { method: 'DELETE' });
      toast('错题已删除', 'info');
      setActiveMistakeId(null);
      await reloadOverview();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

/* ==================== 3. 错题总结 ==================== */
function renderTeacherSummary(main, ctx) {
  const { overview, api, toast, reloadOverview } = ctx;
  const students = overview.students || [];

  if (!students.length) {
    main.innerHTML = `
      <div class="empty-state">
        <div style="font-size:28px;margin-bottom:6px;">👨‍🎓</div>
        <div style="font-weight:700;margin-bottom:6px;">暂无学生账号</div>
        <button class="btn btn-primary" id="btn-go-settings">前往「学生与设置」新增学生</button>
      </div>
    `;
    main.querySelector('#btn-go-settings').addEventListener('click', () => ctx.setTab('settings'));
    return;
  }

  let selectedId = students.some((s) => s.id === ctx.selectedStudentId)
    ? ctx.selectedStudentId
    : students[0].id;
  ctx.setSelectedStudentId(selectedId);

  let days = 30;
  let subject = 'all';

  main.innerHTML = `
    <div class="card no-print">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div>
          <h2 class="page-title">📊 学生错题总结与备课诊断</h2>
          <p class="page-sub">自动汇总错因与薄弱点，一键生成下次家教讲课重点</p>
        </div>
        <div class="action-row">
          <select id="tsum-student" style="width:auto;min-width:130px;">
            ${students.map((s) => `<option value="${s.id}" ${s.id === selectedId ? 'selected' : ''}>${escapeHtml(s.name)} (${escapeHtml(s.code)})</option>`).join('')}
          </select>
          <select id="tsum-days" style="width:auto;">
            <option value="7">近 7 天</option>
            <option value="30" selected>近 30 天</option>
            <option value="0">全部累计</option>
          </select>
          <select id="tsum-subj" style="width:auto;">
            <option value="all">数理化全科</option>
            <option value="math">仅数学</option>
            <option value="physics">仅物理</option>
            <option value="chemistry">仅化学</option>
          </select>
          <button class="btn btn-primary" id="btn-tsum-gen">✨ 一键 AI 总结</button>
          <button class="btn btn-outline" id="btn-tsum-print">🖨️ 打印</button>
        </div>
      </div>
      <div id="tsum-loading" style="display:none;margin-top:12px;" class="ai-loading-pulse">
        🤖 AI 正在分析错题分布并提炼下节课讲解重点...
      </div>
    </div>

    <div id="tsum-body"></div>
  `;

  const bodyEl = main.querySelector('#tsum-body');

  const loadSummary = async () => {
    bodyEl.innerHTML = '<div class="card-soft">正在汇总错题统计...</div>';
    try {
      const data = await api(`/api/teacher/mistake-summary/${selectedId}?days=${days}&subject=${subject}`);
      const { stats, mistakes, summaries } = data;
      const totalSubj = Math.max(1, (stats.bySubject.math || 0) + (stats.bySubject.physics || 0) + (stats.bySubject.chemistry || 0));

      bodyEl.innerHTML = `
        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-num" style="color:var(--primary);">${stats.total}</div>
            <div class="kpi-label">筛选内错题总数</div>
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
            <h3 style="margin:0 0 10px;font-size:15px;">📚 学科分布</h3>
            ${[
              { key: 'math', name: '数学', color: 'var(--math)' },
              { key: 'physics', name: '物理', color: 'var(--physics)' },
              { key: 'chemistry', name: '化学', color: 'var(--chemistry)' },
            ].map((s) => {
              const cnt = stats.bySubject[s.key] || 0;
              const pct = stats.total ? Math.round((cnt / totalSubj) * 100) : 0;
              return `
                <div style="margin-bottom:8px;">
                  <div style="display:flex;justify-content:space-between;font-size:13px;margin-bottom:3px;">
                    <span>${s.name}</span><strong>${cnt} 道 (${pct}%)</strong>
                  </div>
                  <div class="bar-track"><div class="bar-fill" style="width:${pct}%;background:${s.color};"></div></div>
                </div>
              `;
            }).join('')}
          </div>

          <div class="card" style="margin-bottom:0;">
            <h3 style="margin:0 0 10px;font-size:15px;">🔎 高频错因与薄弱考点</h3>
            <div class="action-row" style="margin-bottom:8px;">
              ${stats.topCauses.length
                ? stats.topCauses.map((c) => `<span class="badge badge-danger">${escapeHtml(c.name)} ×${c.count}</span>`).join('')
                : '<span style="font-size:12.5px;color:var(--ink-light);">暂无错因标签统计</span>'}
            </div>
            <div class="action-row">
              ${stats.topKeyPoints.length
                ? stats.topKeyPoints.map((k) => `<span class="badge badge-math">${escapeHtml(k.name)} ×${k.count}</span>`).join('')
                : '<span style="font-size:12.5px;color:var(--ink-light);">暂无高频考点统计</span>'}
            </div>
          </div>
        </div>

        <div class="card">
          <h3 style="margin:0 0 10px;font-size:15.5px;">✨ AI 阶段错题总结报告 (${summaries.length})</h3>
          ${summaries.length ? summaries.map((s) => `
            <div class="summary-card" style="box-shadow:none;background:#f8fafc;">
              <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;">
                <strong style="font-size:15px;">${escapeHtml(s.title)}</strong>
                <div class="action-row no-print">
                  <span class="badge badge-neutral">覆盖 ${s.mistake_count} 题</span>
                  <span style="font-size:12px;color:var(--ink-light);">${escapeHtml((s.created_at || '').slice(0, 16))}</span>
                  <button class="btn btn-sm btn-outline" data-copy-sum="${s.id}">📋 复制</button>
                  <button class="btn btn-sm btn-outline" data-del-sum="${s.id}" style="color:var(--danger);border-color:#fecdd3;">删除</button>
                </div>
              </div>
              ${(s.weakPoints || []).length ? `
                <div class="action-row" style="margin-top:8px;">
                  ${s.weakPoints.map((w) => `<span class="badge badge-warn">${escapeHtml(w)}</span>`).join('')}
                </div>
              ` : ''}
              ${s.next_focus ? `
                <div class="focus-box">
                  <strong>🎯 下次家教优先讲解：</strong><br />
                  ${formatRichText(s.next_focus)}
                </div>
              ` : ''}
              <div style="font-size:14px;line-height:1.75;margin-top:8px;">${formatRichText(s.summary_markdown)}</div>
            </div>
          `).join('') : '<div style="font-size:13px;color:var(--ink-light);">暂无已保存的总结报告，点击右上角「✨ 一键 AI 总结」即可生成</div>'}
        </div>

        <div class="card">
          <h3 style="margin:0 0 10px;font-size:15.5px;">📋 范围内错题明细 (${mistakes.length})</h3>
          ${mistakes.length ? mistakes.map((m) => `
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border);flex-wrap:wrap;">
              <div>
                ${subjectBadge(m.subject)} ${statusBadge(m.mastery_status)}
                <strong style="margin-left:6px;">${escapeHtml(m.title)}</strong>
                <div style="font-size:12px;color:var(--ink-muted);margin-top:2px;">
                  考点：${escapeHtml(m.key_points || '未标')}${m.student_cause ? ` ｜ 错因：${escapeHtml(m.student_cause)}` : ''}
                </div>
              </div>
              <span style="font-size:12px;color:var(--ink-light);">${escapeHtml((m.created_at || '').slice(0, 10))}</span>
            </div>
          `).join('') : '<div style="font-size:13px;color:var(--ink-light);">当前筛选范围内没有错题记录</div>'}
        </div>
      `;

      renderMath(bodyEl);

      bodyEl.querySelectorAll('[data-copy-sum]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const s = summaries.find((x) => x.id === Number(btn.dataset.copySum));
          if (!s) return;
          const plain = `${s.title}\n薄弱点：${(s.weakPoints || []).join('、')}\n下次课重点：${s.next_focus}\n\n${s.summary_markdown}`;
          navigator.clipboard.writeText(plain).then(() => toast('总结内容已复制', 'success')).catch(() => {});
        });
      });

      bodyEl.querySelectorAll('[data-del-sum]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (!confirm('确定删除这份错题总结吗？')) return;
          try {
            await api(`/api/teacher/mistake-summary/${btn.dataset.delSum}`, { method: 'DELETE' });
            toast('已删除总结', 'info');
            await loadSummary();
          } catch (err) {
            toast(err.message, 'error');
          }
        });
      });
    } catch (err) {
      bodyEl.innerHTML = `
        <div class="card" style="border-color:#fecdd3;background:#fff1f2;">
          <div style="font-weight:700;color:#881337;margin-bottom:6px;">加载错题总结失败</div>
          <div style="font-size:13px;color:#881337;margin-bottom:10px;">${escapeHtml(err.message)}</div>
          <button class="btn btn-sm btn-outline" id="btn-retry-sum">↻ 重试</button>
        </div>
      `;
      bodyEl.querySelector('#btn-retry-sum')?.addEventListener('click', loadSummary);
    }
  };

  main.querySelector('#tsum-student').addEventListener('change', (e) => {
    selectedId = Number(e.target.value);
    ctx.setSelectedStudentId(selectedId);
    loadSummary();
  });
  main.querySelector('#tsum-days').addEventListener('change', (e) => {
    days = Number(e.target.value);
    loadSummary();
  });
  main.querySelector('#tsum-subj').addEventListener('change', (e) => {
    subject = e.target.value;
    loadSummary();
  });
  main.querySelector('#btn-tsum-print').addEventListener('click', () => window.print());

  main.querySelector('#btn-tsum-gen').addEventListener('click', async () => {
    const btn = main.querySelector('#btn-tsum-gen');
    const loading = main.querySelector('#tsum-loading');
    btn.disabled = true;
    loading.style.display = 'block';
    try {
      const res = await api(`/api/teacher/mistake-summary/${selectedId}/generate`, {
        method: 'POST',
        body: { days, subject },
      });
      toast(`错题总结已生成（${res.usedModel}）！`, 'success');
      await reloadOverview();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      loading.style.display = 'none';
      loadSummary();
    }
  });

  loadSummary();
}

/* ==================== 4. 学生与设置 ==================== */
function renderTeacherSettings(main, ctx) {
  const { overview, sysInfo, api, toast, reloadOverview } = ctx;
  const s = overview.settings || {};
  const students = overview.students || [];

  main.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <h3 style="margin:0 0 10px;font-size:16px;">📲 访问地址与扫码</h3>
        <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;">
          ${sysInfo?.qrDataUrl ? `<img src="${sysInfo.qrDataUrl}" alt="QR" style="width:128px;height:128px;border-radius:10px;border:1px solid var(--border);" />` : ''}
          <div style="flex:1;min-width:190px;">
            <div style="font-size:12.5px;color:var(--ink-light);">${overview.storageMode === 'turso' ? '云端直连地址：' : '局域网访问地址：'}</div>
            <div style="font-size:15px;font-weight:700;word-break:break-all;margin:4px 0 10px;">${escapeHtml(sysInfo?.primaryUrl || '')}</div>
            <button class="btn btn-sm btn-outline" id="btn-copy-url">📋 复制网址发给学生</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <h3 style="margin:0;font-size:16px;">👨‍🎓 学生管理 (${students.length})</h3>
          <button class="btn btn-sm btn-primary" id="btn-add-stu">+ 新增学生</button>
        </div>
        ${students.length ? students.map((st) => `
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 0;border-bottom:1px solid var(--border);">
            <div>
              <strong>${escapeHtml(st.name)}</strong>
              <span class="badge badge-neutral" style="margin-left:4px;">${escapeHtml(st.code)}</span>
              <span style="font-size:12px;color:var(--ink-light);margin-left:4px;">${escapeHtml(st.grade)}</span>
              <div style="font-size:12px;color:var(--ink-muted);">错题 ${st.mistakeTotal || 0} 道（待攻克 ${st.mistakeUnmastered || 0}）</div>
            </div>
            <div class="action-row">
              <button class="btn btn-sm btn-outline" data-edit-st="${st.id}">编辑</button>
              <button class="btn btn-sm btn-outline" data-del-st="${st.id}" style="color:var(--danger);border-color:#fecdd3;">删除</button>
            </div>
          </div>
        `).join('') : '<div style="font-size:13px;color:var(--ink-light);">暂无学生，请点击右上角「+ 新增学生」</div>'}
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <h3 style="margin:0 0 10px;font-size:16px;">⚙️ 工作台与 AI 接口设置</h3>
        <div class="grid-2">
          <div class="field">
            <label>工作室名称</label>
            <input type="text" id="set-name" value="${escapeHtml(s.studioName || '')}" />
          </div>
          <div class="field">
            <label>修改教师口令（留空不改）</label>
            <input type="password" id="set-pin" placeholder="至少4位字符" />
          </div>
        </div>
        <div class="grid-2">
          <div class="field">
            <label>视觉与总结主渠道（识图转换 / 错题总结 / 兜底）</label>
            <select id="set-ai-provider">
              <option value="gemini" ${s.aiProvider !== 'openai_compat' ? 'selected' : ''}>Google Gemini（免费层）</option>
              <option value="openai_compat" ${s.aiProvider === 'openai_compat' ? 'selected' : ''}>OpenAI 兼容接口（千问/豆包等）</option>
            </select>
          </div>
          <div class="field">
            <label>Gemini / 视觉模型名称</label>
            <input type="text" id="set-ai-model" value="${escapeHtml(s.aiModel || 'gemini-3.5-flash')}" />
          </div>
        </div>
        <div class="field" id="set-baseurl-wrap" style="display:${s.aiProvider === 'openai_compat' ? 'block' : 'none'};">
          <label>兼容接口 Base URL</label>
          <input type="text" id="set-ai-baseurl" value="${escapeHtml(s.aiBaseUrl || '')}" />
        </div>
        <div class="grid-2">
          <div class="field">
            <label>Gemini API Key（${s.hasAiKey ? `已配置 ${escapeHtml(s.maskedAiKey)}` : '未配置'}，留空不改）</label>
            <input type="password" id="set-ai-key" placeholder="输入新密钥替换..." />
          </div>
          <div class="field">
            <label>学生每日 AI 拍题限额</label>
            <input type="number" id="set-ai-limit" value="${s.dailyAiLimit || 15}" min="1" max="100" />
          </div>
        </div>
        <div class="card-soft" style="margin:10px 0 12px;">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;">
            <div style="font-weight:700;font-size:13.5px;">🧠 DeepSeek 解析引擎（无图题解析与追问，带图题由 Gemini 看原图直解，余额耗尽自动切回 Gemini）</div>
            <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer;margin:0;">
              <input type="checkbox" id="set-ds-enabled" ${s.deepseekEnabled ? 'checked' : ''} />
              启用 DeepSeek
            </label>
          </div>
          <div class="grid-2">
            <div class="field">
              <label>DeepSeek 模型名称</label>
              <input type="text" id="set-ds-model" value="${escapeHtml(s.deepseekModel || 'deepseek-chat')}" />
            </div>
            <div class="field">
              <label>DeepSeek Base URL</label>
              <input type="text" id="set-ds-baseurl" value="${escapeHtml(s.deepseekBaseUrl || 'https://api.deepseek.com')}" />
            </div>
          </div>
          <div class="field" style="margin-bottom:0;">
            <label>DeepSeek API Key（${s.hasDeepseekKey ? `已配置 ${escapeHtml(s.maskedDeepseekKey)}` : '未配置'}，留空不改）</label>
            <input type="password" id="set-ds-key" placeholder="输入 sk-... 密钥替换..." />
          </div>
        </div>
        <div class="action-row">
          <button class="btn btn-primary" id="btn-save-settings">💾 保存设置</button>
          <button class="btn btn-outline" id="btn-test-ai">🧪 测试 AI 连通性</button>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 10px;font-size:16px;">📦 数据备份与数据库整理</h3>
        <div class="action-row" style="margin-bottom:14px;">
          <button class="btn btn-primary" id="btn-export-json">⬇️ 导出完整 JSON 备份</button>
          <label class="btn btn-outline" style="margin:0;cursor:pointer;">
            ⬆️ 导入恢复备份
            <input type="file" id="inp-restore-json" accept="application/json" style="display:none;" />
          </label>
        </div>
        <div class="card-soft">
          <div style="font-weight:700;font-size:13.5px;margin-bottom:4px;">🧹 清理旧演示数据</div>
          <div style="font-size:12.5px;color:var(--ink-muted);margin-bottom:10px;">
            一键清空旧版遗留的示例学生（林知夏/周子昂/陈思远）、旧示例母题与卡片，保留您的真实学生与新整理考点。
          </div>
          <button class="btn btn-sm btn-warn" id="btn-clean-demo">🧹 立即清理旧演示数据</button>
        </div>
      </div>
    </div>
  `;

  main.querySelector('#btn-copy-url').addEventListener('click', () => {
    if (!sysInfo?.primaryUrl) return;
    navigator.clipboard.writeText(sysInfo.primaryUrl).then(() => toast('网址已复制', 'success')).catch(() => {});
  });

  main.querySelector('#btn-add-stu').addEventListener('click', () => openStudentEditModal(ctx, null));
  main.querySelectorAll('[data-edit-st]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const st = students.find((x) => x.id === Number(btn.dataset.editSt));
      if (st) openStudentEditModal(ctx, st);
    });
  });
  main.querySelectorAll('[data-del-st]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('删除学生将同时删除其名下错题与总结，确定继续吗？')) return;
      try {
        await api(`/api/teacher/students/${btn.dataset.delSt}`, { method: 'DELETE' });
        toast('已删除学生', 'info');
        await reloadOverview();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  });

  const providerSel = main.querySelector('#set-ai-provider');
  providerSel.addEventListener('change', () => {
    const isCompat = providerSel.value === 'openai_compat';
    main.querySelector('#set-baseurl-wrap').style.display = isCompat ? 'block' : 'none';
  });

  main.querySelector('#btn-save-settings').addEventListener('click', async () => {
    try {
      await api('/api/teacher/settings', {
        method: 'POST',
        body: {
          studioName: main.querySelector('#set-name').value.trim(),
          newPin: main.querySelector('#set-pin').value.trim(),
          aiProvider: main.querySelector('#set-ai-provider').value,
          aiBaseUrl: main.querySelector('#set-ai-baseurl').value.trim(),
          aiModel: main.querySelector('#set-ai-model').value.trim(),
          aiApiKey: main.querySelector('#set-ai-key').value.trim(),
          dailyAiLimit: Number(main.querySelector('#set-ai-limit').value || 15),
          deepseekEnabled: main.querySelector('#set-ds-enabled').checked,
          deepseekModel: main.querySelector('#set-ds-model').value.trim(),
          deepseekBaseUrl: main.querySelector('#set-ds-baseurl').value.trim(),
          deepseekApiKey: main.querySelector('#set-ds-key').value.trim(),
        },
      });
      toast('设置已保存', 'success');
      await reloadOverview();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  main.querySelector('#btn-test-ai').addEventListener('click', async () => {
    const btn = main.querySelector('#btn-test-ai');
    btn.disabled = true;
    btn.textContent = '测试中...';
    try {
      const res = await api('/api/teacher/ai-test', { method: 'POST' });
      toast(`连通成功：${res.usedModel}（${res.latencyMs}ms）`, 'success');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '🧪 测试 AI 连通性';
    }
  });

  main.querySelector('#btn-export-json').addEventListener('click', async () => {
    try {
      const res = await api('/api/teacher/backup');
      const blob = new Blob([JSON.stringify(res.backup, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `shulihua-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      toast('备份文件已开始下载', 'success');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  main.querySelector('#inp-restore-json').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    if (!confirm('导入备份将覆盖当前数据库内容，确定继续吗？')) return;
    try {
      const parsed = JSON.parse(await f.text());
      await api('/api/teacher/restore', { method: 'POST', body: { backup: parsed } });
      toast('数据恢复成功！', 'success');
      await reloadOverview();
    } catch (err) {
      toast(`恢复失败：${err.message}`, 'error');
    }
  });

  main.querySelector('#btn-clean-demo').addEventListener('click', async () => {
    if (!confirm('将清空旧版演示学生（林知夏/周子昂/陈思远）及旧示例母题/卡片，不会影响其他真实学生。确定执行？')) return;
    try {
      const res = await api('/api/teacher/clean-workspace', {
        method: 'POST',
        body: { clearDemoStudents: true },
      });
      toast(`清理完成（已移除 ${res.deletedDemoCount} 位演示学生与全部旧示例数据）`, 'success');
      await reloadOverview();
    } catch (err) {
      toast(err.message, 'error');
    }
  });
}

function openStudentEditModal(ctx, existing) {
  const { api, openModal, toast, reloadOverview } = ctx;
  const st = existing || { code: '', name: '', grade: '高三', subjects: '数学·物理·化学', target_score: '', teacher_note: '' };

  openModal(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
      <h3 style="margin:0;">${existing ? '✏️ 编辑学生' : '+ 新增学生'}</h3>
      <button class="btn btn-sm btn-outline" id="ste-close">关闭</button>
    </div>

    <div class="grid-2">
      <div class="field">
        <label>学生口令（如 S01）</label>
        <input type="text" id="ste-code" value="${escapeHtml(st.code)}" style="text-transform:uppercase;" />
      </div>
      <div class="field">
        <label>学生姓名</label>
        <input type="text" id="ste-name" value="${escapeHtml(st.name)}" />
      </div>
    </div>
    <div class="grid-2">
      <div class="field">
        <label>年级</label>
        <input type="text" id="ste-grade" value="${escapeHtml(st.grade)}" />
      </div>
      <div class="field">
        <label>辅导科目</label>
        <input type="text" id="ste-subj" value="${escapeHtml(st.subjects)}" />
      </div>
    </div>
    <div class="field">
      <label>老师叮嘱（学生进入考点页时置顶显示，可选）</label>
      <textarea id="ste-note">${escapeHtml(st.teacher_note || '')}</textarea>
    </div>
    <div style="display:flex;justify-content:flex-end;">
      <button class="btn btn-primary" id="ste-save">💾 保存学生</button>
    </div>
  `, (panel) => {
    panel.querySelector('#ste-close').addEventListener('click', () => openModal(null));
    panel.querySelector('#ste-save').addEventListener('click', async () => {
      const code = panel.querySelector('#ste-code').value.trim().toUpperCase();
      const name = panel.querySelector('#ste-name').value.trim();
      if (!code || !name) return toast('口令和姓名不能为空', 'error');
      const btn = panel.querySelector('#ste-save');
      btn.disabled = true;
      try {
        await api('/api/teacher/students', {
          method: 'POST',
          body: {
            id: existing?.id || undefined,
            code,
            name,
            grade: panel.querySelector('#ste-grade').value.trim() || '高三',
            subjects: panel.querySelector('#ste-subj').value.trim() || '数学·物理·化学',
            teacher_note: panel.querySelector('#ste-note').value.trim(),
          },
        });
        openModal(null);
        toast('学生信息已保存', 'success');
        await reloadOverview();
      } catch (err) {
        toast(err.message, 'error');
        btn.disabled = false;
      }
    });
  });
}
