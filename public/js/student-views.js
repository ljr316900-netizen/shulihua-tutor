import { escapeHtml, formatRichText, renderMath, subjectBadge } from './math-render.js';
import { renderLabsView } from './labs.js';

const ERROR_TAGS = [
  '审题漏隐含条件',
  '模型未识别',
  '公式前提用错',
  '计算与符号失误',
  '物理化学规范表述扣分',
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

export function renderStudentShell(appRoot, ctx) {
  const { bundle, activeTab, setTab, openModal, toast, onCompleteTask, onLogout } = ctx;
  const student = bundle.student;
  const pendingCount = bundle.todayQueue.length;

  const mistakesCount = (bundle.mistakes || []).filter((m) => m.mastery_status !== 'mastered').length;

  appRoot.innerHTML = `
    <header class="topbar">
      <div class="topbar-inner">
        <div class="brand">
          <img src="/icons/icon-192.png" alt="Logo" />
          <div>
            <div class="brand-title">${escapeHtml(bundle.studioName)}</div>
            <div class="brand-sub">${escapeHtml(student.name)} · ${escapeHtml(student.code)}</div>
          </div>
        </div>
        <div class="topbar-actions">
          <span class="pill-status ${ctx.isOffline ? 'offline' : ''}">
            ${ctx.isOffline ? '离线模式' : '已同步'}
            ${ctx.pendingSyncCount > 0 ? `(${ctx.pendingSyncCount}待传)` : ''}
          </span>
          <button class="btn btn-sm btn-ghost" id="btn-install-guide">📲 放桌面</button>
          <button class="btn btn-sm btn-ghost" id="btn-student-logout">切换</button>
        </div>
      </div>
    </header>

    <main class="main-wrap" id="student-main"></main>

    <nav class="bottom-nav">
      <button class="nav-item ${activeTab === 'today' ? 'active' : ''}" data-tab="today">
        <span class="nav-icon">🎯</span>
        <span>今日任务${pendingCount ? `(${pendingCount})` : ''}</span>
      </button>
      <button class="nav-item ${activeTab === 'mistakes' ? 'active' : ''}" data-tab="mistakes">
        <span class="nav-icon">📸</span>
        <span>AI错题${mistakesCount ? `(${mistakesCount})` : ''}</span>
      </button>
      <button class="nav-item ${activeTab === 'models' ? 'active' : ''}" data-tab="models">
        <span class="nav-icon">📘</span>
        <span>母题库</span>
      </button>
      <button class="nav-item ${activeTab === 'cards' ? 'active' : ''}" data-tab="cards">
        <span class="nav-icon">⚡</span>
        <span>排雷宝典</span>
      </button>
      <button class="nav-item ${activeTab === 'labs' ? 'active' : ''}" data-tab="labs">
        <span class="nav-icon">🧪</span>
        <span>实验室</span>
      </button>
    </nav>
  `;

  appRoot.querySelector('#btn-student-logout').addEventListener('click', onLogout);
  appRoot.querySelector('#btn-install-guide').addEventListener('click', () => {
    openDesktopInstallModal(openModal, student, toast);
  });
  appRoot.querySelectorAll('.bottom-nav .nav-item').forEach((btn) => {
    btn.addEventListener('click', () => setTab(btn.dataset.tab));
  });

  const main = appRoot.querySelector('#student-main');
  if (activeTab === 'today') {
    renderTodayView(main, ctx);
  } else if (activeTab === 'mistakes') {
    renderMistakesView(main, ctx);
  } else if (activeTab === 'models') {
    renderModelsBankView(main, ctx);
  } else if (activeTab === 'cards') {
    renderCardsDictView(main, ctx);
  } else if (activeTab === 'labs') {
    renderLabsView(main, ctx.labPreset || 'math-tangent');
  }
}

function renderTodayView(main, ctx) {
  const { bundle, onCompleteTask, setTab } = ctx;
  const student = bundle.student;
  const problemsById = new Map(bundle.problems.map((p) => [p.id, p]));
  const cardsById = new Map(bundle.cards.map((c) => [c.id, c]));

  const nextLessonLabel = student.next_lesson_at ? `下次课：${escapeHtml(student.next_lesson_at)}` : '每日 5 分钟私教巩固';

  main.innerHTML = `
    <div class="hero-banner">
      <div class="hero-row">
        <div>
          <div style="font-size:13px;opacity:0.86;">${escapeHtml(student.grade)} · ${nextLessonLabel}</div>
          <h2 style="margin:4px 0 6px;font-size:20px;">你好，${escapeHtml(student.name)} 👋</h2>
          <div style="font-size:13px;opacity:0.9;">目标：${escapeHtml(student.target_score || '稳步提分')}</div>
        </div>
        <div class="streak-box">
          <div class="streak-num">🔥 ${student.streak_days || 0}</div>
          <div style="font-size:11px;opacity:0.9;">连续打卡天数</div>
        </div>
      </div>
      ${student.teacher_note ? `<div class="teacher-whisper"><strong>👩‍🏫 老师专属叮嘱：</strong>${escapeHtml(student.teacher_note)}</div>` : ''}
      <div style="margin-top:12px;">
        <button class="btn btn-sm btn-ghost" id="hero-go-ai-mistake" style="width:100%;background:rgba(255,255,255,0.18);">
          📸 遇到新错题？拍照上传让 AI 录成文字 + 写解析 + 出 2 道相似例题 →
        </button>
      </div>
    </div>

    <div id="today-content"></div>
  `;

  main.querySelector('#hero-go-ai-mistake').addEventListener('click', () => setTab('mistakes'));

  const content = main.querySelector('#today-content');

  // Check if user opened a specific task
  if (ctx.activeTask) {
    const task = ctx.activeTask;
    if (task.item_type === 'problem') {
      const prob = problemsById.get(task.item_id);
      if (prob) {
        renderProblemWorkspace(content, prob, task, {
          onBack: () => { ctx.activeTask = null; renderTodayView(main, ctx); },
          onSubmit: async (payload) => {
            await onCompleteTask({ ...payload, assignmentId: task.id, itemType: 'problem', itemId: prob.id });
            ctx.activeTask = null;
          },
          onOpenLab: (labId) => { ctx.labPreset = labId; setTab('labs'); },
          toast: ctx.toast,
        });
        return;
      }
    } else {
      const card = cardsById.get(task.item_id);
      if (card) {
        renderCardWorkspace(content, card, task, {
          onBack: () => { ctx.activeTask = null; renderTodayView(main, ctx); },
          onSubmit: async (payload) => {
            await onCompleteTask({ ...payload, assignmentId: task.id, itemType: 'card', itemId: card.id });
            ctx.activeTask = null;
          },
        });
        return;
      }
    }
  }

  // Task List
  const totalToday = bundle.todayQueue.length + bundle.completedTodayCount;
  const pct = totalToday ? Math.round((bundle.completedTodayCount / totalToday) * 100) : 100;

  let queueHtml = '';
  if (bundle.todayQueue.length === 0) {
    queueHtml = `
      <div class="card" style="text-align:center;padding:28px 18px;">
        <div style="font-size:40px;">🎉</div>
        <h3 style="margin:8px 0 6px;">今日私教微任务已全部清空！</h3>
        <p style="margin:0 0 14px;color:var(--ink-muted);font-size:13.5px;">今天已完成 ${bundle.completedTodayCount} 项，保持节奏比熬夜刷题更重要。可以去【排雷宝典】或【动态实验室】逛逛。</p>
        <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;">
          <button class="btn btn-primary btn-sm" id="go-cards">⚡ 刷 3 张排雷卡</button>
          <button class="btn btn-outline btn-sm" id="go-labs">🧪 玩一会仿真实验室</button>
        </div>
      </div>
    `;
  } else {
    queueHtml = bundle.todayQueue.map((task) => {
      const isDueReview = task.status === 'done';
      if (task.item_type === 'problem') {
        const p = problemsById.get(task.item_id);
        if (!p) return '';
        return `
          <div class="card" style="cursor:pointer;" data-open-task="${task.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                ${subjectBadge(p.subject)}
                <span class="badge badge-neutral">${escapeHtml(p.model_name)}</span>
                ${isDueReview ? '<span class="badge badge-warn">🔁 到期无锦囊复查</span>' : '<span class="badge badge-danger">今日母题</span>'}
              </div>
              <span style="font-size:12px;color:var(--ink-light);">难度 ${'★'.repeat(p.difficulty)}</span>
            </div>
            <h3 style="margin:8px 0 6px;font-size:16px;">${escapeHtml(p.title)}</h3>
            ${task.teacher_feedback ? `<div class="feedback-alert"><strong>老师红笔批注：</strong>${escapeHtml(task.teacher_feedback)}</div>` : ''}
            <div style="margin-top:10px;display:flex;justify-content:flex-end;">
              <span class="btn btn-sm btn-primary">打开草稿纸开始攻克 →</span>
            </div>
          </div>
        `;
      } else {
        const c = cardsById.get(task.item_id);
        if (!c) return '';
        return `
          <div class="card" style="cursor:pointer;" data-open-task="${task.id}">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                ${subjectBadge(c.subject)}
                <span class="badge badge-neutral">${escapeHtml(c.category)}</span>
                ${isDueReview ? '<span class="badge badge-warn">🔁 艾宾浩斯复盘</span>' : '<span class="badge badge-success">⚡ 1分钟排雷卡</span>'}
              </div>
              <span class="btn btn-sm btn-outline">秒刷 →</span>
            </div>
            <div style="margin-top:8px;font-size:14.5px;font-weight:600;">${formatRichText(c.front)}</div>
          </div>
        `;
      }
    }).join('');
  }

  const upcomingHtml = bundle.upcomingTasks.length
    ? `<div class="card">
         <h3 style="margin:0 0 8px;font-size:15px;">📅 未来几天已同步排期（断网也可按计划预习）</h3>
         <div style="font-size:13px;color:var(--ink-muted);">
           ${bundle.upcomingTasks.slice(0, 6).map((t) => {
             const item = t.item_type === 'problem' ? problemsById.get(t.item_id) : cardsById.get(t.item_id);
             return `<div style="padding:5px 0;border-bottom:1px dashed var(--border);display:flex;justify-content:space-between;gap:8px;">
               <span>${escapeHtml(item ? (item.title || item.category) : '任务')}</span>
               <span style="color:var(--ink-light);white-space:nowrap;">${escapeHtml(t.scheduled_date)}</span>
             </div>`;
           }).join('')}
         </div>
       </div>`
    : '';

  const feedbackHtml = bundle.recentFeedbacks.length
    ? `<div class="card">
         <h3 style="margin:0 0 8px;font-size:15px;">🖍️ 老师最近批注</h3>
         ${bundle.recentFeedbacks.slice(0, 3).map((f) => {
           const item = f.item_type === 'problem' ? problemsById.get(f.item_id) : cardsById.get(f.item_id);
           return `<div class="feedback-alert">
             <div style="font-weight:600;margin-bottom:2px;">${escapeHtml(item ? (item.title || item.category) : '')}</div>
             <div>${escapeHtml(f.teacher_feedback)}</div>
           </div>`;
         }).join('')}
       </div>`
    : '';

  content.innerHTML = `
    <div class="card" style="padding:14px 18px;">
      <div style="display:flex;justify-content:space-between;font-size:13px;font-weight:600;margin-bottom:6px;">
        <span>今日进度：已完成 ${bundle.completedTodayCount} / ${totalToday} 项</span>
        <span>${pct}%</span>
      </div>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
    </div>
    ${queueHtml}
    ${feedbackHtml}
    ${upcomingHtml}
  `;

  renderMath(content);

  content.querySelectorAll('[data-open-task]').forEach((el) => {
    el.addEventListener('click', () => {
      const id = Number(el.dataset.openTask);
      ctx.activeTask = bundle.todayQueue.find((t) => t.id === id) || null;
      renderTodayView(main, ctx);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
  content.querySelector('#go-cards')?.addEventListener('click', () => setTab('cards'));
  content.querySelector('#go-labs')?.addEventListener('click', () => setTab('labs'));
}

function renderProblemWorkspace(container, p, assignment, { onBack, onSubmit, onOpenLab, toast }) {
  let hintsUsed = 0;
  let hint1Open = false;
  let hint2Open = false;
  let solOpen = false;
  let selectedTags = [];
  let scratchImageBase64 = '';

  container.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;">
        <button class="btn btn-sm btn-secondary" id="prob-back">← 返回任务列表</button>
        <div style="display:flex;gap:6px;align-items:center;">
          ${subjectBadge(p.subject)}
          <span class="badge badge-neutral">${escapeHtml(p.model_name)}</span>
        </div>
      </div>

      <h2 style="margin:0 0 10px;font-size:18px;">${escapeHtml(p.title)}</h2>
      <div style="font-size:12.5px;color:var(--warn);margin-bottom:8px;font-weight:600;">
        ✍️ 建议先拿出草稿纸独立推导列式，卡壳再逐级点开下方锦囊（系统会记录是否无锦囊独立完成）。
      </div>

      <div class="stem-box">
        ${formatRichText(p.stem)}
        ${p.stem_image ? `<div><img class="img-preview" src="${escapeHtml(p.stem_image)}" alt="题目配图" /></div>` : ''}
      </div>

      ${assignment?.teacher_feedback ? `<div class="feedback-alert"><strong>老师上次批注：</strong>${escapeHtml(assignment.teacher_feedback)}</div>` : ''}

      <div class="hint-box">
        <button class="hint-trigger" id="btn-h1">
          <span>💡 锦囊 1：破题信号翻译（点开前先想 30 秒）</span>
          <span>点击展开 ▾</span>
        </button>
        <div class="hint-body" id="body-h1" style="display:none;">${formatRichText(p.hint1)}</div>
      </div>

      <div class="hint-box">
        <button class="hint-trigger" id="btn-h2">
          <span>🧭 锦囊 2：核心列式与隐含条件避坑</span>
          <span>点击展开 ▾</span>
        </button>
        <div class="hint-body" id="body-h2" style="display:none;">${formatRichText(p.hint2)}</div>
      </div>

      <div class="hint-box">
        <button class="hint-trigger" id="btn-sol">
          <span>📝 锦囊 3：高考满分规范解析 + 老师点拨</span>
          <span>点击展开 ▾</span>
        </button>
        <div class="hint-body" id="body-sol" style="display:none;">
          ${p.audio_url ? `
            <div style="margin-bottom:10px;padding:10px;background:#eef2ff;border-radius:10px;">
              <div style="font-size:12.5px;font-weight:700;color:var(--primary-dark);margin-bottom:4px;">🎙️ 老师专属语音点拨：</div>
              <audio controls src="${escapeHtml(p.audio_url)}" style="width:100%;height:36px;"></audio>
            </div>
          ` : ''}
          ${p.answer_check ? `<div style="margin-bottom:8px;padding:8px 10px;background:var(--success-bg);color:#166534;border-radius:8px;font-weight:600;">核对答案：${formatRichText(p.answer_check)}</div>` : ''}
          ${formatRichText(p.solution)}
          ${p.solution_image ? `<div><img class="img-preview" src="${escapeHtml(p.solution_image)}" alt="解析图" /></div>` : ''}
          ${p.pitfalls ? `<div class="pitfall-alert"><strong>⚠️ 高频踩坑警示：</strong><br/>${formatRichText(p.pitfalls)}</div>` : ''}
        </div>
      </div>

      ${p.lab_link ? `
        <div style="margin-top:12px;">
          <button class="btn btn-outline btn-block" id="btn-open-lab" style="border-color:var(--primary);color:var(--primary);">
            🧪 打开对应的数理化动态仿真实验室亲自拖动参数
          </button>
        </div>
      ` : ''}

      <hr style="border:none;border-top:1px solid var(--border);margin:16px 0;" />

      <div>
        <div style="font-size:14px;font-weight:700;margin-bottom:6px;">📸 上传草稿纸过程（可选，老师可红笔批改）</div>
        <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
          <label class="btn btn-sm btn-outline" style="cursor:pointer;">
            📷 拍照/选图传草稿
            <input type="file" id="scratch-file" accept="image/*" capture="environment" style="display:none;" />
          </label>
          <span id="scratch-status" style="font-size:12px;color:var(--ink-light);">未上传图片</span>
        </div>
        <div id="scratch-preview-wrap"></div>
      </div>

      <div style="margin-top:14px;">
        <div style="font-size:14px;font-weight:700;">🏷️ 如果有卡壳或做错，勾选你的真正卡点：</div>
        <div class="chip-group" id="error-chips">
          ${ERROR_TAGS.map((t) => `<button type="button" class="chip" data-tag="${escapeHtml(t)}">${escapeHtml(t)}</button>`).join('')}
        </div>
      </div>

      <div class="field" style="margin-top:12px;">
        <label>一句话复盘备忘（可选）</label>
        <input type="text" id="student-note" placeholder="例如：又漏了检验 Δ>0 / 忘记把内阻 r 写进分母" />
      </div>

      <div style="display:grid;grid-template-columns:1fr;gap:8px;margin-top:14px;">
        <button class="btn btn-success" data-mastery="easy">✅ 独立草稿完全算对（拉长复习间隔）</button>
        <button class="btn btn-warn" data-mastery="medium">🤔 看锦囊/微卡顿做对（2天后无锦囊复查）</button>
        <button class="btn btn-danger" data-mastery="hard">❌ 还是没思路 / 算错了（明天继续重刷）</button>
      </div>
    </div>
  `;

  renderMath(container);

  container.querySelector('#prob-back').addEventListener('click', onBack);
  container.querySelector('#btn-open-lab')?.addEventListener('click', () => onOpenLab(p.lab_link));

  const toggleHint = (btnId, bodyId, level) => {
    const btn = container.querySelector(btnId);
    const body = container.querySelector(bodyId);
    btn.addEventListener('click', () => {
      const isHidden = body.style.display === 'none';
      body.style.display = isHidden ? 'block' : 'none';
      btn.classList.add('unlocked');
      if (level === 1 && !hint1Open) { hint1Open = true; hintsUsed = Math.max(hintsUsed, 1); }
      if (level === 2 && !hint2Open) { hint2Open = true; hintsUsed = Math.max(hintsUsed, 2); }
      if (level === 3 && !solOpen) { solOpen = true; hintsUsed = Math.max(hintsUsed, 3); }
    });
  };
  toggleHint('#btn-h1', '#body-h1', 1);
  toggleHint('#btn-h2', '#body-h2', 2);
  toggleHint('#btn-sol', '#body-sol', 3);

  container.querySelectorAll('#error-chips .chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const tag = chip.dataset.tag;
      if (selectedTags.includes(tag)) {
        selectedTags = selectedTags.filter((t) => t !== tag);
        chip.classList.remove('selected');
      } else {
        selectedTags.push(tag);
        chip.classList.add('selected');
      }
    });
  });

  container.querySelector('#scratch-file').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    container.querySelector('#scratch-status').textContent = '正在压缩草稿图片...';
    try {
      scratchImageBase64 = await compressImageFile(file, 1280);
      container.querySelector('#scratch-status').textContent = '已压缩就绪 ✓';
      container.querySelector('#scratch-preview-wrap').innerHTML = `<img class="img-preview" src="${scratchImageBase64}" alt="草稿预览" />`;
    } catch {
      toast('图片读取失败', 'error');
    }
  });

  container.querySelectorAll('[data-mastery]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const mastery = btn.dataset.mastery;
      const studentNote = container.querySelector('#student-note').value.trim();
      btn.disabled = true;
      await onSubmit({
        mastery,
        hintsUsed,
        errorTags: selectedTags,
        studentNote,
        scratchImageBase64,
      });
    });
  });
}

function renderCardWorkspace(container, c, assignment, { onBack, onSubmit }) {
  let revealed = false;
  container.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
        <button class="btn btn-sm btn-secondary" id="card-back">← 返回任务</button>
        <div style="display:flex;gap:6px;">
          ${subjectBadge(c.subject)}
          <span class="badge badge-neutral">${escapeHtml(c.category)}</span>
        </div>
      </div>

      <div class="stem-box" style="font-size:16px;font-weight:600;">
        ${formatRichText(c.front)}
      </div>

      <div id="card-reveal-area" style="margin-top:14px;">
        ${c.card_type === 'pitfall_tf' ? `
          <div class="grid-2">
            <button class="btn btn-success" id="guess-true">⭕ 我判断：真命题（正确）</button>
            <button class="btn btn-danger" id="guess-false">❌ 我判断：假命题（有坑！）</button>
          </div>
        ` : `
          <button class="btn btn-primary btn-block" id="btn-flip-card">👁️ 先在脑中默背公式与前提，再点击翻面核对</button>
        `}
      </div>

      <div id="card-answer-area" style="display:none;margin-top:14px;">
        <div id="judge-banner" style="margin-bottom:10px;"></div>
        <div class="card-soft">
          <div style="font-weight:700;margin-bottom:6px;">📌 结论与核心解析：</div>
          <div>${formatRichText(c.back_conclusion)}</div>
        </div>
        ${c.precondition ? `<div class="pitfall-alert"><strong>🚨 严苛适用前提（红字铁律）：</strong><br/>${formatRichText(c.precondition)}</div>` : ''}
        ${c.trap_example ? `<div class="feedback-alert" style="margin-top:10px;"><strong>💣 高考设坑反例：</strong><br/>${formatRichText(c.trap_example)}</div>` : ''}

        <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-top:14px;">
          <button class="btn btn-success" data-cm="easy">✅ 牢记了（延后复习）</button>
          <button class="btn btn-danger" data-cm="hard">🔁 差点踩坑（明天再刷）</button>
        </div>
      </div>
    </div>
  `;

  renderMath(container);
  container.querySelector('#card-back').addEventListener('click', onBack);

  const showAnswer = (guessVal = null) => {
    if (revealed) return;
    revealed = true;
    container.querySelector('#card-reveal-area').style.display = 'none';
    container.querySelector('#card-answer-area').style.display = 'block';
    const banner = container.querySelector('#judge-banner');
    if (guessVal !== null) {
      const correct = Number(Boolean(guessVal)) === Number(c.is_true);
      banner.innerHTML = correct
        ? `<div style="padding:10px;border-radius:10px;background:var(--success-bg);color:#166534;font-weight:700;">🎯 判断正确！排雷成功</div>`
        : `<div style="padding:10px;border-radius:10px;background:var(--danger-bg);color:var(--danger);font-weight:700;">💥 踩坑啦！本题实际为【${c.is_true ? '真命题' : '假命题'}】</div>`;
    }
  };

  container.querySelector('#guess-true')?.addEventListener('click', () => showAnswer(1));
  container.querySelector('#guess-false')?.addEventListener('click', () => showAnswer(0));
  container.querySelector('#btn-flip-card')?.addEventListener('click', () => showAnswer(null));

  container.querySelectorAll('[data-cm]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      await onSubmit({ mastery: btn.dataset.cm, hintsUsed: 0, errorTags: [] });
    });
  });
}

function renderModelsBankView(main, ctx) {
  let filterSubj = 'all';
  let query = '';
  let openedProblem = null;

  const draw = () => {
    if (openedProblem) {
      renderProblemWorkspace(main, openedProblem, null, {
        onBack: () => { openedProblem = null; draw(); },
        onSubmit: async (payload) => {
          await ctx.onCompleteTask({ ...payload, itemType: 'problem', itemId: openedProblem.id });
          openedProblem = null;
        },
        onOpenLab: (labId) => { ctx.labPreset = labId; ctx.setTab('labs'); },
        toast: ctx.toast,
      });
      return;
    }

    const list = ctx.bundle.problems.filter((p) => {
      if (filterSubj !== 'all' && p.subject !== filterSubj) return false;
      if (query && !(`${p.title}${p.model_name}${p.stem}`.toLowerCase().includes(query.toLowerCase()))) return false;
      return true;
    });

    main.innerHTML = `
      <div class="card">
        <h2 style="margin:0 0 10px;font-size:18px;">📘 老师独家数理化母题模型库 (${list.length})</h2>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px;">
          <button class="tab-pill ${filterSubj === 'all' ? 'active' : ''}" data-sf="all">全部</button>
          <button class="tab-pill ${filterSubj === 'math' ? 'active' : ''}" data-sf="math">数学</button>
          <button class="tab-pill ${filterSubj === 'physics' ? 'active' : ''}" data-sf="physics">物理</button>
          <button class="tab-pill ${filterSubj === 'chemistry' ? 'active' : ''}" data-sf="chemistry">化学</button>
        </div>
        <input type="text" id="model-search" placeholder="搜索模型名称，如：同构、磁场、传送带、滴定..." value="${escapeHtml(query)}" />
      </div>
      ${list.map((p) => `
        <div class="card" style="cursor:pointer;" data-pid="${p.id}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div style="display:flex;gap:6px;align-items:center;">
              ${subjectBadge(p.subject)}
              <span class="badge badge-neutral">${escapeHtml(p.grade_tag)}</span>
              <span class="badge badge-neutral">${escapeHtml(p.model_name)}</span>
            </div>
            <span style="font-size:12px;color:var(--ink-light);">难度 ${'★'.repeat(p.difficulty)}</span>
          </div>
          <h3 style="margin:8px 0 4px;font-size:15.5px;">${escapeHtml(p.title)}</h3>
          <div style="font-size:13px;color:var(--ink-muted);">点击进入三步锦囊攻克 &amp; 草稿纸打卡 →</div>
        </div>
      `).join('')}
    `;

    main.querySelectorAll('[data-sf]').forEach((b) => b.addEventListener('click', () => { filterSubj = b.dataset.sf; draw(); }));
    main.querySelector('#model-search').addEventListener('input', (e) => { query = e.target.value; draw(); });
    main.querySelectorAll('[data-pid]').forEach((el) => el.addEventListener('click', () => {
      openedProblem = ctx.bundle.problems.find((x) => x.id === Number(el.dataset.pid));
      draw();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }));
  };
  draw();
}

function renderCardsDictView(main, ctx) {
  let filterSubj = 'all';
  let filterType = 'all';
  const revealedIds = new Set();

  const draw = () => {
    const list = ctx.bundle.cards.filter((c) => {
      if (filterSubj !== 'all' && c.subject !== filterSubj) return false;
      if (filterType !== 'all' && c.card_type !== filterType) return false;
      return true;
    });

    main.innerHTML = `
      <div class="card">
        <h2 style="margin:0 0 8px;font-size:18px;">⚡ 高考排雷快刷 &amp; 二级结论避坑词典 (${list.length})</h2>
        <p style="margin:0 0 10px;font-size:13px;color:var(--ink-muted);">所有二级结论都强制附带【红字严苛前提】，专治套公式丢分。</p>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
          <button class="tab-pill ${filterSubj === 'all' ? 'active' : ''}" data-cs="all">全科</button>
          <button class="tab-pill ${filterSubj === 'math' ? 'active' : ''}" data-cs="math">数学</button>
          <button class="tab-pill ${filterSubj === 'physics' ? 'active' : ''}" data-cs="physics">物理</button>
          <button class="tab-pill ${filterSubj === 'chemistry' ? 'active' : ''}" data-cs="chemistry">化学</button>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;">
          <button class="btn btn-sm ${filterType === 'all' ? 'btn-primary' : 'btn-outline'}" data-ct="all">全部类型</button>
          <button class="btn btn-sm ${filterType === 'pitfall_tf' ? 'btn-primary' : 'btn-outline'}" data-ct="pitfall_tf">真伪快判卡</button>
          <button class="btn btn-sm ${filterType === 'formula_dict' ? 'btn-primary' : 'btn-outline'}" data-ct="formula_dict">二级结论避坑词典</button>
        </div>
      </div>

      ${list.map((c) => {
        const isOpen = revealedIds.has(c.id);
        return `
          <div class="card">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px;">
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${subjectBadge(c.subject)}
                <span class="badge ${c.card_type === 'pitfall_tf' ? 'badge-danger' : 'badge-neutral'}">
                  ${c.card_type === 'pitfall_tf' ? '真伪快判' : '二级结论'}
                </span>
                <span class="badge badge-neutral">${escapeHtml(c.category)}</span>
              </div>
              <button class="btn btn-sm btn-outline" data-toggle-card="${c.id}">${isOpen ? '收起' : '揭晓解析'}</button>
            </div>
            <div style="font-size:15px;font-weight:600;">${formatRichText(c.front)}</div>
            ${isOpen ? `
              <div style="margin-top:10px;">
                <div class="card-soft">${formatRichText(c.back_conclusion)}</div>
                ${c.precondition ? `<div class="pitfall-alert"><strong>🚨 适用前提：</strong>${formatRichText(c.precondition)}</div>` : ''}
                ${c.trap_example ? `<div class="feedback-alert"><strong>💣 设坑反例：</strong>${formatRichText(c.trap_example)}</div>` : ''}
              </div>
            ` : ''}
          </div>
        `;
      }).join('')}
    `;

    renderMath(main);
    main.querySelectorAll('[data-cs]').forEach((b) => b.addEventListener('click', () => { filterSubj = b.dataset.cs; draw(); }));
    main.querySelectorAll('[data-ct]').forEach((b) => b.addEventListener('click', () => { filterType = b.dataset.ct; draw(); }));
    main.querySelectorAll('[data-toggle-card]').forEach((b) => b.addEventListener('click', () => {
      const id = Number(b.dataset.toggleCard);
      if (revealedIds.has(id)) revealedIds.delete(id);
      else revealedIds.add(id);
      draw();
    }));
  };
  draw();
}

function renderMistakesView(main, ctx) {
  const { bundle, api, updateBundle, toast } = ctx;
  const student = bundle.student;
  const mistakes = bundle.mistakes || [];
  let filterSubj = 'all';
  let filterStatus = 'all';
  let query = '';
  let imageBase64 = '';
  let isAnalyzing = false;

  const draw = () => {
    if (ctx.activeMistakeId) {
      const m = mistakes.find((x) => x.id === ctx.activeMistakeId);
      if (m) {
        renderMistakeDetail(main, m, ctx, () => {
          ctx.setActiveMistakeId(null);
        });
        return;
      }
    }

    const filtered = mistakes.filter((m) => {
      if (filterSubj !== 'all' && m.subject !== filterSubj) return false;
      if (filterStatus !== 'all' && m.mastery_status !== filterStatus) return false;
      if (query) {
        const hay = `${m.title}${m.transcribed_stem}${m.key_points}${m.method_summary}`.toLowerCase();
        if (!hay.includes(query.toLowerCase())) return false;
      }
      return true;
    });

    main.innerHTML = `
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
          <h2 style="margin:0;font-size:18px;">📸 AI 拍照错题本（数理化小助手）</h2>
          <span class="badge badge-neutral">今日剩余额度：${bundle.dailyAiRemaining ?? 15} / ${bundle.dailyAiLimit ?? 15} 次</span>
        </div>
        <p style="margin:0 0 12px;font-size:13px;color:var(--ink-muted);">
          拍下错题照片或粘贴文字，AI 自动清洗转录为印刷体公式保存、总结考点与通用方法、写出规范解析，并生成 2 道相似例题！
        </p>

        <div id="ai-upload-panel">
          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px;">
            <label class="btn btn-primary" style="cursor:pointer;">
              📷 拍照 / 选择错题图片
              <input type="file" id="mk-photo" accept="image/*" capture="environment" style="display:none;" />
            </label>
            <span id="mk-photo-status" style="font-size:12.5px;color:var(--ink-muted);">${imageBase64 ? '图片已就绪 ✓' : '未选择图片（也可纯输文字）'}</span>
          </div>
          <div id="mk-photo-preview">${imageBase64 ? `<img class="img-preview" src="${imageBase64}" alt="错题预览" />` : ''}</div>

          <div class="field" style="margin-top:10px;">
            <label>补充题目文字（可选，如果图片很清晰可不填）</label>
            <textarea id="mk-raw-text" style="min-height:60px;" placeholder="也可直接把文字版题目粘在这里..."></textarea>
          </div>
          <div class="field">
            <label>你卡在了哪一步？（可选，告诉 AI 小助教更精准）</label>
            <input type="text" id="mk-cause" placeholder="例如：不知道怎么构造同构函数 / 没看懂磁场圆心怎么找" />
          </div>

          <div id="mk-submit-area">
            ${isAnalyzing ? `
              <div class="ai-loading-pulse">
                ✨ AI 正在识图转录公式、提炼考点方法并命制 2 道相似例题，通常需要 5～12 秒...
              </div>
            ` : `
              <button class="btn btn-primary btn-block" id="btn-mk-analyze">🚀 开始 AI 整理错题 + 出 2 道相似例题</button>
            `}
          </div>
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
          <h3 style="margin:0;font-size:16px;">📚 我的数字错题档案库 (${filtered.length})</h3>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px;">
          <button class="tab-pill ${filterSubj === 'all' ? 'active' : ''}" data-ms="all">全科</button>
          <button class="tab-pill ${filterSubj === 'math' ? 'active' : ''}" data-ms="math">数学</button>
          <button class="tab-pill ${filterSubj === 'physics' ? 'active' : ''}" data-ms="physics">物理</button>
          <button class="tab-pill ${filterSubj === 'chemistry' ? 'active' : ''}" data-ms="chemistry">化学</button>
        </div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">
          <button class="btn btn-sm ${filterStatus === 'all' ? 'btn-primary' : 'btn-outline'}" data-mst="all">全部状态</button>
          <button class="btn btn-sm ${filterStatus === 'learning' ? 'btn-primary' : 'btn-outline'}" data-mst="learning">⏳ 待过关变式</button>
          <button class="btn btn-sm ${filterStatus === 'mastered' ? 'btn-primary' : 'btn-outline'}" data-mst="mastered">🏆 已彻底攻克</button>
        </div>
        <input type="text" id="mk-search" placeholder="按考点、题干关键词搜索错题文字..." value="${escapeHtml(query)}" />
      </div>

      ${filtered.length === 0 ? `
        <div class="card" style="text-align:center;color:var(--ink-muted);padding:24px;">
          暂无符合条件的错题记录，快拍一道你最近做错的数理化题试试吧！
        </div>
      ` : filtered.map((m) => `
        <div class="card" style="cursor:pointer;" data-open-mistake="${m.id}">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">
              ${subjectBadge(m.subject)}
              <span class="badge ${m.mastery_status === 'mastered' ? 'badge-success' : 'badge-warn'}">
                ${m.mastery_status === 'mastered' ? '🏆 已双变式过关' : '⏳ 待练相似例题'}
              </span>
              ${m.teacher_comment ? '<span class="badge badge-danger">👩‍🏫 老师已点评</span>' : ''}
            </div>
            <span style="font-size:12px;color:var(--ink-light);">${escapeHtml(m.created_at.slice(0, 10))}</span>
          </div>
          <h3 style="margin:8px 0 6px;font-size:16px;">${escapeHtml(m.title)}</h3>
          <div style="font-size:13px;color:var(--ink-muted);overflow:hidden;max-height:48px;">${formatRichText(m.transcribed_stem.slice(0, 110))}${m.transcribed_stem.length > 110 ? '...' : ''}</div>
          <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--ink-light);">
            <span>变式1：${m.variant1_status === 'mastered' ? '✅' : '⬜'} · 变式2：${m.variant2_status === 'mastered' ? '✅' : '⬜'}</span>
            <span style="color:var(--primary);font-weight:600;">查看解析与 2 道例题 →</span>
          </div>
        </div>
      `).join('')}
    `;

    renderMath(main);

    main.querySelector('#mk-photo')?.addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      main.querySelector('#mk-photo-status').textContent = '正在高清压缩图片...';
      try {
        imageBase64 = await compressImageFile(f, 1400);
        main.querySelector('#mk-photo-status').textContent = '图片已就绪 ✓';
        main.querySelector('#mk-photo-preview').innerHTML = `<img class="img-preview" src="${imageBase64}" alt="错题预览" />`;
      } catch {
        toast('图片读取失败', 'error');
      }
    });

    main.querySelector('#btn-mk-analyze')?.addEventListener('click', async () => {
      const rawText = main.querySelector('#mk-raw-text').value.trim();
      const studentCause = main.querySelector('#mk-cause').value.trim();
      if (!imageBase64 && !rawText) {
        return toast('请先拍照选图或输入题目文字', 'error');
      }
      isAnalyzing = true;
      draw();
      try {
        const res = await api(`/api/student/${encodeURIComponent(student.code)}/mistakes/analyze`, {
          method: 'POST',
          body: { imageBase64, rawText, studentCause },
        });
        isAnalyzing = false;
        imageBase64 = '';
        toast(`整理完成！已存入错题本并生成 2 道相似例题 (${res.usedModel})`, 'success');
        updateBundle(res.bundle, res.mistake.id);
      } catch (err) {
        isAnalyzing = false;
        toast(err.message, 'error');
        draw();
      }
    });

    main.querySelectorAll('[data-ms]').forEach((b) => b.addEventListener('click', () => { filterSubj = b.dataset.ms; draw(); }));
    main.querySelectorAll('[data-mst]').forEach((b) => b.addEventListener('click', () => { filterStatus = b.dataset.mst; draw(); }));
    main.querySelector('#mk-search')?.addEventListener('input', (e) => { query = e.target.value; draw(); });
    main.querySelectorAll('[data-open-mistake]').forEach((el) => el.addEventListener('click', () => {
      ctx.setActiveMistakeId(Number(el.dataset.openMistake));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }));
  };

  draw();
}

