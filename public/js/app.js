import { escapeHtml } from './math-render.js';
import { renderStudentShell } from './student-views.js';
import { renderTeacherShell } from './teacher-views.js';

const STORAGE_ROLE = 'shulihua_role';
const STORAGE_CODE = 'shulihua_student_code';
const STORAGE_PIN = 'shulihua_teacher_pin';
const STORAGE_QUEUE = 'shulihua_offline_queue';

const appRoot = document.getElementById('app');
const toastRoot = document.getElementById('toast-root');
const modalRoot = document.getElementById('modal-root');

const state = {
  role: localStorage.getItem(STORAGE_ROLE) || '',
  studentCode: localStorage.getItem(STORAGE_CODE) || '',
  teacherPin: localStorage.getItem(STORAGE_PIN) || '',
  studentTab: 'today',
  teacherTab: 'overview',
  labPreset: 'math-tangent',
  activeTask: null,
  activeMistakeId: null,
  bundle: null,
  overview: null,
  sysInfo: null,
  isOffline: !navigator.onLine,
  selectedStudentId: null,
};

function toast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  toastRoot.appendChild(el);
  setTimeout(() => el.remove(), 3200);
}

function openModal(html, onMount) {
  if (!html) {
    modalRoot.innerHTML = '';
    return;
  }
  modalRoot.innerHTML = `<div class="modal-backdrop"><div class="modal-panel">${html}</div></div>`;
  const panel = modalRoot.querySelector('.modal-panel');
  modalRoot.querySelector('.modal-backdrop').addEventListener('click', (e) => {
    if (e.target === e.currentTarget) modalRoot.innerHTML = '';
  });
  if (onMount) onMount(panel);
}

async function api(url, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (state.teacherPin && url.startsWith('/api/teacher')) {
    headers['x-teacher-pin'] = state.teacherPin;
  }
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const rawText = await res.text();
  let data = null;
  try {
    data = rawText ? JSON.parse(rawText) : {};
  } catch {
    throw new Error(
      res.status === 504 || res.status === 502 || res.status === 503
        ? '云端服务响应超时或暂时繁忙，请稍候点击重试一次'
        : `请求失败 (${res.status})`
    );
  }
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

function getPendingQueue() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_QUEUE) || '[]');
  } catch {
    return [];
  }
}

function savePendingQueue(q) {
  localStorage.setItem(STORAGE_QUEUE, JSON.stringify(q));
}

async function flushOfflineQueue() {
  if (!state.studentCode) return;
  const q = getPendingQueue().filter((x) => x.studentCode === state.studentCode);
  if (!q.length) return;
  try {
    const res = await api(`/api/student/${encodeURIComponent(state.studentCode)}/complete`, {
      method: 'POST',
      body: { items: q.map((x) => x.payload) },
    });
    const rest = getPendingQueue().filter((x) => x.studentCode !== state.studentCode);
    savePendingQueue(rest);
    state.bundle = res.bundle;
    localStorage.setItem(`shulihua_bundle_${state.studentCode}`, JSON.stringify(res.bundle));
    state.isOffline = false;
    toast(`联网成功，已自动回传 ${q.length} 条离线打卡记录！`, 'success');
    render();
  } catch {
    // Still offline
  }
}

async function loadStudentBundle(code) {
  try {
    const bundle = await api(`/api/student/${encodeURIComponent(code)}/bundle`);
    state.bundle = bundle;
    state.isOffline = false;
    localStorage.setItem(`shulihua_bundle_${code}`, JSON.stringify(bundle));
    await flushOfflineQueue();
  } catch (err) {
    const cached = localStorage.getItem(`shulihua_bundle_${code}`);
    if (cached) {
      state.bundle = JSON.parse(cached);
      state.isOffline = true;
      toast('当前处于离线模式，已加载本地缓存学习包', 'info');
    } else {
      throw err;
    }
  }
}

async function handleCompleteTask(payload) {
  const code = state.studentCode;
  try {
    const res = await api(`/api/student/${encodeURIComponent(code)}/complete`, {
      method: 'POST',
      body: payload,
    });
    state.bundle = res.bundle;
    localStorage.setItem(`shulihua_bundle_${code}`, JSON.stringify(res.bundle));
    state.isOffline = false;
    const days = res.latest?.intervalDays || 1;
    toast(`打卡成功！🔥 已安排 ${days} 天后复盘`, 'success');
  } catch {
    // Offline fallback: queue locally and update local bundle optimistically
    const q = getPendingQueue();
    q.push({ studentCode: code, payload });
    savePendingQueue(q);
    state.isOffline = true;
    if (state.bundle) {
      if (payload.assignmentId) {
        state.bundle.todayQueue = state.bundle.todayQueue.filter((t) => t.id !== payload.assignmentId);
      }
      state.bundle.completedTodayCount += 1;
      localStorage.setItem(`shulihua_bundle_${code}`, JSON.stringify(state.bundle));
    }
    toast('已记录到离线队列，连网时自动同步给老师！', 'info');
  }
  render();
}

async function loadTeacherWorkspace() {
  const host = String(window.location.hostname || '').toLowerCase();
  const isLocal =
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
  const sysInfoUrl = isLocal
    ? '/api/system-info'
    : `/api/system-info?origin=${encodeURIComponent(window.location.origin)}`;
  const [overview, sysInfo] = await Promise.all([
    api('/api/teacher/overview'),
    api(sysInfoUrl),
  ]);
  state.overview = overview;
  state.sysInfo = sysInfo;
}

