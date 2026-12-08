import { escapeHtml, formatRichText, renderMath, subjectBadge } from './math-render.js';
import { compressImageFile } from './student-views.js';

export function renderTeacherShell(appRoot, ctx) {
  const { overview, sysInfo, activeTab, setTab, onLogout } = ctx;

  appRoot.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <img src="/icons/icon-192.png" alt="Logo" />
          <div>
            <div class="brand-title">${escapeHtml(overview.studioName)} · 教师督学工作台</div>
            <div class="brand-sub">共 ${overview.students.length} 名学生 · ${overview.problems.length} 道母题 · ${overview.storageMode === 'turso' ? '☁️ 云端 Turso 持久化' : '💾 本地 SQLite'}</div>
          </div>
        </div>
        <div class="topbar-actions">
          <button class="btn btn-sm btn-ghost" id="btn-teacher-refresh">↻ 刷新</button>
          <button class="btn btn-sm btn-ghost" id="btn-teacher-logout">退出教师端</button>
        </div>
      </div>
    </header>

    <main class="main-wrap teacher-mode">
      <div class="teacher-tabs no-print">
        <button class="tab-pill ${activeTab === 'overview' ? 'active' : ''}" data-tt="overview">📊 督学总览 &amp; 扫码</button>
        <button class="tab-pill ${activeTab === 'mistakes' ? 'active' : ''}" data-tt="mistakes">📸 学生AI错题(${(overview.studentMistakes || []).length})</button>
        <button class="tab-pill ${activeTab === 'assign' ? 'active' : ''}" data-tt="assign">🚀 派单 &amp; 学生管理</button>
        <button class="tab-pill ${activeTab === 'author' ? 'active' : ''}" data-tt="author">✍️ 录题 / 录语音 / AI拆题</button>
        <button class="tab-pill ${activeTab === 'report' ? 'active' : ''}" data-tt="report">📄 家长学情周报</button>
        <button class="tab-pill ${activeTab === 'settings' ? 'active' : ''}" data-tt="settings">⚙️ 设置与备份</button>
      </div>
      <div id="teacher-main"></div>
    </main>
  `;

  appRoot.querySelector('#btn-teacher-logout').addEventListener('click', onLogout);
  appRoot.querySelector('#btn-teacher-refresh').addEventListener('click', () => ctx.reloadOverview());
  appRoot.querySelectorAll('[data-tt]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tt)));

  const main = appRoot.querySelector('#teacher-main');
  if (activeTab === 'overview') renderTeacherOverview(main, ctx);
  else if (activeTab === 'mistakes') renderTeacherMistakesMonitor(main, ctx);
  else if (activeTab === 'assign') renderTeacherAssign(main, ctx);
  else if (activeTab === 'author') renderTeacherAuthor(main, ctx);
  else if (activeTab === 'report') renderTeacherReport(main, ctx);
  else if (activeTab === 'settings') renderTeacherSettings(main, ctx);
}

function renderTeacherOverview(main, ctx) {
  const { overview, sysInfo, api, toast, setTab } = ctx;
  const probMap = new Map(overview.problems.map((p) => [p.id, p]));
  const cardMap = new Map(overview.cards.map((c) => [c.id, c]));

  main.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <h3 style="margin:0 0 8px;">📱 手机当面扫码上桌（免上架）</h3>
        <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;">
          <img src="${sysInfo.qrDataUrl}" alt="扫码二维码" style="width:142px;height:142px;border-radius:12px;border:1px solid var(--border);" />
          <div style="flex:1;min-width:190px;font-size:13px;line-height:1.7;">
            <div><strong>${sysInfo.primaryUrl.startsWith('https://') ? '云端直连地址：' : '局域网直连地址：'}</strong><br/><code>${escapeHtml(sysInfo.primaryUrl)}</code></div>
            <div style="margin-top:6px;color:var(--ink-muted);">
              ${sysInfo.primaryUrl.startsWith('https://')
                ? '学生无论在家还是在学校，手机 4G/5G/Wi-Fi 扫码打开后，在 Safari/Chrome 点<strong>「添加到主屏幕」</strong>即可 24 小时随身练习！'
                : '让电脑与学生手机连同一个 Wi-Fi（或电脑开热点），微信/相机扫码后在 Safari/Chrome 点<strong>「添加到主屏幕」</strong>即可在桌面运行，断网也能做完本周全部任务！'}
            </div>
          </div>
        </div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 10px;">👨‍🎓 在管学生督学看板</h3>
        ${overview.students.map((s) => `
          <div class="card-soft" style="margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div>
              <strong>${escapeHtml(s.name)}</strong> <span class="badge badge-neutral">${escapeHtml(s.code)}</span>
              <div style="font-size:12px;color:var(--ink-muted);margin-top:2px;">
                🔥 连胜 ${s.streak_days} 天 · 今日待完成 ${s.pendingCount} 项 · 今日已完成 ${s.doneTodayCount} 项
              </div>
            </div>
            <div style="display:flex;gap:6px;">
              <button class="btn btn-sm btn-primary" data-go-assign="${s.id}">派单</button>
              <button class="btn btn-sm btn-outline" data-go-report="${s.id}">周报</button>
            </div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 10px;">🖍️ 学生作答与手写草稿批阅队列</h3>
      ${overview.recentSubmissions.length === 0 ? '<p style="color:var(--ink-light);font-size:13px;">暂无学生提交记录</p>' : ''}
      ${overview.recentSubmissions.map((sub) => {
        const item = sub.item_type === 'problem' ? probMap.get(sub.item_id) : cardMap.get(sub.item_id);
        const title = item ? (item.title || item.front.slice(0, 40)) : `#${sub.item_id}`;
        let tags = [];
        try { tags = JSON.parse(sub.error_tags || '[]'); } catch {}
        return `
          <div class="card-soft" style="margin-bottom:10px;" data-sub-id="${sub.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:6px;">
              <div>
                <strong>${escapeHtml(sub.student_name)}</strong>（${escapeHtml(sub.student_code)}）·
                <span>${escapeHtml(title)}</span>
              </div>
              <div style="display:flex;gap:6px;align-items:center;">
                <span class="badge ${sub.mastery === 'easy' ? 'badge-success' : (sub.mastery === 'hard' ? 'badge-danger' : 'badge-warn')}">
                  ${sub.mastery === 'easy' ? '秒解' : (sub.mastery === 'hard' ? '未做出' : '卡顿/看锦囊')} · 锦囊${sub.hints_used}级
                </span>
                <span style="font-size:12px;color:var(--ink-light);">${escapeHtml(sub.completed_at)}</span>
              </div>
            </div>
            ${tags.length ? `<div style="margin-top:6px;font-size:12px;color:var(--danger);">错因标签：${tags.map(escapeHtml).join('、')}</div>` : ''}
            ${sub.student_note ? `<div style="margin-top:4px;font-size:13px;">学生自评：${escapeHtml(sub.student_note)}</div>` : ''}
            ${sub.scratch_image ? `<div><img class="img-preview" src="${escapeHtml(sub.scratch_image)}" alt="手写草稿" /></div>` : ''}
            <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap;">
              <input type="text" class="fb-input" placeholder="输入老师红笔批注（如：定义域 x>0 忘写，重做！）" value="${escapeHtml(sub.teacher_feedback || '')}" style="flex:1;min-width:200px;" />
              <button class="btn btn-sm btn-primary btn-save-fb" data-redo="0">保存批注</button>
              <button class="btn btn-sm btn-danger btn-save-fb" data-redo="1">批注并打回今日重做</button>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  main.querySelectorAll('[data-go-assign]').forEach((b) => b.addEventListener('click', () => {
    ctx.setSelectedStudentId?.(Number(b.dataset.goAssign));
    setTab('assign');
  }));
  main.querySelectorAll('[data-go-report]').forEach((b) => b.addEventListener('click', () => {
    ctx.setSelectedStudentId?.(Number(b.dataset.goReport));
    setTab('report');
  }));

  main.querySelectorAll('.btn-save-fb').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const box = btn.closest('[data-sub-id]');
      const assignmentId = Number(box.dataset.subId);
      const teacherFeedback = box.querySelector('.fb-input').value.trim();
      const requireRedo = btn.dataset.redo === '1';
      await api('/api/teacher/feedback', {
        method: 'POST',
        body: { assignmentId, teacherFeedback, requireRedo },
      });
      toast(requireRedo ? '已打回学生今日待办并附上批注' : '已保存老师批注', 'success');
      ctx.reloadOverview();
    });
  });
}

function renderTeacherAssign(main, ctx) {
  const { overview, api, toast } = ctx;
  let studentId = ctx.selectedStudentId || overview.students[0]?.id || 0;
  let editingStudent = null;
  let subjFilter = 'all';
  const selectedItems = new Map(); // key "problem:1" -> { itemType, itemId }

  const draw = () => {
    const activeStudent = overview.students.find((s) => s.id === studentId) || overview.students[0];
    if (activeStudent) studentId = activeStudent.id;

    const probs = overview.problems.filter((p) => subjFilter === 'all' || p.subject === subjFilter);
    const cards = overview.cards.filter((c) => subjFilter === 'all' || c.subject === subjFilter);

    main.innerHTML = `
      <div class="grid-2">
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
            <h3 style="margin:0;">👨‍🎓 学生档案与叮嘱设置</h3>
            <button class="btn btn-sm btn-primary" id="btn-new-student">+ 新增学生</button>
          </div>
          <div class="field">
            <label>选择当前操作学生</label>
            <select id="assign-student-sel">
              ${overview.students.map((s) => `<option value="${s.id}" ${s.id === studentId ? 'selected' : ''}>${escapeHtml(s.name)} (${escapeHtml(s.code)}) - ${escapeHtml(s.grade)}</option>`).join('')}
            </select>
          </div>
          ${activeStudent ? `
            <div class="card-soft" style="font-size:13px;">
              <div><strong>目标：</strong>${escapeHtml(activeStudent.target_score || '未填')}</div>
              <div><strong>下次课：</strong>${escapeHtml(activeStudent.next_lesson_at || '未填')}</div>
              <div style="margin-top:4px;"><strong>专属叮嘱：</strong>${escapeHtml(activeStudent.teacher_note || '暂无')}</div>
              <div style="margin-top:8px;display:flex;gap:8px;">
                <button class="btn btn-sm btn-outline" id="btn-edit-student">编辑该生档案/叮嘱</button>
                <button class="btn btn-sm btn-danger" id="btn-del-student">删除学生</button>
              </div>
            </div>
          ` : ''}

          <div id="student-form-box" style="margin-top:12px;display:${editingStudent ? 'block' : 'none'};">
            ${editingStudent ? `
              <div class="card-soft">
                <h4 style="margin:0 0 8px;">${editingStudent.id ? '编辑学生' : '新增学生'}</h4>
                <div class="grid-2">
                  <div class="field"><label>登录口令 (如 S03)</label><input type="text" id="sf-code" value="${escapeHtml(editingStudent.code || '')}" /></div>
                  <div class="field"><label>学生姓名</label><input type="text" id="sf-name" value="${escapeHtml(editingStudent.name || '')}" /></div>
                </div>
                <div class="grid-2">
                  <div class="field"><label>年级/阶段</label><input type="text" id="sf-grade" value="${escapeHtml(editingStudent.grade || '高三')}" /></div>
                  <div class="field"><label>下次上课时间</label><input type="text" id="sf-next" value="${escapeHtml(editingStudent.next_lesson_at || '')}" placeholder="如 2026-12-12 19:00" /></div>
                </div>
                <div class="field"><label>目标分数</label><input type="text" id="sf-target" value="${escapeHtml(editingStudent.target_score || '')}" /></div>
                <div class="field"><label>老师主页叮嘱</label><textarea id="sf-note">${escapeHtml(editingStudent.teacher_note || '')}</textarea></div>
                <div style="display:flex;gap:8px;">
                  <button class="btn btn-sm btn-primary" id="sf-save">保存档案</button>
                  <button class="btn btn-sm btn-secondary" id="sf-cancel">取消</button>
                </div>
              </div>
            ` : ''}
          </div>
        </div>

        <div class="card">
          <h3 style="margin:0 0 8px;">🚀 课后 30 秒一键派单（已选 <span id="sel-cnt">${selectedItems.size}</span> 项）</h3>
          <div class="grid-2" style="margin-bottom:10px;">
            <div class="field" style="margin:0;">
              <label>智能均分排期</label>
              <select id="assign-span">
                <option value="1">全部安排在今天</option>
                <option value="3">智能均分到未来 3 天</option>
                <option value="5" selected>智能均分到课后 5 天（推荐）</option>
                <option value="7">智能均分到整周 7 天</option>
              </select>
            </div>
            <div class="field" style="margin:0;display:flex;align-items:flex-end;">
              <button class="btn btn-primary btn-block" id="btn-do-assign">下发微任务给学生</button>
            </div>
          </div>

          <div style="display:flex;gap:6px;margin-bottom:8px;flex-wrap:wrap;">
            <button class="tab-pill ${subjFilter === 'all' ? 'active' : ''}" data-af="all">全科</button>
            <button class="tab-pill ${subjFilter === 'math' ? 'active' : ''}" data-af="math">数学</button>
            <button class="tab-pill ${subjFilter === 'physics' ? 'active' : ''}" data-af="physics">物理</button>
            <button class="tab-pill ${subjFilter === 'chemistry' ? 'active' : ''}" data-af="chemistry">化学</button>
          </div>

          <div style="max-height:380px;overflow-y:auto;border:1px solid var(--border);border-radius:10px;padding:8px;">
            <div style="font-size:12px;font-weight:700;color:var(--ink-muted);margin:4px 0;">📘 母题模型 (${probs.length})</div>
            ${probs.map((p) => {
              const key = `problem:${p.id}`;
              return `<label style="display:flex;align-items:center;gap:8px;padding:6px 4px;border-bottom:1px dashed var(--border);cursor:pointer;font-size:13px;">
                <input type="checkbox" class="assign-chk" data-type="problem" data-id="${p.id}" ${selectedItems.has(key) ? 'checked' : ''} />
                ${subjectBadge(p.subject)}
                <span style="flex:1;">${escapeHtml(p.title)}</span>
              </label>`;
            }).join('')}
            <div style="font-size:12px;font-weight:700;color:var(--ink-muted);margin:10px 0 4px;">⚡ 排雷与二级结论卡 (${cards.length})</div>
            ${cards.map((c) => {
              const key = `card:${c.id}`;
              return `<label style="display:flex;align-items:center;gap:8px;padding:6px 4px;border-bottom:1px dashed var(--border);cursor:pointer;font-size:13px;">
                <input type="checkbox" class="assign-chk" data-type="card" data-id="${c.id}" ${selectedItems.has(key) ? 'checked' : ''} />
                ${subjectBadge(c.subject)}
                <span style="flex:1;">${escapeHtml(c.front.replace(/\$/g, '').slice(0, 42))}</span>
              </label>`;
            }).join('')}
          </div>
        </div>
      </div>
    `;

    main.querySelector('#assign-student-sel').addEventListener('change', (e) => {
      studentId = Number(e.target.value);
      ctx.setSelectedStudentId?.(studentId);
      editingStudent = null;
      draw();
    });
    main.querySelector('#btn-new-student').addEventListener('click', () => {
      editingStudent = { code: `S0${overview.students.length + 1}`, name: '', grade: '高三' };
      draw();
    });
    main.querySelector('#btn-edit-student')?.addEventListener('click', () => {
      editingStudent = { ...activeStudent };
      draw();
    });
    main.querySelector('#btn-del-student')?.addEventListener('click', async () => {
      if (!confirm(`确定删除学生 ${activeStudent.name} 及其任务记录？`)) return;
      await api(`/api/teacher/students/${activeStudent.id}`, { method: 'DELETE' });
      ctx.setSelectedStudentId?.(null);
      toast('已删除学生', 'success');
      ctx.reloadOverview();
    });
    main.querySelector('#sf-cancel')?.addEventListener('click', () => { editingStudent = null; draw(); });
    main.querySelector('#sf-save')?.addEventListener('click', async () => {
      const saved = await api('/api/teacher/students', {
        method: 'POST',
        body: {
          id: editingStudent.id,
          code: main.querySelector('#sf-code').value,
          name: main.querySelector('#sf-name').value,
          grade: main.querySelector('#sf-grade').value,
          next_lesson_at: main.querySelector('#sf-next').value,
          target_score: main.querySelector('#sf-target').value,
          teacher_note: main.querySelector('#sf-note').value,
        },
      });
      if (saved?.id) ctx.setSelectedStudentId?.(Number(saved.id));
      toast('学生档案已保存', 'success');
      editingStudent = null;
      ctx.reloadOverview();
    });

    main.querySelectorAll('[data-af]').forEach((b) => b.addEventListener('click', () => { subjFilter = b.dataset.af; draw(); }));
    main.querySelectorAll('.assign-chk').forEach((chk) => chk.addEventListener('change', () => {
      const key = `${chk.dataset.type}:${chk.dataset.id}`;
      if (chk.checked) selectedItems.set(key, { itemType: chk.dataset.type, itemId: Number(chk.dataset.id) });
      else selectedItems.delete(key);
      main.querySelector('#sel-cnt').textContent = String(selectedItems.size);
    }));

    main.querySelector('#btn-do-assign').addEventListener('click', async () => {
      if (!activeStudent || selectedItems.size === 0) {
        return toast('请先勾选至少一道母题或排雷卡', 'error');
      }
      const daysSpan = Number(main.querySelector('#assign-span').value);
      await api('/api/teacher/assign', {
        method: 'POST',
        body: {
          studentId: activeStudent.id,
          daysSpan,
          items: Array.from(selectedItems.values()),
        },
      });
      toast(`已成功将 ${selectedItems.size} 项任务均分排期给 ${activeStudent.name}！`, 'success');
      selectedItems.clear();
      ctx.reloadOverview();
    });
  };
  draw();
}

function renderTeacherAuthor(main, ctx) {
  const { overview, api, toast } = ctx;
  let mode = 'problem'; // 'problem' | 'card'
  let editingProb = null;
  let audioBase64 = '';
  let stemImageBase64 = '';
  let mediaRecorder = null;
  let activeFieldId = 'pr-stem';

  const SYMBOLS = [
    { label: '行内$', insert: '$$', cursorOffset: 1 },
    { label: '居中$$', insert: '\n$$\n\n$$\n', cursorOffset: 4 },
    { label: '分式', insert: '\\frac{}{}', cursorOffset: 6 },
    { label: '根号', insert: '\\sqrt{}', cursorOffset: 6 },
    { label: '化学式\\ce', insert: '\\ce{}', cursorOffset: 4 },
    { label: '可逆号', insert: '\\ce{ <=> }', cursorOffset: 8 },
    { label: '向量', insert: '\\vec{a}', cursorOffset: 7 },
    { label: '方程组', insert: '\\begin{cases}  \\\\  \\end{cases}', cursorOffset: 15 },
    { label: 'Δ', insert: '\\Delta ', cursorOffset: 7 },
  ];

  const draw = () => {
    const p = editingProb || {
      subject: 'math', grade_tag: '高三', model_name: '', title: '', difficulty: 3,
      stem: '', hint1: '', hint2: '', solution: '', answer_check: '', pitfalls: '', lab_link: '',
    };

    main.innerHTML = `
      <div style="display:flex;gap:8px;margin-bottom:12px;">
        <button class="btn btn-sm ${mode === 'problem' ? 'btn-primary' : 'btn-outline'}" id="am-prob">📘 录入/编辑母题（带三步锦囊与语音）</button>
        <button class="btn btn-sm ${mode === 'card' ? 'btn-primary' : 'btn-outline'}" id="am-card">⚡ 录入排雷真伪卡 / 二级结论</button>
      </div>

      ${mode === 'problem' ? `
        <div class="grid-2">
          <div class="card">
            <h3 style="margin:0 0 8px;">${p.id ? '✏️ 编辑母题 #' + p.id : '➕ 极速录入新母题'}</h3>

            <div class="card-soft" style="margin-bottom:12px;">
              <div style="font-size:13px;font-weight:700;margin-bottom:6px;">🤖 AI 拍题/文字一键拆成三步锦囊</div>
              <textarea id="ai-raw-text" placeholder="粘贴题目文字，或下方选一张拍题照片..." style="min-height:56px;"></textarea>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px;">
                <label class="btn btn-sm btn-outline" style="cursor:pointer;">
                  📷 选拍题照片 <input type="file" id="ai-img-file" accept="image/*" style="display:none;" />
                </label>
                <button class="btn btn-sm btn-primary" id="btn-ai-parse">✨ AI 接口自动填表</button>
                <button class="btn btn-sm btn-secondary" id="btn-copy-prompt">📋 复制免Key拆题提示词</button>
                <button class="btn btn-sm btn-outline" id="btn-import-json">📥 粘贴JSON导入</button>
              </div>
            </div>

            <div class="grid-3">
              <div class="field"><label>学科</label>
                <select id="pr-subj">
                  <option value="math" ${p.subject === 'math' ? 'selected' : ''}>数学</option>
                  <option value="physics" ${p.subject === 'physics' ? 'selected' : ''}>物理</option>
                  <option value="chemistry" ${p.subject === 'chemistry' ? 'selected' : ''}>化学</option>
                </select>
              </div>
              <div class="field"><label>年级</label><input type="text" id="pr-grade" value="${escapeHtml(p.grade_tag)}" /></div>
              <div class="field"><label>难度(1-5)</label><input type="number" id="pr-diff" min="1" max="5" value="${p.difficulty}" /></div>
            </div>

            <div class="grid-2">
              <div class="field"><label>母题模型标签</label><input type="text" id="pr-model" value="${escapeHtml(p.model_name)}" placeholder="如：导数同构 / 板块传送带" /></div>
              <div class="field"><label>关联动态实验室</label>
                <select id="pr-lab">
                  <option value="">不关联</option>
                  <option value="math-tangent" ${p.lab_link === 'math-tangent' ? 'selected' : ''}>数学：指对放缩&amp;三角平移</option>
                  <option value="phys-magnetic" ${p.lab_link === 'phys-magnetic' ? 'selected' : ''}>物理：有界磁场放缩圆</option>
                  <option value="chem-equilibrium" ${p.lab_link === 'chem-equilibrium' ? 'selected' : ''}>化学：合成氨速率v-t图像</option>
                </select>
              </div>
            </div>

            <div class="field"><label>母题标题</label><input type="text" id="pr-title" value="${escapeHtml(p.title)}" /></div>

            <div style="font-size:12px;font-weight:700;color:var(--ink-muted);margin-bottom:4px;">快捷符号插入（自动插入当前光标所在框）：</div>
            <div class="sym-bar">
              ${SYMBOLS.map((s, idx) => `<button type="button" class="sym-btn" data-sym="${idx}">${escapeHtml(s.label)}</button>`).join('')}
            </div>

            <div class="field"><label>题干内容（支持 $公式$ 与 \\ce{化学式}）</label><textarea id="pr-stem">${escapeHtml(p.stem)}</textarea></div>
            <div class="field"><label>💡 锦囊 1：破题信号翻译</label><textarea id="pr-h1" style="min-height:60px;">${escapeHtml(p.hint1)}</textarea></div>
            <div class="field"><label>🧭 锦囊 2：核心列式与避坑提示</label><textarea id="pr-h2" style="min-height:60px;">${escapeHtml(p.hint2)}</textarea></div>
            <div class="field"><label>📝 锦囊 3：高考满分完整解析</label><textarea id="pr-sol">${escapeHtml(p.solution)}</textarea></div>
            <div class="grid-2">
              <div class="field"><label>核对简明答案</label><input type="text" id="pr-ans" value="${escapeHtml(p.answer_check || '')}" /></div>
              <div class="field"><label>易错点警示</label><input type="text" id="pr-pit" value="${escapeHtml(p.pitfalls || '')}" /></div>
            </div>

            <div class="card-soft" style="margin-bottom:12px;">
              <div style="font-size:13px;font-weight:700;margin-bottom:6px;">🎙️ 录制或上传老师 40 秒语音点拨</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                <button type="button" class="btn btn-sm btn-danger" id="btn-rec-toggle">🎙️ 开始录音</button>
                <label class="btn btn-sm btn-outline" style="cursor:pointer;">
                  📁 上传音频文件 <input type="file" id="pr-audio-file" accept="audio/*" style="display:none;" />
                </label>
                <span id="audio-status" style="font-size:12px;color:var(--ink-muted);">${p.audio_url ? '已有语音点拨' : '未录制'}</span>
              </div>
              <div id="audio-preview-box">${p.audio_url ? `<audio controls src="${escapeHtml(p.audio_url)}" style="width:100%;margin-top:8px;"></audio>` : ''}</div>
            </div>

            <div style="display:flex;gap:8px;">
              <button class="btn btn-primary" style="flex:1;" id="btn-save-prob">💾 保存母题到题库</button>
              ${p.id ? `<button class="btn btn-secondary" id="btn-reset-prob">取消编辑</button>` : ''}
            </div>
          </div>

          <div>
            <div class="card">
              <h3 style="margin:0 0 8px;">👁️ 手机端公式实时渲染预览</h3>
              <div id="live-math-preview" class="stem-box" style="min-height:140px;"></div>
            </div>

            <div class="card">
              <h3 style="margin:0 0 10px;">📚 已有母题库 (${overview.problems.length})</h3>
              <div style="max-height:420px;overflow-y:auto;">
                ${overview.problems.map((item) => `
                  <div class="card-soft" style="margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
                    <div style="min-width:0;">
                      ${subjectBadge(item.subject)} <strong>${escapeHtml(item.title)}</strong>
                      <div style="font-size:12px;color:var(--ink-muted);">${escapeHtml(item.model_name)} ${item.audio_url ? '🎙️' : ''}</div>
                    </div>
                    <div style="display:flex;gap:6px;flex-shrink:0;">
                      <button class="btn btn-sm btn-outline" data-edit-prob="${item.id}">编辑</button>
                      <button class="btn btn-sm btn-danger" data-del-prob="${item.id}">删</button>
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
          </div>
        </div>
      ` : `
        <div class="grid-2">
          <div class="card">
            <h3 style="margin:0 0 10px;">⚡ 新增排雷快刷卡 / 二级结论</h3>
            <div class="grid-2">
              <div class="field"><label>学科</label>
                <select id="cd-subj"><option value="math">数学</option><option value="physics">物理</option><option value="chemistry">化学</option></select>
              </div>
              <div class="field"><label>卡片类型</label>
                <select id="cd-type"><option value="pitfall_tf">真伪快判卡</option><option value="formula_dict">二级结论避坑词典</option></select>
              </div>
            </div>
            <div class="grid-2">
              <div class="field"><label>考点分类</label><input type="text" id="cd-cat" placeholder="如：阿伏伽德罗常数 / 电磁感应" /></div>
              <div class="field"><label>真伪属性（真伪卡必填）</label>
                <select id="cd-true"><option value="0">❌ 假命题（有坑）</option><option value="1">⭕ 真命题（正确）</option></select>
              </div>
            </div>
            <div class="field"><label>正面题目/结论标题</label><textarea id="cd-front"></textarea></div>
            <div class="field"><label>背面结论与解析</label><textarea id="cd-back"></textarea></div>
            <div class="field"><label>🚨 红字严苛适用前提</label><input type="text" id="cd-pre" placeholder="如：仅适用于标况下气体！" /></div>
            <div class="field"><label>💣 高考设坑反例</label><input type="text" id="cd-trap" /></div>
            <button class="btn btn-primary btn-block" id="btn-save-card">💾 保存排雷卡片</button>
          </div>

          <div class="card">
            <h3 style="margin:0 0 10px;">⚡ 已有卡片 (${overview.cards.length})</h3>
            <div style="max-height:480px;overflow-y:auto;">
              ${overview.cards.map((c) => `
                <div class="card-soft" style="margin-bottom:8px;display:flex;justify-content:space-between;align-items:center;gap:8px;">
                  <div style="min-width:0;font-size:13px;">
                    ${subjectBadge(c.subject)} <span class="badge badge-neutral">${escapeHtml(c.category)}</span>
                    <div style="margin-top:4px;">${escapeHtml(c.front.slice(0, 50))}</div>
                  </div>
                  <button class="btn btn-sm btn-danger" data-del-card="${c.id}">删</button>
                </div>
              `).join('')}
            </div>
          </div>
        </div>
      `}
    `;

    main.querySelector('#am-prob').addEventListener('click', () => { mode = 'problem'; draw(); });
    main.querySelector('#am-card').addEventListener('click', () => { mode = 'card'; draw(); });

    if (mode === 'problem') {
      const updatePreview = () => {
        const prev = main.querySelector('#live-math-preview');
        const stemVal = main.querySelector('#pr-stem').value;
        const solVal = main.querySelector('#pr-sol').value;
        prev.innerHTML = `<strong>【题干预览】</strong><br/>${formatRichText(stemVal)}<hr style="border:none;border-top:1px dashed var(--border);margin:10px 0;"/><strong>【解析预览】</strong><br/>${formatRichText(solVal)}`;
        renderMath(prev);
      };
      updatePreview();

      ['pr-stem', 'pr-h1', 'pr-h2', 'pr-sol'].forEach((id) => {
        const el = main.querySelector(`#${id}`);
        el.addEventListener('focus', () => { activeFieldId = id; });
        el.addEventListener('input', updatePreview);
      });

      main.querySelectorAll('.sym-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const sym = SYMBOLS[Number(btn.dataset.sym)];
          const field = main.querySelector(`#${activeFieldId}`);
          const start = field.selectionStart || 0;
          const end = field.selectionEnd || 0;
          field.value = field.value.slice(0, start) + sym.insert + field.value.slice(end);
          field.focus();
          field.setSelectionRange(start + sym.cursorOffset, start + sym.cursorOffset);
          updatePreview();
        });
      });

      main.querySelector('#ai-img-file').addEventListener('change', async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        stemImageBase64 = await compressImageFile(f, 1280);
        toast('题目图片已加载，可点 AI 自动拆题', 'success');
      });

      const fillParsed = (parsed) => {
        if (parsed.subject) main.querySelector('#pr-subj').value = parsed.subject;
        if (parsed.grade_tag) main.querySelector('#pr-grade').value = parsed.grade_tag;
        if (parsed.difficulty) main.querySelector('#pr-diff').value = parsed.difficulty;
        if (parsed.model_name) main.querySelector('#pr-model').value = parsed.model_name;
        if (parsed.title) main.querySelector('#pr-title').value = parsed.title;
        if (parsed.stem) main.querySelector('#pr-stem').value = parsed.stem;
        if (parsed.hint1) main.querySelector('#pr-h1').value = parsed.hint1;
        if (parsed.hint2) main.querySelector('#pr-h2').value = parsed.hint2;
        if (parsed.solution) main.querySelector('#pr-sol').value = parsed.solution;
        if (parsed.answer_check) main.querySelector('#pr-ans').value = parsed.answer_check;
        if (parsed.pitfalls) main.querySelector('#pr-pit').value = parsed.pitfalls;
        updatePreview();
      };

      main.querySelector('#btn-ai-parse').addEventListener('click', async () => {
        const rawText = main.querySelector('#ai-raw-text').value.trim();
        try {
          const res = await api('/api/teacher/ai-parse', {
            method: 'POST',
            body: { rawText, imageBase64: stemImageBase64 },
          });
          fillParsed(res.parsed);
          toast('AI 拆题成功，已自动填入三步锦囊！', 'success');
        } catch (err) {
          toast(err.message, 'error');
        }
      });

      main.querySelector('#btn-copy-prompt').addEventListener('click', async () => {
        const rawText = main.querySelector('#ai-raw-text').value.trim() || '（请附上题目照片或文字）';
        const promptText = `请作为资深高中数理化老师，把下面这道题拆解为严格JSON格式（不要额外说明，公式用$...$，化学式用\\\\ce{...}）：
{"subject":"math|physics|chemistry","grade_tag":"高三","model_name":"模型名","title":"标题","difficulty":3,"stem":"题干","hint1":"锦囊1破题信号","hint2":"锦囊2核心列式","solution":"锦囊3满分步骤","answer_check":"简明答案","pitfalls":"易错点"}
题目：${rawText}`;
        await navigator.clipboard.writeText(promptText);
        toast('已复制提示词！发给任意AI后把结果点【粘贴JSON导入】', 'success');
      });

      main.querySelector('#btn-import-json').addEventListener('click', () => {
        const raw = prompt('请粘贴 AI 返回的 JSON 字符串：');
        if (!raw) return;
        try {
          const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
          fillParsed(JSON.parse(cleaned));
          toast('JSON 导入成功！', 'success');
        } catch {
          toast('JSON 格式有误，请检查括号与引号', 'error');
        }
      });

      // Audio recording + file fallback
      const recBtn = main.querySelector('#btn-rec-toggle');
      recBtn.addEventListener('click', async () => {
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          mediaRecorder.stop();
          recBtn.textContent = '🎙️ 重新录音';
          return;
        }
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          return toast('当前浏览器非HTTPS局域网限制麦克风，请用右侧【上传音频文件】按钮', 'error');
        }
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          const chunks = [];
          mediaRecorder = new MediaRecorder(stream);
          mediaRecorder.ondataavailable = (e) => chunks.push(e.data);
          mediaRecorder.onstop = () => {
            stream.getTracks().forEach((t) => t.stop());
            const blob = new Blob(chunks, { type: mediaRecorder.mimeType || 'audio/webm' });
            const reader = new FileReader();
            reader.onload = () => {
              audioBase64 = reader.result;
              main.querySelector('#audio-status').textContent = '语音已录制 ✓';
              main.querySelector('#audio-preview-box').innerHTML = `<audio controls src="${audioBase64}" style="width:100%;margin-top:8px;"></audio>`;
            };
            reader.readAsDataURL(blob);
          };
          mediaRecorder.start();
          recBtn.textContent = '⏹️ 停止录音';
          main.querySelector('#audio-status').textContent = '正在录音中...';
        } catch {
          toast('无法打开麦克风，请改用【上传音频文件】', 'error');
        }
      });

      main.querySelector('#pr-audio-file').addEventListener('change', (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
          audioBase64 = reader.result;
          main.querySelector('#audio-status').textContent = `已加载 ${file.name} ✓`;
          main.querySelector('#audio-preview-box').innerHTML = `<audio controls src="${audioBase64}" style="width:100%;margin-top:8px;"></audio>`;
        };
        reader.readAsDataURL(file);
      });

      main.querySelector('#btn-save-prob').addEventListener('click', async () => {
        await api('/api/teacher/problems', {
          method: 'POST',
          body: {
            id: p.id,
            subject: main.querySelector('#pr-subj').value,
            grade_tag: main.querySelector('#pr-grade').value,
            difficulty: Number(main.querySelector('#pr-diff').value),
            model_name: main.querySelector('#pr-model').value,
            lab_link: main.querySelector('#pr-lab').value,
            title: main.querySelector('#pr-title').value,
            stem: main.querySelector('#pr-stem').value,
            hint1: main.querySelector('#pr-h1').value,
            hint2: main.querySelector('#pr-h2').value,
            solution: main.querySelector('#pr-sol').value,
            answer_check: main.querySelector('#pr-ans').value,
            pitfalls: main.querySelector('#pr-pit').value,
            audioBase64,
            audio_url: p.audio_url || '',
            stemImageBase64,
            stem_image: p.stem_image || '',
          },
        });
        toast('母题已保存！', 'success');
        editingProb = null; audioBase64 = ''; stemImageBase64 = '';
        ctx.reloadOverview();
      });

      main.querySelector('#btn-reset-prob')?.addEventListener('click', () => {
        editingProb = null; audioBase64 = ''; stemImageBase64 = '';
        draw();
      });

      main.querySelectorAll('[data-edit-prob]').forEach((b) => b.addEventListener('click', () => {
        editingProb = overview.problems.find((x) => x.id === Number(b.dataset.editProb));
        audioBase64 = ''; stemImageBase64 = '';
        draw();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }));
      main.querySelectorAll('[data-del-prob]').forEach((b) => b.addEventListener('click', async () => {
        if (!confirm('确定删除该母题？')) return;
        await api(`/api/teacher/problems/${b.dataset.delProb}`, { method: 'DELETE' });
        toast('已删除母题', 'success');
        ctx.reloadOverview();
      }));
    } else {
      main.querySelector('#btn-save-card').addEventListener('click', async () => {
        await api('/api/teacher/cards', {
          method: 'POST',
          body: {
            subject: main.querySelector('#cd-subj').value,
            card_type: main.querySelector('#cd-type').value,
            category: main.querySelector('#cd-cat').value,
            is_true: main.querySelector('#cd-true').value === '1',
            front: main.querySelector('#cd-front').value,
            back_conclusion: main.querySelector('#cd-back').value,
            precondition: main.querySelector('#cd-pre').value,
            trap_example: main.querySelector('#cd-trap').value,
          },
        });
        toast('排雷卡片已保存！', 'success');
        ctx.reloadOverview();
      });
      main.querySelectorAll('[data-del-card]').forEach((b) => b.addEventListener('click', async () => {
        if (!confirm('确定删除该卡片？')) return;
        await api(`/api/teacher/cards/${b.dataset.delCard}`, { method: 'DELETE' });
        toast('已删除卡片', 'success');
        ctx.reloadOverview();
      }));
    }
  };
  draw();
}