function renderMistakeDetail(main, m, ctx, onBack) {
  const { api, updateBundle, toast, bundle } = ctx;
  const student = bundle.student;
  const v1 = m.variant1 || {};
  const v2 = m.variant2 || {};
  const chats = m.chats || [];

  const renderVariantCard = (idx, v, statusVal) => `
    <div class="variant-card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <strong>🔥 相似例题 ${idx}（${idx === 1 ? '同模型巩固' : '变式拔高 / 设坑'}）：${escapeHtml(v.title || '')}</strong>
        <span class="badge ${statusVal === 'mastered' ? 'badge-success' : (statusVal === 'retry' ? 'badge-danger' : 'badge-neutral')}">
          ${statusVal === 'mastered' ? '✅ 已攻克' : (statusVal === 'retry' ? '🔁 需重刷' : '待完成')}
        </span>
      </div>
      <div class="stem-box" style="background:#fff;">${formatRichText(v.stem || '')}</div>

      <div class="hint-box">
        <button class="hint-trigger" data-vt-toggle="hint-${idx}"><span>💡 看一眼提示</span><span>展开 ▾</span></button>
        <div class="hint-body" id="vt-hint-${idx}" style="display:none;">${formatRichText(v.hint || '先识别考查模型与隐含条件')}</div>
      </div>

      <div class="hint-box">
        <button class="hint-trigger" data-vt-toggle="sol-${idx}"><span>👁️ 草稿算完，核对答案与解析</span><span>展开 ▾</span></button>
        <div class="hint-body" id="vt-sol-${idx}" style="display:none;">
          <div style="margin-bottom:8px;padding:8px 10px;background:var(--success-bg);color:#166534;border-radius:8px;font-weight:600;">
            答案：${formatRichText(v.answer || '')}
          </div>
          ${formatRichText(v.solution || '')}
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:10px;">
        <button class="btn btn-sm btn-success" data-v-mark="${idx}" data-v-st="mastered">✅ 这道我做对了</button>
        <button class="btn btn-sm btn-danger" data-v-mark="${idx}" data-v-st="retry">🔁 又卡壳/掉坑了</button>
      </div>
    </div>
  `;

  main.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
        <button class="btn btn-sm btn-secondary" id="mk-detail-back">← 返回错题本</button>
        <div style="display:flex;gap:6px;align-items:center;">
          ${subjectBadge(m.subject)}
          <span class="badge ${m.mastery_status === 'mastered' ? 'badge-success' : 'badge-warn'}">
            ${m.mastery_status === 'mastered' ? '🏆 已双变式过关' : '⏳ 攻克中'}
          </span>
          <button class="btn btn-sm btn-outline" id="btn-del-mistake" style="color:var(--danger);border-color:#fecdd3;">删除</button>
        </div>
      </div>

      <h2 style="margin:0 0 10px;font-size:18px;">${escapeHtml(m.title)}</h2>
      ${m.teacher_comment ? `<div class="feedback-alert" style="margin-bottom:10px;"><strong>👩‍🏫 老师红笔点评：</strong>${escapeHtml(m.teacher_comment)}</div>` : ''}
      ${m.student_cause ? `<div style="font-size:12.5px;color:var(--ink-muted);margin-bottom:8px;"><strong>我的卡点记录：</strong>${escapeHtml(m.student_cause)}</div>` : ''}

      <div style="font-size:13px;font-weight:700;color:var(--ink-muted);margin-bottom:4px;">📄 AI 清洗转录印刷体题干：</div>
      <div class="stem-box">${formatRichText(m.transcribed_stem)}</div>

      ${m.source_image ? `
        <div style="margin-top:10px;">
          <button class="btn btn-sm btn-outline" id="btn-toggle-src-img">${m.has_diagram ? '🖼️ 隐藏原题配图' : '🖼️ 查看原题拍照图片'}</button>
          <div id="src-img-box" style="display:${m.has_diagram ? 'block' : 'none'};">
            <img class="img-preview" src="${escapeHtml(m.source_image)}" alt="原题照片" />
          </div>
        </div>
      ` : ''}

      <div class="ai-method-box">
        <div><strong>🎯 核心考点与破题信号：</strong><br/>${formatRichText(m.key_points)}</div>
        <hr style="border:none;border-top:1px dashed #c7d2fe;margin:10px 0;" />
        <div><strong>🧭 通用解题方法总结：</strong><br/>${formatRichText(m.method_summary)}</div>
      </div>

      <div class="hint-box" style="margin-top:12px;">
        <button class="hint-trigger unlocked" data-vt-toggle="orig-sol"><span>📝 详细规范分步解析</span><span>点击折叠/展开 ▾</span></button>
        <div class="hint-body" id="vt-orig-sol" style="display:block;">
          ${formatRichText(m.detailed_solution)}
          ${m.pitfall_warning ? `<div class="pitfall-alert"><strong>⚠️ 高频易错警示：</strong><br/>${formatRichText(m.pitfall_warning)}</div>` : ''}
        </div>
      </div>
    </div>

    <div class="card">
      <h3 style="margin:0 0 4px;font-size:17px;">🔥 举一反三：2 道梯度相似例题</h3>
      <p style="margin:0;font-size:12.5px;color:var(--ink-muted);">拿草稿纸独立做完，两道都点“做对了”才算真正掌握这道错题！</p>
      ${renderVariantCard(1, v1, m.variant1_status)}
      ${renderVariantCard(2, v2, m.variant2_status)}
    </div>

    <div class="card">
      <h3 style="margin:0 0 6px;font-size:16px;">💬 哪一步没看懂？直接追问 AI 小助教</h3>
      <div class="chat-stream" id="mk-chat-stream">
        ${chats.length === 0 ? '<div style="font-size:13px;color:var(--ink-light);">例如：“第二步为什么可以直接把 e^x 放缩成 x+1？” 或 “变式2的临界条件怎么列？”</div>' : ''}
        ${chats.map((c) => `<div class="chat-bubble ${c.role === 'user' ? 'user' : 'assistant'}">${formatRichText(c.content)}</div>`).join('')}
      </div>
      <div style="display:flex;gap:8px;margin-top:12px;">
        <input type="text" id="mk-ask-input" placeholder="输入你卡住的那一步..." />
        <button class="btn btn-primary" id="btn-mk-ask" style="white-space:nowrap;">发送追问</button>
      </div>
    </div>
  `;

  renderMath(main);

  main.querySelector('#mk-detail-back').addEventListener('click', onBack);
  main.querySelector('#btn-toggle-src-img')?.addEventListener('click', () => {
    const box = main.querySelector('#src-img-box');
    const isHidden = box.style.display === 'none';
    box.style.display = isHidden ? 'block' : 'none';
  });

  main.querySelectorAll('[data-vt-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = main.querySelector(`#vt-${btn.dataset.vtToggle}`);
      if (!target) return;
      target.style.display = target.style.display === 'none' ? 'block' : 'none';
      btn.classList.add('unlocked');
    });
  });

  main.querySelectorAll('[data-v-mark]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const variantIndex = Number(btn.dataset.vMark);
      const status = btn.dataset.vSt;
      btn.disabled = true;
      try {
        const res = await api(`/api/student/${encodeURIComponent(student.code)}/mistakes/${m.id}/variant-status`, {
          method: 'POST',
          body: { variantIndex, status },
        });
        toast(res.mistake.mastery_status === 'mastered' ? '🏆 太棒了！两道变式全部过关！' : '已记录练习状态', 'success');
        updateBundle(res.bundle, m.id);
      } catch (err) {
        btn.disabled = false;
        toast(err.message, 'error');
      }
    });
  });

  const sendAsk = async () => {
    const inp = main.querySelector('#mk-ask-input');
    const q = inp.value.trim();
    if (!q) return;
    const btn = main.querySelector('#btn-mk-ask');
    btn.disabled = true;
    btn.textContent = '思考中...';
    try {
      const res = await api(`/api/student/${encodeURIComponent(student.code)}/mistakes/${m.id}/ask`, {
        method: 'POST',
        body: { question: q },
      });
      updateBundle(res.bundle, m.id);
      setTimeout(() => {
        const stream = document.querySelector('#mk-chat-stream');
        if (stream) stream.scrollTop = stream.scrollHeight;
      }, 50);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = '发送追问';
      toast(err.message, 'error');
    }
  };

  main.querySelector('#btn-mk-ask').addEventListener('click', sendAsk);
  main.querySelector('#mk-ask-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendAsk(); });

  main.querySelector('#btn-del-mistake').addEventListener('click', async () => {
    if (!confirm('确定从错题本删除这道错题吗？')) return;
    const res = await api(`/api/student/${encodeURIComponent(student.code)}/mistakes/${m.id}`, { method: 'DELETE' });
    toast('已删除错题', 'success');
    updateBundle(res.bundle, null);
    onBack();
  });
}

