import { escapeHtml } from './math-render.js';
import { renderStudentShell } from './student-views.js';
import { renderTeacherShell } from './teacher-views.js';

const STORAGE_ROLE = 'shulihua_role';
const STORAGE_CODE = 'shulihua_student_code';
const STORAGE_PIN = 'shulihua_teacher_pin';

const appRoot = document.getElementById('app');
const toastRoot = document.getElementById('toast-root');
const modalRoot = document.getElementById('modal-root');

const state = {
  role: localStorage.getItem(STORAGE_ROLE) || '',
  studentCode: localStorage.getItem(STORAGE_CODE) || '',
  teacherPin: localStorage.getItem(STORAGE_PIN) || '',
  studentTab: 'knowledge',
  teacherTab: 'knowledge',
  activeMistakeId: null,
  teacherMistakeId: null,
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
  setTimeout(() => el.remove(), 3400);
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

async function loadStudentBundle(code) {
  try {
    const bundle = await api(`/api/student/${encodeURIComponent(code)}/bundle`);
    state.bundle = bundle;
    state.isOffline = false;
    localStorage.setItem(`shulihua_bundle_${code}`, JSON.stringify(bundle));
  } catch (err) {
    const cached = localStorage.getItem(`shulihua_bundle_${code}`);
    if (cached) {
      state.bundle = JSON.parse(cached);
      state.isOffline = true;
      toast('当前处于离线模式，已加载本地缓存数据', 'info');
    } else {
      throw err;
    }
  }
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
            <h1 style="margin:0;font-size:20px;">数理化私教助手</h1>
            <p style="margin:2px 0 0;font-size:12.5px;color:var(--ink-muted);">高中数学 · 物理 · 化学 | 考点整理 · 错题本 · 智能总结</p>
          </div>
        </div>

        <div class="card-soft" style="margin-bottom:14px;">
          <div style="font-weight:700;margin-bottom:8px;">👨‍🎓 学生入口</div>
          <div style="display:flex;gap:8px;">
            <input type="text" id="login-code" value="${escapeHtml(state.studentCode || '')}" placeholder="输入学生口令，例如 S01" style="text-transform:uppercase;" />
            <button class="btn btn-primary" id="btn-login-student" style="white-space:nowrap;">进入</button>
          </div>
          <div style="margin-top:8px;font-size:12px;color:var(--ink-light);">
            输入老师分配给你的专属学生口令查看考点与错题本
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
      state.studentTab = 'knowledge';
      state.activeMistakeId = null;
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
      state.teacherTab = 'knowledge';
      state.teacherMistakeId = null;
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
      activeMistakeId: state.activeMistakeId,
      setActiveMistakeId: (id) => { state.activeMistakeId = id; render(); window.scrollTo(0, 0); },
      isOffline: state.isOffline,
      setTab: (tab) => { state.studentTab = tab; state.activeMistakeId = null; render(); window.scrollTo(0, 0); },
      api,
      updateBundle: (nextBundle, keepMistakeId = null) => {
        state.bundle = nextBundle;
        if (keepMistakeId !== undefined && keepMistakeId !== null) state.activeMistakeId = keepMistakeId;
        localStorage.setItem(`shulihua_bundle_${state.studentCode}`, JSON.stringify(nextBundle));
        render();
      },
      reloadBundle: async () => {
        await loadStudentBundle(state.studentCode);
        render();
      },
      openModal,
      toast,
      onLogout: () => {
        state.role = ''; state.bundle = null; state.activeMistakeId = null;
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
      activeMistakeId: state.teacherMistakeId,
      setActiveMistakeId: (id) => { state.teacherMistakeId = id; render(); window.scrollTo(0, 0); },
      setTab: (tab) => { state.teacherTab = tab; state.teacherMistakeId = null; render(); window.scrollTo(0, 0); },
      api,
      openModal,
      toast,
      reloadOverview: async () => {
        await loadTeacherWorkspace();
        render();
      },
      onLogout: () => {
        state.role = ''; state.teacherPin = ''; state.overview = null; state.teacherMistakeId = null;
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
    if (state.role === 'student' && state.studentCode) loadStudentBundle(state.studentCode).then(render).catch(() => {});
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