function renderTeacherReport(main, ctx) {
  const { overview, api, toast } = ctx;
  if (!overview.students.length) {
    main.innerHTML = `<div class="card"><p style="margin:0;color:var(--ink-muted);">暂无学生档案，请先前往「派单 &amp; 学生管理」新增学生。</p></div>`;
    return;
  }
  const hasSelected = overview.students.some((s) => s.id === ctx.selectedStudentId);
  let studentId = hasSelected ? ctx.selectedStudentId : overview.students[0].id;
  let days = 7;

  const loadAndDraw = async () => {
    main.innerHTML = `<div class="card" style="text-align:center;color:var(--ink-muted);padding:28px;">⏳ 正在生成学情周报...</div>`;
    let r;
    try {
      r = await api(`/api/teacher/report/${studentId}?days=${days}`);
    } catch (err) {
      main.innerHTML = `
        <div class="card" style="text-align:center;padding:24px;">
          <div style="color:var(--danger);font-weight:700;margin-bottom:8px;">周报加载失败：${escapeHtml(err.message)}</div>
          <button class="btn btn-sm btn-primary" id="btn-retry-report">↻ 重试加载</button>
        </div>
      `;
      main.querySelector('#btn-retry-report')?.addEventListener('click', loadAndDraw);
      return;
    }
    const maxErr = Math.max(1, ...Object.values(r.errorTagCounts));

    const wechatText = `【${r.studioName} · 学情周报】
学生：${r.student.name}（${r.student.grade}）
统计周期：${r.periodStart} ~ ${r.periodEnd}
🔥 连续打卡：${r.student.streak_days} 天（近${r.days}天累计完成 ${r.summary.totalCompletions} 项训练）
🎯 无锦囊独立解题率：${r.summary.independentRate}%
✅ 已独立攻克模型：${r.masteredModels.join('、') || '持续巩固中'}
⚠️ 下阶段重点复盘：${r.needRetryModels.join('、') || '暂无遗留'}
👩‍🏫 老师叮嘱：${r.student.teacher_note || '保持每天5分钟节奏，稳步冲刺！'}`;

    main.innerHTML = `
      <div class="card no-print" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
          <select id="rep-student" style="width:auto;">
            ${overview.students.map((s) => `<option value="${s.id}" ${s.id === studentId ? 'selected' : ''}>${escapeHtml(s.name)} (${escapeHtml(s.code)})</option>`).join('')}
          </select>
          <select id="rep-days" style="width:auto;">
            <option value="7" ${days === 7 ? 'selected' : ''}>近 7 天周报</option>
            <option value="14" ${days === 14 ? 'selected' : ''}>近 14 天双周报</option>
            <option value="30" ${days === 30 ? 'selected' : ''}>近 30 天月报</option>
          </select>
        </div>
        <div style="display:flex;gap:8px;">
          <button class="btn btn-sm btn-primary" id="btn-copy-wechat">📋 复制微信汇报文案</button>
          <button class="btn btn-sm btn-outline" onclick="window.print()">🖨️ 打印 / 存PDF发家长</button>
        </div>
      </div>

      <div class="card" id="printable-report">
        <div style="border-bottom:2px solid var(--primary);padding-bottom:12px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:10px;">
          <div>
            <div style="font-size:12px;color:var(--primary);font-weight:700;">${escapeHtml(r.studioName)}</div>
            <h2 style="margin:2px 0 0;">${escapeHtml(r.student.name)} · 数理化个性化学习周报</h2>
          </div>
          <div style="font-size:13px;color:var(--ink-muted);">${escapeHtml(r.student.grade)} · ${r.periodStart} 至 ${r.periodEnd}</div>
        </div>

        <div class="grid-3" style="margin-bottom:16px;">
          <div class="card-soft" style="text-align:center;">
            <div style="font-size:24px;font-weight:800;color:var(--primary);">${r.summary.totalCompletions} 项</div>
            <div style="font-size:12.5px;color:var(--ink-muted);">周期完成微任务（活跃 ${r.summary.activeDays} 天）</div>
          </div>
          <div class="card-soft" style="text-align:center;">
            <div style="font-size:24px;font-weight:800;color:var(--success);">${r.summary.independentRate}%</div>
            <div style="font-size:12.5px;color:var(--ink-muted);">无锦囊独立一次攻克率</div>
          </div>
          <div class="card-soft" style="text-align:center;">
            <div style="font-size:24px;font-weight:800;color:#d97706;">🔥 ${r.student.streak_days} 天</div>
            <div style="font-size:12.5px;color:var(--ink-muted);">当前连续打卡连胜</div>
          </div>
        </div>

        <div class="grid-2">
          <div class="card-soft">
            <h4 style="margin:0 0 8px;">✅ 本期已独立攻克母题模型</h4>
            <ul style="margin:0;padding-left:18px;font-size:13.5px;">
              ${r.masteredModels.length ? r.masteredModels.map((m) => `<li>${escapeHtml(m)}</li>`).join('') : '<li>正在积累独立攻克模型</li>'}
            </ul>
            <h4 style="margin:12px 0 8px;color:var(--danger);">🔁 需重点盯防/无锦囊重做项</h4>
            <ul style="margin:0;padding-left:18px;font-size:13.5px;">
              ${r.needRetryModels.length ? r.needRetryModels.map((m) => `<li>${escapeHtml(m)}</li>`).join('') : '<li>本期错题已全部消化过关！</li>'}
            </ul>
          </div>

          <div class="card-soft">
            <h4 style="margin:0 0 8px;">🩺 丢分错因诊断分布</h4>
            ${Object.keys(r.errorTagCounts).length === 0 ? '<div style="font-size:13px;color:var(--ink-light);">本期暂无错因标签记录</div>' : ''}
            ${Object.entries(r.errorTagCounts).map(([tag, cnt]) => `
              <div style="margin-bottom:8px;">
                <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:3px;">
                  <span>${escapeHtml(tag)}</span><strong>${cnt} 次</strong>
                </div>
                <div class="bar-track"><div class="bar-fill" style="width:${Math.round((cnt / maxErr) * 100)}%;background:var(--danger);"></div></div>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="teacher-whisper" style="background:#f8fafc;color:var(--ink);border-left-color:var(--primary);margin-top:16px;">
          <strong>👩‍🏫 私教老师评语与下阶段规划：</strong><br/>
          ${escapeHtml(r.student.teacher_note || '坚持每日5分钟闭环训练，下周继续围绕高频压轴模型做无锦囊限时复盘。')}
        </div>
      </div>
    `;

    main.querySelector('#rep-student').addEventListener('change', (e) => {
      studentId = Number(e.target.value);
      ctx.setSelectedStudentId?.(studentId);
      loadAndDraw();
    });
    main.querySelector('#rep-days').addEventListener('change', (e) => { days = Number(e.target.value); loadAndDraw(); });
    main.querySelector('#btn-copy-wechat').addEventListener('click', async () => {
      await navigator.clipboard.writeText(wechatText);
      toast('已复制家长微信周报文案！', 'success');
    });
  };
  loadAndDraw();
}

function renderTeacherMistakesMonitor(main, ctx) {
  const { overview, api, toast } = ctx;
  const all = overview.studentMistakes || [];
  let filterStudent = 'all';
  let filterSubj = 'all';

  const draw = () => {
    const list = all.filter((m) => {
      if (filterStudent !== 'all' && String(m.student_id) !== filterStudent) return false;
      if (filterSubj !== 'all' && m.subject !== filterSubj) return false;
      return true;
    });

    main.innerHTML = `
      <div class="card">
        <h3 style="margin:0 0 8px;">📸 学生 AI 拍照错题汇总与备课监控 (${list.length})</h3>
        <p style="margin:0 0 10px;font-size:13px;color:var(--ink-muted);">
          查看学生平时拍照上传的错题、AI 转录题干及 2 道变式例题练习状态；你可以补充红笔点评，或一键收入公共母题库派发给其他学生。
        </p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <select id="tm-stu" style="width:auto;">
            <option value="all">全部学生</option>
            ${overview.students.map((s) => `<option value="${s.id}" ${filterStudent === String(s.id) ? 'selected' : ''}>${escapeHtml(s.name)} (${escapeHtml(s.code)})</option>`).join('')}
          </select>
          <select id="tm-subj" style="width:auto;">
            <option value="all" ${filterSubj === 'all' ? 'selected' : ''}>全学科</option>
            <option value="math" ${filterSubj === 'math' ? 'selected' : ''}>数学</option>
            <option value="physics" ${filterSubj === 'physics' ? 'selected' : ''}>物理</option>
            <option value="chemistry" ${filterSubj === 'chemistry' ? 'selected' : ''}>化学</option>
          </select>
        </div>
      </div>

      ${list.length === 0 ? '<div class="card" style="text-align:center;color:var(--ink-muted);">暂无学生拍照上传的错题记录</div>' : ''}

      ${list.map((m) => `
        <div class="card" data-tm-id="${m.id}">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              <span class="badge badge-neutral">${escapeHtml(m.student_name)} (${escapeHtml(m.student_code)})</span>
              ${subjectBadge(m.subject)}
              <span class="badge ${m.mastery_status === 'mastered' ? 'badge-success' : 'badge-warn'}">
                变式1:${m.variant1_status === 'mastered' ? '✅' : '⏳'} 变式2:${m.variant2_status === 'mastered' ? '✅' : '⏳'}
              </span>
            </div>
            <span style="font-size:12px;color:var(--ink-light);">${escapeHtml(m.created_at)}</span>
          </div>

          <h3 style="margin:4px 0 8px;font-size:16px;">${escapeHtml(m.title)}</h3>
          ${m.student_cause ? `<div style="font-size:12.5px;color:var(--danger);margin-bottom:6px;">学生自述卡点：${escapeHtml(m.student_cause)}</div>` : ''}
          <div class="stem-box">${formatRichText(m.transcribed_stem)}</div>
          ${m.source_image ? `<div><img class="img-preview" src="${escapeHtml(m.source_image)}" alt="学生原题拍照" /></div>` : ''}

          <div class="ai-method-box" style="margin-top:10px;">
            <strong>🎯 AI 提炼考点与方法：</strong>${formatRichText(m.key_points)}<br/>
            <span style="color:var(--ink-muted);">${formatRichText(m.method_summary)}</span>
          </div>

          <div style="display:flex;gap:8px;margin-top:12px;flex-wrap:wrap;">
            <input type="text" class="tm-comment-inp" placeholder="输入老师补充红笔点评（学生点开错题立即可见）..." value="${escapeHtml(m.teacher_comment || '')}" style="flex:1;min-width:200px;" />
            <button class="btn btn-sm btn-primary btn-tm-comment">保存点评</button>
            <button class="btn btn-sm btn-outline btn-tm-promote">📥 一键收入公共母题库</button>
          </div>
        </div>
      `).join('')}
    `;

    renderMath(main);
    main.querySelector('#tm-stu').addEventListener('change', (e) => { filterStudent = e.target.value; draw(); });
    main.querySelector('#tm-subj').addEventListener('change', (e) => { filterSubj = e.target.value; draw(); });

    main.querySelectorAll('.btn-tm-comment').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const card = btn.closest('[data-tm-id]');
        const id = Number(card.dataset.tmId);
        const teacherComment = card.querySelector('.tm-comment-inp').value.trim();
        await api(`/api/teacher/mistakes/${id}/comment`, {
          method: 'POST',
          body: { teacherComment },
        });
        toast('红笔点评已同步给学生！', 'success');
        ctx.reloadOverview();
      });
    });

    main.querySelectorAll('.btn-tm-promote').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const card = btn.closest('[data-tm-id]');
        const id = Number(card.dataset.tmId);
        btn.disabled = true;
        const res = await api(`/api/teacher/mistakes/${id}/promote`, { method: 'POST' });
        toast(`已转化为公共母题 #${res.problemId}，可到【派单】发给其他学生！`, 'success');
        ctx.reloadOverview();
      });
    });
  };
  draw();
}