export function openDesktopInstallModal(openModal, student, toast) {
  const originUrl = window.location.origin;
  const widgetSnippet = `// iOS Scriptable 桌面小组件（自动同步 + 离线公式轮播）
const SERVER_URL = "${originUrl}";
const STUDENT_CODE = "${student.code}";
// 完整脚本模板也可在项目 widgets/ios-scriptable-widget.js 查看
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.documentsDirectory(), "shulihua_widget_" + STUDENT_CODE + ".json");
let data = null;
try {
  const req = new Request(SERVER_URL + "/api/widget/" + encodeURIComponent(STUDENT_CODE));
  req.timeoutInterval = 5;
  data = await req.loadJSON();
  if (data && data.ok) fm.writeString(cachePath, JSON.stringify(data));
} catch (e) {
  if (fm.fileExists(cachePath)) data = JSON.parse(fm.readString(cachePath));
}
const w = new ListWidget();
const grad = new LinearGradient();
grad.colors = [new Color("#0f172a"), new Color("#1e1b4b")];
grad.locations = [0, 1];
w.backgroundGradient = grad;
w.url = SERVER_URL;
if (!data) {
  const t = w.addText("数理化私教组件：请先连网同步一次");
  t.textColor = Color.white();
} else {
  const top = w.addStack();
  const title = top.addText("🔥 连胜 " + data.streakDays + " 天 · 今日待刷 " + data.pendingCount + " 项");
  title.font = Font.boldSystemFont(12);
  title.textColor = new Color("#fbbf24");
  w.addSpacer(6);
  const card = data.featuredCard || (data.offlinePack && data.offlinePack[0]);
  const q = w.addText(card ? card.front.replace(/\\\\ce\\{|\\$|\\}/g, "") : "今日任务已清空！");
  q.font = Font.semiboldSystemFont(13);
  q.textColor = Color.white();
  q.lineLimit = 3;
  w.addSpacer(4);
  if (card && card.precondition) {
    const tip = w.addText("⚠️ " + card.precondition.replace(/\\$|\\*/g, ""));
    tip.font = Font.systemFont(11);
    tip.textColor = new Color("#fda4af");
    tip.lineLimit = 2;
  }
}
if (config.runsInWidget) Script.setWidget(w); else w.presentMedium();
Script.complete();`;

  openModal(`
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
      <h3 style="margin:0;">📲 免上架安装到手机桌面 &amp; 桌面小组件</h3>
      <button class="btn btn-sm btn-secondary" id="close-modal">关闭</button>
    </div>

    <div class="card-soft" style="margin-bottom:12px;">
      <div style="font-weight:700;margin-bottom:6px;">方式一：变成桌面上独立的 App 图标（推荐全屏运行）</div>
      <div style="font-size:13px;line-height:1.7;">
        <strong>🍎 iPhone / iPad（必须用 Safari 浏览器打开）：</strong><br/>
        1. 点击底部中间的 <strong>「分享按钮 ⎙」</strong> → 往下滑点击 <strong>「添加到主屏幕」</strong>。<br/>
        2. 桌面会出现独立图标，<strong>永不掉签</strong>，且已自动缓存本周任务，断网也能写题！<br/><br/>
        <strong>🤖 安卓 / 鸿蒙手机（Chrome / Edge / 夸克 / 自带浏览器）：</strong><br/>
        点击浏览器右上角 <strong>「⋮ 菜单」</strong> → 选择 <strong>「添加到主屏幕 / 安装应用」</strong>。
      </div>
    </div>

    <div class="card-soft">
      <div style="font-weight:700;margin-bottom:6px;">方式二：苹果桌面小组件（不点开 App 直接看公式与待刷题数）</div>
      <div style="font-size:13px;margin-bottom:8px;color:var(--ink-muted);">
        在 App Store 搜索安装免费工具 <strong>Scriptable</strong>，新建脚本并一键复制粘贴下方代码，然后在苹果桌面添加中号 Scriptable 小组件即可：
      </div>
      <textarea id="widget-code-box" readonly style="font-family:monospace;font-size:11.5px;height:150px;">${escapeHtml(widgetSnippet)}</textarea>
      <button class="btn btn-primary btn-sm btn-block" id="copy-widget-code" style="margin-top:8px;">📋 一键复制该生专属桌面小组件代码</button>
    </div>
  `, (modalEl) => {
    modalEl.querySelector('#close-modal').addEventListener('click', () => openModal(null));
    modalEl.querySelector('#copy-widget-code').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(widgetSnippet);
        toast('已复制小组件脚本代码！', 'success');
      } catch {
        modalEl.querySelector('#widget-code-box').select();
        document.execCommand('copy');
        toast('已复制小组件脚本代码！', 'success');
      }
    });
  });
}