function renderLogin() {
  appRoot.innerHTML = `
    <div class="login-shell">
      <div class="login-card">
        <div style="display:flex;align-items:center;gap:12px;margin-bottom:18px;">
          <img src="/icons/icon-192.png" alt="Logo" style="width:48px;height:48px;border-radius:12px;" />
          <div>
            <h1 style="margin:0;font-size:20px;">数理化私教冲刺助手</h1>
            <p style="margin:2px 0 0;font-size:12.5px;color:var(--ink-muted);">高中数学 · 物理 · 化学 课后 5 分钟闭环系统</p>
          </div>
        </div>

        <div class="card-soft" style="margin-bottom:14px;">
          <div style="font-weight:700;margin-bottom:8px;">👨‍🎓 学生入口（输入老师给的口令）</div>
          <div style="display:flex;gap:8px;">
            <input type="text" id="login-code" value="${escapeHtml(state.studentCode || 'S01')}" placeholder="例如 S01" style="text-transform:uppercase;" />
            <button class="btn btn-primary" id="btn-login-student" style="white-space:nowrap;">进入学习</button>
          </div>
          <div style="margin-top:8px;font-size:12px;color:var(--ink-light);">
            体验预设口令：<code>S01</code>（林知夏·高三） 或 <code>S02</code>（周子昂·高二）
          </div>
        </div>

        <div class="card-soft">
          <div style="font-weight:700;margin-bottom:8px;">👩‍🏫 教师工作台入口</div>
          <div style="display:flex;gap:8px;">
            <input type="password" id="login-pin" placeholder="输入教师口令（初始 8888）" />
            <button class="btn btn-outline" id="btn-login-teacher" style="white-space:nowrap;">登录管理</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const doStudentLogin = async () => {
    const code = appRoot.querySelector('#login-code').value.trim().toUpperCase();
    if (!code) return toast('请输入学生口令', 'error');
    try {
      await loadStudentBundle(code);
      state.role = 'student';
      state.studentCode = code;
      state.studentTab = 'today';
      state.activeTask = null;
      localStorage.setItem(STORAGE_ROLE, 'student');
      localStorage.setItem(STORAGE_CODE, code);
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  const doTeacherLogin = async () => {
    const pin = appRoot.querySelector('#login-pin').value.trim();
    if (!pin) return toast('请输入教师口令', 'error');
    try {
      await api('/api/auth/teacher', { method: 'POST', body: { pin } });
      state.role = 'teacher';
      state.teacherPin = pin;
      state.teacherTab = 'overview';
      localStorage.setItem(STORAGE_ROLE, 'teacher');
      localStorage.setItem(STORAGE_PIN, pin);
      await loadTeacherWorkspace();
      render();
    } catch (err) {
      toast(err.message, 'error');
    }
  };

  appRoot.querySelector('#btn-login-student').addEventListener('click', doStudentLogin);
  appRoot.querySelector('#btn-login-teacher').addEventListener('click', doTeacherLogin);
  appRoot.querySelector('#login-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') doStudentLogin(); });
  appRoot.querySelector('#login-pin').addEventListener('keydown', (e) => { if (e.key === 'Enter') doTeacherLogin(); });
}

function render() {
  if (state.role === 'student' && state.bundle) {
    renderStudentShell(appRoot, {
      bundle: state.bundle,
      activeTab: state.studentTab,
      labPreset: state.labPreset,
      activeTask: state.activeTask,
      activeMistakeId: state.activeMistakeId,
      setActiveMistakeId: (id) => { state.activeMistakeId = id; render(); },
      isOffline: state.isOffline,
      pendingSyncCount: getPendingQueue().filter((x) => x.studentCode === state.studentCode).length,
      setTab: (tab) => { state.studentTab = tab; state.activeTask = null; state.activeMistakeId = null; render(); window.scrollTo(0, 0); },
      api,
      updateBundle: (nextBundle, keepMistakeId = null) => {
        state.bundle = nextBundle;
        if (keepMistakeId !== undefined && keepMistakeId !== null) state.activeMistakeId = keepMistakeId;
        localStorage.setItem(`shulihua_bundle_${state.studentCode}`, JSON.stringify(nextBundle));
        render();
      },
      openModal,
      toast,
      onCompleteTask: handleCompleteTask,
      onLogout: () => {
        state.role = ''; state.bundle = null; state.activeTask = null; state.activeMistakeId = null;
        localStorage.removeItem(STORAGE_ROLE);
        render();
      },
    });
    return;
  }

  if (state.role === 'teacher' && state.overview) {
    renderTeacherShell(appRoot, {
      overview: state.overview,
      sysInfo: state.sysInfo,
      activeTab: state.teacherTab,
      selectedStudentId: state.selectedStudentId,
      setSelectedStudentId: (id) => { state.selectedStudentId = id; },
      setTab: (tab) => { state.teacherTab = tab; render(); window.scrollTo(0, 0); },
      api,
      toast,
      reloadOverview: async () => {
        await loadTeacherWorkspace();
        render();
      },
      onLogout: () => {
        state.role = ''; state.teacherPin = ''; state.overview = null;
        localStorage.removeItem(STORAGE_ROLE);
        localStorage.removeItem(STORAGE_PIN);
        render();
      },
    });
    return;
  }

  renderLogin();
}

async function boot() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }
  window.addEventListener('online', () => {
    state.isOffline = false;
    flushOfflineQueue();
  });
  window.addEventListener('offline', () => {
    state.isOffline = true;
    render();
  });

  try {
    if (state.role === 'student' && state.studentCode) {
      await loadStudentBundle(state.studentCode);
    } else if (state.role === 'teacher' && state.teacherPin) {
      await loadTeacherWorkspace();
    }
  } catch {
    state.role = '';
  }
  render();
}

boot();