function renderTeacherSettings(main, ctx) {
  const { overview, api, toast } = ctx;
  const st = overview.settings;
  const provider = st.aiProvider || 'gemini';

  main.innerHTML = `
    <div class="grid-2">
      <div class="card">
        <h3 style="margin:0 0 10px;">⚙️ 工作室与 AI 错题小助手设置</h3>
        <div class="field"><label>私教工作室/App 名称</label><input type="text" id="set-studio" value="${escapeHtml(st.studioName)}" /></div>
        <div class="field"><label>修改教师登录口令（留空表示不修改）</label><input type="password" id="set-pin" placeholder="至少4位数字" /></div>

        <hr style="border:none;border-top:1px solid var(--border);margin:12px 0;" />
        <div class="field">
          <label>AI 引擎模式</label>
          <select id="set-aiprovider">
            <option value="gemini" ${provider === 'gemini' ? 'selected' : ''}>Google Gemini 多模态直连（推荐 · 支持看图+追问+防503自动回退）</option>
            <option value="openai_compat" ${provider === 'openai_compat' ? 'selected' : ''}>OpenAI 兼容中转/国内大模型接口</option>
          </select>
        </div>

        <div class="field" id="wrap-aibase" style="display:${provider === 'openai_compat' ? 'block' : 'none'};">
          <label>兼容接口地址（Base URL）</label>
          <input type="text" id="set-aibase" value="${escapeHtml(st.aiBaseUrl)}" />
        </div>

        <div class="grid-2">
          <div class="field">
            <label>首选模型</label>
            <select id="set-aimodel-preset">
              <option value="gemini-3.5-flash-lite" ${st.aiModel === 'gemini-3.5-flash-lite' ? 'selected' : ''}>gemini-3.5-flash-lite（极速稳定·推荐）</option>
              <option value="gemini-4-hydrogen" ${st.aiModel === 'gemini-4-hydrogen' ? 'selected' : ''}>gemini-4-hydrogen（深度推理·自动回退）</option>
              <option value="gemini-4-carbon" ${st.aiModel === 'gemini-4-carbon' ? 'selected' : ''}>gemini-4-carbon（最强数理推导）</option>
              <option value="gemini-3.1-flash-lite" ${st.aiModel === 'gemini-3.1-flash-lite' ? 'selected' : ''}>gemini-3.1-flash-lite</option>
              <option value="custom" ${!['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-4-carbon', 'gemini-3.1-flash-lite'].includes(st.aiModel) ? 'selected' : ''}>自定义模型名...</option>
            </select>
          </div>
          <div class="field">
            <label>每生每日拍题上限</label>
            <input type="number" id="set-ailimit" min="1" max="100" value="${Number(st.dailyAiLimit || 15)}" />
          </div>
        </div>

        <div class="field" id="wrap-aicustom" style="display:${!['gemini-3.5-flash-lite', 'gemini-4-hydrogen', 'gemini-4-carbon', 'gemini-3.1-flash-lite'].includes(st.aiModel) ? 'block' : 'none'};">
          <label>自定义模型 ID</label>
          <input type="text" id="set-aimodel-custom" value="${escapeHtml(st.aiModel)}" />
        </div>

        <div class="field">
          <label>API Key（${st.hasAiKey ? `已激活：<code>${escapeHtml(st.maskedAiKey || '已保存')}</code>，留空保持不变` : '当前未配置'}）</label>
          <input type="password" id="set-aikey" placeholder="更换密钥时在此输入，否则留空" />
        </div>

        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button class="btn btn-primary" style="flex:1;" id="btn-save-settings">💾 保存设置</button>
          <button class="btn btn-outline" id="btn-test-ai">⚡ 一键测试 AI 连通性</button>
        </div>
        <div id="ai-test-result" style="margin-top:8px;font-size:13px;"></div>
      </div>

      <div class="card">
        <h3 style="margin:0 0 10px;">💾 数据存储状态与备份恢复</h3>
        <div style="margin-bottom:10px;">
          <span class="badge ${st.storageMode === 'turso' ? 'badge-success' : 'badge-neutral'}">
            ${st.storageMode === 'turso' ? '☁️ 云端 Turso 持久化已激活（重启不丢数据）' : '💾 当前运行在本地 SQLite（data/tutor.sqlite）'}
          </span>
        </div>
        <p style="font-size:13px;color:var(--ink-muted);">建议每周导出一次 JSON 备份，也可用来把本地录好的学生与题库一键迁移到云端。</p>
        <button class="btn btn-primary btn-block" id="btn-export-json" style="margin-bottom:12px;">⬇️ 导出全量 JSON 备份文件</button>
        <div class="field">
          <label>从备份 JSON 文件恢复数据</label>
          <input type="file" id="restore-file" accept=".json,application/json" />
        </div>
      </div>
    </div>
  `;

  main.querySelector('#set-aiprovider').addEventListener('change', (e) => {
    main.querySelector('#wrap-aibase').style.display = e.target.value === 'openai_compat' ? 'block' : 'none';
  });
  main.querySelector('#set-aimodel-preset').addEventListener('change', (e) => {
    main.querySelector('#wrap-aicustom').style.display = e.target.value === 'custom' ? 'block' : 'none';
  });

  main.querySelector('#btn-save-settings').addEventListener('click', async () => {
    const newPin = main.querySelector('#set-pin').value.trim();
    const preset = main.querySelector('#set-aimodel-preset').value;
    const aiModel = preset === 'custom' ? main.querySelector('#set-aimodel-custom').value.trim() : preset;
    await api('/api/teacher/settings', {
      method: 'POST',
      body: {
        studioName: main.querySelector('#set-studio').value.trim(),
        newPin,
        aiProvider: main.querySelector('#set-aiprovider').value,
        aiBaseUrl: main.querySelector('#set-aibase').value.trim(),
        aiModel,
        dailyAiLimit: Number(main.querySelector('#set-ailimit').value || 15),
        aiApiKey: main.querySelector('#set-aikey').value.trim(),
      },
    });
    if (newPin) localStorage.setItem('shulihua_teacher_pin', newPin);
    toast('设置已保存！', 'success');
    ctx.reloadOverview();
  });

  main.querySelector('#btn-test-ai').addEventListener('click', async () => {
    const box = main.querySelector('#ai-test-result');
    box.innerHTML = '<span style="color:var(--primary);">正在测试 Gemini 多模态接口连通性...</span>';
    try {
      const res = await api('/api/teacher/ai-test', { method: 'POST' });
      box.innerHTML = `<span style="color:var(--success);font-weight:700;">✅ 连通成功！当前模型：${escapeHtml(res.usedModel)}（耗时 ${res.latencyMs}ms）</span>`;
    } catch (err) {
      box.innerHTML = `<span style="color:var(--danger);font-weight:700;">❌ 测试失败：${escapeHtml(err.message)}</span>`;
    }
  });

  main.querySelector('#btn-export-json').addEventListener('click', async () => {
    const res = await api('/api/teacher/backup');
    const blob = new Blob([JSON.stringify(res.backup, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `shulihua-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    toast('备份文件已下载', 'success');
  });

  main.querySelector('#restore-file').addEventListener('change', (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(reader.result);
        await api('/api/teacher/restore', { method: 'POST', body: { backup: parsed } });
        toast('数据已恢复！', 'success');
        ctx.reloadOverview();
      } catch (err) {
        toast(`恢复失败: ${err.message}`, 'error');
      }
    };
    reader.readAsText(f);
  });
}
