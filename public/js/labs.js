import { formatRichText, renderMath } from './math-render.js';

export function renderLabsView(container, initialLab = 'math-tangent') {
  let activeLab = initialLab || 'math-tangent';

  container.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px;margin-bottom:12px;">
        <div>
          <h2 style="margin:0;font-size:18px;">🧪 高中数理化交互式动态实验室（离线可用）</h2>
          <p style="margin:4px 0 0;font-size:13px;color:var(--ink-muted);">拖动滑块观察临界相切与图像跳变，把抽象概念直接“看懂”。</p>
        </div>
      </div>
      <div class="teacher-tabs" id="lab-switcher">
        <button class="tab-pill ${activeLab === 'math-tangent' ? 'active' : ''}" data-lab="math-tangent">📐 数学：指对放缩 &amp; 三角平移</button>
        <button class="tab-pill ${activeLab === 'phys-magnetic' ? 'active' : ''}" data-lab="phys-magnetic">🧲 物理：有界磁场放缩圆临界</button>
        <button class="tab-pill ${activeLab === 'chem-equilibrium' ? 'active' : ''}" data-lab="chem-equilibrium">⚗️ 化学：合成氨平衡 v-t 图像</button>
      </div>
      <div id="lab-stage"></div>
    </div>
  `;

  const stage = container.querySelector('#lab-stage');
  const switcher = container.querySelector('#lab-switcher');

  const mountActive = () => {
    switcher.querySelectorAll('.tab-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.lab === activeLab);
    });
    if (activeLab === 'math-tangent') mountMathLab(stage);
    else if (activeLab === 'phys-magnetic') mountPhysicsLab(stage);
    else mountChemistryLab(stage);
    renderMath(stage);
  };

  switcher.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-lab]');
    if (!btn) return;
    activeLab = btn.dataset.lab;
    mountActive();
  });

  mountActive();
}

function setupHiDPICanvas(canvas, cssHeight = 300) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssWidth = Math.max(300, canvas.parentElement.clientWidth - 20);
  canvas.style.width = `${cssWidth}px`;
  canvas.style.height = `${cssHeight}px`;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w: cssWidth, h: cssHeight };
}

function mountMathLab(stage) {
  let mode = 'exp'; // 'exp' | 'trig'
  let paramA = 2.72;
  let tangentX0 = 1.0;
  let trigA = 1.5;
  let trigW = 2.0;
  let trigPhi = 1.05; // ~ pi/3

  stage.innerHTML = `
    <div style="display:flex;gap:8px;margin-bottom:10px;flex-wrap:wrap;">
      <button class="btn btn-sm btn-primary" id="math-mode-exp">模式 A：指对切线放缩与 $e^x - ax = 0$ 零点</button>
      <button class="btn btn-sm btn-outline" id="math-mode-trig">模式 B：$\\sin(\\omega x + \\varphi)$ 平移避坑对比</button>
    </div>
    <div class="lab-canvas-wrap">
      <canvas id="math-canvas" class="lab-canvas"></canvas>
    </div>
    <div id="math-controls"></div>
    <div id="math-readout" class="card-soft" style="margin-top:10px;font-size:13.5px;"></div>
  `;

  const canvas = stage.querySelector('#math-canvas');
  const ctrlBox = stage.querySelector('#math-controls');
  const readout = stage.querySelector('#math-readout');

  function drawExpMode() {
    const { ctx, w, h } = setupHiDPICanvas(canvas, 300);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    const xMin = -2.2, xMax = 3.8, yMin = -2.2, yMax = 6.2;
    const toX = (x) => ((x - xMin) / (xMax - xMin)) * w;
    const toY = (y) => h - ((y - yMin) / (yMax - yMin)) * h;

    // Grid
    ctx.strokeStyle = 'rgba(148,163,184,0.14)';
    ctx.lineWidth = 1;
    for (let x = -2; x <= 3; x++) {
      ctx.beginPath(); ctx.moveTo(toX(x), 0); ctx.lineTo(toX(x), h); ctx.stroke();
    }
    for (let y = -2; y <= 6; y++) {
      ctx.beginPath(); ctx.moveTo(0, toY(y)); ctx.lineTo(w, toY(y)); ctx.stroke();
    }
    // Axes
    ctx.strokeStyle = 'rgba(226,232,240,0.45)';
    ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(0, toY(0)); ctx.lineTo(w, toY(0)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(toX(0), 0); ctx.lineTo(toX(0), h); ctx.stroke();

    const plotFn = (fn, color, lineW = 2.2, dashed = false, xStart = xMin, xEnd = xMax) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = lineW;
      if (dashed) ctx.setLineDash([6, 4]);
      ctx.beginPath();
      let started = false;
      for (let px = 0; px <= w; px += 2) {
        const x = xMin + (px / w) * (xMax - xMin);
        if (x < xStart || x > xEnd) continue;
        const y = fn(x);
        if (!Number.isFinite(y) || y < yMin - 3 || y > yMax + 3) {
          started = false;
          continue;
        }
        const py = toY(y);
        if (!started) { ctx.moveTo(px, py); started = true; }
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    };

    // y = e^x (indigo-cyan)
    plotFn((x) => Math.exp(x), '#38bdf8', 2.6);
    // y = x + 1 (dashed light blue)
    plotFn((x) => x + 1, '#93c5fd', 1.4, true);
    // y = ln(x) (emerald)
    plotFn((x) => Math.log(x), '#34d399', 2.4, false, 0.02, xMax);
    // y = x - 1 (dashed emerald)
    plotFn((x) => x - 1, '#6ee7b7', 1.4, true);
    // y = a*x (amber)
    plotFn((x) => paramA * x, '#fbbf24', 2.2);

    // Highlight x0 point on e^x and x+1
    const yExp = Math.exp(tangentX0);
    const yLin = tangentX0 + 1;
    ctx.fillStyle = '#f43f5e';
    ctx.beginPath(); ctx.arc(toX(tangentX0), toY(yExp), 4.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#93c5fd';
    ctx.beginPath(); ctx.arc(toX(tangentX0), toY(yLin), 4, 0, Math.PI * 2); ctx.fill();

    // Tangent point (1, e) when a ~ e
    ctx.fillStyle = '#fbbf24';
    ctx.beginPath(); ctx.arc(toX(1), toY(Math.E), 4.5, 0, Math.PI * 2); ctx.fill();

    // Legend
    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#38bdf8'; ctx.fillText('y = e^x', 12, 20);
    ctx.fillStyle = '#93c5fd'; ctx.fillText('y = x+1 (切线)', 72, 20);
    ctx.fillStyle = '#34d399'; ctx.fillText('y = ln x', 175, 20);
    ctx.fillStyle = '#fbbf24'; ctx.fillText(`y = ${paramA.toFixed(2)}x`, 235, 20);

    const diff = yExp - yLin;
    const rootsDesc = paramA < 0 ? '0 个交点' : (Math.abs(paramA - Math.E) < 0.04 ? '⚡ 临界相切：1 个交点 (切点 x=1, a=e≈2.718)' : (paramA > Math.E ? '2 个不同零点' : '0 个交点（e^x > ax 恒成立）'));
    readout.innerHTML = `
      <div><strong>1. 零点临界监测（$e^x - ax = 0$）：</strong> <span style="color:${paramA >= Math.E ? 'var(--danger)' : 'var(--success)'};font-weight:700;">${rootsDesc}</span></div>
      <div style="margin-top:4px;"><strong>2. 放缩误差实时验算：</strong> 在 $x_0 = ${tangentX0.toFixed(2)}$ 处，$e^{x_0} = ${yExp.toFixed(3)}$，$x_0 + 1 = ${yLin.toFixed(3)}$，差值 $\\Delta y = ${diff.toFixed(4)} \\ge 0$（仅在 $x=0$ 取等）。</div>
    `;
    renderMath(readout);
  }

  function drawTrigMode() {
    const { ctx, w, h } = setupHiDPICanvas(canvas, 300);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    const xMin = -Math.PI, xMax = Math.PI * 2, yMin = -2.6, yMax = 2.6;
    const toX = (x) => ((x - xMin) / (xMax - xMin)) * w;
    const toY = (y) => h - ((y - yMin) / (yMax - yMin)) * h;

    ctx.strokeStyle = 'rgba(148,163,184,0.15)';
    ctx.lineWidth = 1;
    for (let k = -2; k <= 4; k++) {
      const px = toX((k * Math.PI) / 2);
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, h); ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(226,232,240,0.45)';
    ctx.beginPath(); ctx.moveTo(0, toY(0)); ctx.lineTo(w, toY(0)); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(toX(0), 0); ctx.lineTo(toX(0), h); ctx.stroke();

    const plot = (fn, color, dashed = false) => {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.4;
      if (dashed) ctx.setLineDash([6, 5]);
      ctx.beginPath();
      for (let px = 0; px <= w; px += 2) {
        const x = xMin + (px / w) * (xMax - xMin);
        const py = toY(fn(x));
        if (px === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.restore();
    };

    // Base: A sin(w x)
    plot((x) => trigA * Math.sin(trigW * x), 'rgba(148,163,184,0.5)', true);
    // Correct: A sin(w(x + phi/w)) = A sin(w x + phi)
    plot((x) => trigA * Math.sin(trigW * x + trigPhi), '#38bdf8');
    // Common mistake: A sin(w(x + phi))
    plot((x) => trigA * Math.sin(trigW * (x + trigPhi)), '#fb7185', true);

    ctx.font = '12px sans-serif';
    ctx.fillStyle = '#94a3b8'; ctx.fillText('虚线灰: Asin(ωx)', 12, 20);
    ctx.fillStyle = '#38bdf8'; ctx.fillText('实线蓝: 正确 Asin(ωx+φ)', 125, 20);
    ctx.fillStyle = '#fb7185'; ctx.fillText('虚线红: 错移 Asin[ω(x+φ)]', 278, 20);

    const correctShift = -trigPhi / trigW;
    readout.innerHTML = `
      <div><strong>左加右减只针对“纯 $x$”：</strong> 从 $y=${trigA.toFixed(1)}\\sin(${trigW.toFixed(1)}x)$ 变为 $y=${trigA.toFixed(1)}\\sin(${trigW.toFixed(1)}x + ${trigPhi.toFixed(2)})$：</div>
      <div style="margin-top:4px;">✅ 正确平移量：提取 $\\omega$ 得 $\\omega(x + \\frac{\\varphi}{\\omega})$，向左平移 $\\frac{\\varphi}{\\omega} = ${Math.abs(correctShift).toFixed(2)}$；❌ 常见错法：直接左移 $\\varphi = ${trigPhi.toFixed(2)}$（图中红蓝两条曲线明显错位！）。</div>
    `;
    renderMath(readout);
  }

  function renderControls() {
    if (mode === 'exp') {
      ctrlBox.innerHTML = `
        <div class="slider-row"><span>直线斜率 $a$</span><input type="range" id="sl-a" min="0.5" max="4.2" step="0.02" value="${paramA}"><span>${paramA.toFixed(2)}</span></div>
        <div class="slider-row"><span>检验点 $x_0$</span><input type="range" id="sl-x0" min="-1.5" max="2.2" step="0.05" value="${tangentX0}"><span>${tangentX0.toFixed(2)}</span></div>
      `;
      ctrlBox.querySelector('#sl-a').addEventListener('input', (e) => { paramA = Number(e.target.value); renderControls(); drawExpMode(); });
      ctrlBox.querySelector('#sl-x0').addEventListener('input', (e) => { tangentX0 = Number(e.target.value); renderControls(); drawExpMode(); });
      drawExpMode();
    } else {
      ctrlBox.innerHTML = `
        <div class="slider-row"><span>振幅 $A$</span><input type="range" id="sl-ta" min="0.6" max="2.3" step="0.1" value="${trigA}"><span>${trigA.toFixed(1)}</span></div>
        <div class="slider-row"><span>角频率 $\\omega$</span><input type="range" id="sl-tw" min="0.5" max="3.5" step="0.1" value="${trigW}"><span>${trigW.toFixed(1)}</span></div>
        <div class="slider-row"><span>初相 $\\varphi$</span><input type="range" id="sl-tp" min="0.2" max="2.5" step="0.05" value="${trigPhi}"><span>${trigPhi.toFixed(2)}</span></div>
      `;
      ctrlBox.querySelector('#sl-ta').addEventListener('input', (e) => { trigA = Number(e.target.value); renderControls(); drawTrigMode(); });
      ctrlBox.querySelector('#sl-tw').addEventListener('input', (e) => { trigW = Number(e.target.value); renderControls(); drawTrigMode(); });
      ctrlBox.querySelector('#sl-tp').addEventListener('input', (e) => { trigPhi = Number(e.target.value); renderControls(); drawTrigMode(); });
      drawTrigMode();
    }
    renderMath(ctrlBox);
  }

  stage.querySelector('#math-mode-exp').addEventListener('click', () => {
    mode = 'exp';
    stage.querySelector('#math-mode-exp').className = 'btn btn-sm btn-primary';
    stage.querySelector('#math-mode-trig').className = 'btn btn-sm btn-outline';
    renderControls();
  });
  stage.querySelector('#math-mode-trig').addEventListener('click', () => {
    mode = 'trig';
    stage.querySelector('#math-mode-trig').className = 'btn btn-sm btn-primary';
    stage.querySelector('#math-mode-exp').className = 'btn btn-sm btn-outline';
    renderControls();
  });

  renderControls();
}

function mountPhysicsLab(stage) {
  let vel = 4.0;
  let magB = 1.5;
  let alphaDeg = 60;
  let widthD = 4.0;

  stage.innerHTML = `
    <div class="lab-canvas-wrap">
      <canvas id="phys-canvas" class="lab-canvas"></canvas>
    </div>
    <div id="phys-controls">
      <div class="slider-row"><span>入射速率 $v$</span><input type="range" id="ph-v" min="1.5" max="7.5" step="0.1" value="${vel}"><span id="ph-v-val">${vel.toFixed(1)}</span></div>
      <div class="slider-row"><span>磁场强度 $B$</span><input type="range" id="ph-b" min="0.8" max="3.0" step="0.1" value="${magB}"><span id="ph-b-val">${magB.toFixed(1)}</span></div>
      <div class="slider-row"><span>边界夹角 $\\alpha$</span><input type="range" id="ph-a" min="20" max="85" step="1" value="${alphaDeg}"><span id="ph-a-val">${alphaDeg}°</span></div>
      <div class="slider-row"><span>磁场宽度 $d$</span><input type="range" id="ph-d" min="2.0" max="6.0" step="0.2" value="${widthD}"><span id="ph-d-val">${widthD.toFixed(1)}</span></div>
    </div>
    <div id="phys-readout" class="card-soft" style="margin-top:10px;font-size:13.5px;"></div>
  `;

  const canvas = stage.querySelector('#phys-canvas');
  const readout = stage.querySelector('#phys-readout');

  function draw() {
    const { ctx, w, h } = setupHiDPICanvas(canvas, 300);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    // Physical R = (m*v)/(q*B), take m/q = 1 for clean scale
    const R = vel / magB;
    const scale = 34; // px per unit
    const leftX = w * 0.25;
    const rightX = leftX + widthD * scale;
    const entryY = h * 0.62;

    // Shaded magnetic field zone
    ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.fillRect(leftX, 18, widthD * scale, h - 36);

    // Boundaries
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(leftX, 18); ctx.lineTo(leftX, h - 18); ctx.stroke();
    ctx.setLineDash([6, 5]);
    ctx.beginPath(); ctx.moveTo(rightX, 18); ctx.lineTo(rightX, h - 18); ctx.stroke();
    ctx.setLineDash([]);

    // Draw '×' magnetic field symbols
    ctx.fillStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.font = '13px monospace';
    for (let gx = leftX + 16; gx < rightX - 10; gx += 32) {
      for (let gy = 34; gy < h - 24; gy += 32) {
        ctx.fillText('×', gx, gy);
      }
    }

    // 正电荷 +q 与左边界向下方向成 alphaDeg 角射入向里磁场 (⊗)
    // Screen coords: +x right, +y down. Velocity unit = (sin a, cos a).
    // Lorentz force q(v x B) points toward center offset (+cos a, -sin a)
    const alpha = (alphaDeg * Math.PI) / 180;
    const rPx = R * scale;
    const cx = leftX + rPx * Math.cos(alpha);
    const cy = entryY - rPx * Math.sin(alpha);

    // Trace exact circular arc step-by-step from phi0 = pi - alpha decreasing
    const phi0 = Math.PI - alpha;
    const points = [{ x: leftX, y: entryY }];
    let phi = phi0;
    let exitSide = 'none';
    const dPhi = -0.008;
    for (let step = 1; step <= 800; step++) {
      phi = phi0 + step * dPhi;
      const px = cx + rPx * Math.cos(phi);
      const py = cy + rPx * Math.sin(phi);
      if (px > rightX) {
        exitSide = 'right';
        break;
      }
      if (px < leftX && step > 3) {
        exitSide = 'left';
        break;
      }
      points.push({ x: px, y: py });
      if (Math.abs(step * dPhi) >= Math.PI * 1.99) break;
    }

    // Draw radius lines & center
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.5)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(leftX, entryY); ctx.lineTo(cx, cy);
    const lastPt = points[points.length - 1];
    ctx.lineTo(lastPt.x, lastPt.y);
    ctx.stroke();
    ctx.setLineDash([]);

    // Draw trajectory arc
    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 3;
    ctx.beginPath();
    points.forEach((pt, idx) => {
      if (idx === 0) ctx.moveTo(pt.x, pt.y);
      else ctx.lineTo(pt.x, pt.y);
    });
    ctx.stroke();

    // Entry point & Center point
    ctx.fillStyle = '#34d399';
    ctx.beginPath(); ctx.arc(leftX, entryY, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#f43f5e';
    ctx.beginPath(); ctx.arc(cx, cy, 4.5, 0, Math.PI * 2); ctx.fill();

    // Labels
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '12px sans-serif';
    ctx.fillText('O (入射)', leftX - 54, entryY + 4);
    ctx.fillText("O' (圆心)", cx + 8, cy - 6);
    ctx.fillText(`d = ${widthD.toFixed(1)}`, (leftX + rightX) / 2 - 16, 28);

    const rCrit = widthD / (1 + Math.cos(alpha));
    const maxReach = R * (1 + Math.cos(alpha));
    const isNearTangent = Math.abs(maxReach - widthD) < 0.12;
    const statusText = exitSide === 'right'
      ? '❌ 已穿透右边界射出（$R(1+\\cos\\alpha) > d$）'
      : (isNearTangent ? '⚡ 恰好与右边界相切临界！$R(1+\\cos\\alpha) = d$' : '✅ 未穿透右边界，从左边界折返射出');

    const turnDeg = Math.round(((phi0 - phi) * 180) / Math.PI);
    readout.innerHTML = `
      <div><strong>当前几何判据：</strong> <span style="color:${exitSide === 'right' ? 'var(--danger)' : 'var(--success)'};font-weight:700;">${statusText}</span></div>
      <div style="margin-top:4px;">回旋半径 $R = \\frac{mv}{qB} = ${R.toFixed(2)}$；临界半径 $R_{\\text{临界}} = \\frac{d}{1+\\cos\\alpha} = ${rCrit.toFixed(2)}$；轨迹偏转角 $\\theta \\approx ${turnDeg}^\\circ$。</div>
    `;
    renderMath(readout);
  }

  ['ph-v', 'ph-b', 'ph-a', 'ph-d'].forEach((id) => {
    stage.querySelector(`#${id}`).addEventListener('input', () => {
      vel = Number(stage.querySelector('#ph-v').value);
      magB = Number(stage.querySelector('#ph-b').value);
      alphaDeg = Number(stage.querySelector('#ph-a').value);
      widthD = Number(stage.querySelector('#ph-d').value);
      stage.querySelector('#ph-v-val').textContent = vel.toFixed(1);
      stage.querySelector('#ph-b-val').textContent = magB.toFixed(1);
      stage.querySelector('#ph-a-val').textContent = `${alphaDeg}°`;
      stage.querySelector('#ph-d-val').textContent = widthD.toFixed(1);
      draw();
    });
  });

  draw();
}

function mountChemistryLab(stage) {
  // Reaction: N2 + 3H2 <=> 2NH3 (ΔH = -92.4 kJ/mol)
  let segments = [{ vF0: 36, vR0: 36, vF1: 36, vR1: 36, label: '初始平衡' }];
  let lastActionInfo = '当前处于初始化学平衡：$v_{\\text{正}} = v_{\\text{逆}}$。点击上方任意实验条件改变，观察“断点突变 vs 连原线”！';

  stage.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px;">
      <button class="btn btn-sm btn-primary" data-act="add_n2">+ 恒容充入 N<sub>2</sub></button>
      <button class="btn btn-sm btn-primary" data-act="remove_nh3">- 分离出 NH<sub>3</sub></button>
      <button class="btn btn-sm btn-warn" data-act="heat">🔥 升高温度</button>
      <button class="btn btn-sm btn-outline" data-act="cool">❄️ 降低温度</button>
      <button class="btn btn-sm btn-outline" data-act="compress">📦 增大压强(缩小体积)</button>
      <button class="btn btn-sm btn-success" data-act="catalyst">⚡ 加入催化剂</button>
      <button class="btn btn-sm btn-outline" data-act="inert">🎈 恒容充入 Ar</button>
      <button class="btn btn-sm btn-secondary" data-act="reset">↺ 重置图像</button>
    </div>
    <div class="lab-canvas-wrap">
      <canvas id="chem-canvas" class="lab-canvas"></canvas>
    </div>
    <div id="chem-readout" class="card-soft" style="margin-top:10px;font-size:13.5px;"></div>
  `;

  const canvas = stage.querySelector('#chem-canvas');
  const readout = stage.querySelector('#chem-readout');

  function applyOp(act) {
    if (act === 'reset') {
      segments = [{ vF0: 36, vR0: 36, vF1: 36, vR1: 36, label: '初始平衡' }];
      lastActionInfo = '已重置为初始平衡态（$v_{\\text{正}} = v_{\\text{逆}}$）。';
      draw();
      return;
    }
    const last = segments[segments.length - 1];
    const base = last.vF1;
    let next = null;

    if (act === 'add_n2') {
      const fJump = Math.min(92, base + 28);
      const eq = (fJump * 0.42 + base * 0.58);
      next = { vF0: fJump, vR0: base, vF1: eq, vR1: eq, label: '恒容充N₂' };
      lastActionInfo = '✅ **恒容充入 \\ce{N2}**：$v_{\\text{正}}$ **瞬间断点向上跳**，$v_{\\text{逆}}$ **紧贴原平衡点（无断点）**；$v_{\\text{正}} > v_{\\text{逆}}$，平衡**正移**（注意：\\ce{H2} 转化率增大，但 \\ce{N2} 自身转化率减小！）。';
    } else if (act === 'remove_nh3') {
      const rDrop = Math.max(8, base - 24);
      const eq = (base * 0.55 + rDrop * 0.45);
      next = { vF0: base, vR0: rDrop, vF1: eq, vR1: eq, label: '抽走NH₃' };
      lastActionInfo = '✅ **分离出 \\ce{NH3}**：$v_{\\text{正}}$ **紧贴原平衡点**，$v_{\\text{逆}}$ **瞬间断点向下跌**；$v_{\\text{正}} > v_{\\text{逆}}$，平衡**正移**，新平衡速率低于原平衡。';
    } else if (act === 'heat') {
      const fJump = Math.min(82, base + 14);
      const rJump = Math.min(94, base + 30);
      const eq = (fJump + rJump) / 2;
      next = { vF0: fJump, vR0: rJump, vF1: eq, vR1: eq, label: '升温' };
      lastActionInfo = '🔥 **升高温度**：正逆速率**同时向上断点突变**！因为该反应放热（$\\Delta H < 0$），升温使吸热（逆反应）增大更多，$v_{\\text{逆}}\' > v_{\\text{正}}\'$，平衡**逆向移动**！';
    } else if (act === 'cool') {
      const fDrop = Math.max(18, base - 12);
      const rDrop = Math.max(8, base - 26);
      const eq = (fDrop + rDrop) / 2;
      next = { vF0: fDrop, vR0: rDrop, vF1: eq, vR1: eq, label: '降温' };
      lastActionInfo = '❄️ **降低温度**：正逆速率**同时向下断点跌落**；放热（正反应）减小得少，$v_{\\text{正}}\' > v_{\\text{逆}}\'$，平衡**正向移动**。';
    } else if (act === 'compress') {
      const fJump = Math.min(95, base + 34);
      const rJump = Math.min(85, base + 18);
      const eq = (fJump + rJump) / 2;
      next = { vF0: fJump, vR0: rJump, vF1: eq, vR1: eq, label: '加压' };
      lastActionInfo = '📦 **缩小体积增大压强**：气体浓度同倍增大，正逆速率**同时向上断点突变**；因为正方向气体分子数减小（$4 \\to 2$），$v_{\\text{正}}$ 增幅更大，$v_{\\text{正}}\' > v_{\\text{逆}}\'$，平衡**正向移动**！';
    } else if (act === 'catalyst') {
      const jump = Math.min(92, base + 24);
      next = { vF0: jump, vR0: jump, vF1: jump, vR1: jump, label: '催化剂' };
      lastActionInfo = '⚡ **加入催化剂**：正逆反应速率**同倍数向上突变**，两条线**始终重合**（$v_{\\text{正}}\' = v_{\\text{逆}}\'$），**平衡不移动**，但缩短达到平衡时间！';
    } else if (act === 'inert') {
      next = { vF0: base, vR0: base, vF1: base, vR1: base, label: '恒容充Ar' };
      lastActionInfo = '🎈 **恒容充入惰性气体 \\ce{Ar}**：各组分浓度不变，$v_{\\text{正}}, v_{\\text{逆}}$ **原地水平不动**，**平衡不移动**！（若题目改成**恒压**充 \\ce{Ar}，则等效于减压，平衡逆移）。';
    }

    if (segments.length >= 4) {
      segments = [segments[0], next];
    } else {
      segments.push(next);
    }
    draw();
  }

  function draw() {
    const { ctx, w, h } = setupHiDPICanvas(canvas, 290);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, w, h);

    const padL = 44, padR = 18, padT = 28, padB = 34;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;
    const toY = (v) => padT + plotH * (1 - v / 100);

    // Axes
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(padL, padT); ctx.lineTo(padL, h - padB); ctx.lineTo(w - padR, h - padB);
    ctx.stroke();

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '12px sans-serif';
    ctx.fillText('v (速率)', 8, padT + 6);
    ctx.fillText('t (时间)', w - 58, h - 10);

    const segCount = segments.length;
    const segW = plotW / segCount;

    segments.forEach((seg, idx) => {
      const x0 = padL + idx * segW;
      const x1 = x0 + segW;

      if (idx > 0) {
        ctx.strokeStyle = 'rgba(148,163,184,0.35)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath(); ctx.moveTo(x0, padT); ctx.lineTo(x0, h - padB); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#fbbf24';
        ctx.fillText(`t${idx}: ${seg.label}`, x0 + 4, h - 12);
      } else {
        ctx.fillStyle = '#94a3b8';
        ctx.fillText('平衡0', x0 + 6, h - 12);
      }

      // Draw v_forward (cyan) and v_reverse (rose)
      const drawCurve = (v0, v1, color, offset = 0) => {
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        const steps = 40;
        for (let i = 0; i <= steps; i++) {
          const u = i / steps;
          // Exponential approach to equilibrium
          const decay = 1 - Math.exp(-4.5 * u);
          const v = v0 + (v1 - v0) * (decay / (1 - Math.exp(-4.5)));
          const px = x0 + u * segW;
          const py = toY(v) + offset;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      };

      drawCurve(seg.vF0, seg.vF1, '#38bdf8', -1);
      drawCurve(seg.vR0, seg.vR1, '#fb7185', 1);

      // Vertical dashed jump lines at t_idx if discontinuous
      if (idx > 0) {
        const prev = segments[idx - 1];
        if (Math.abs(seg.vF0 - prev.vF1) > 1) {
          ctx.strokeStyle = 'rgba(56,189,248,0.5)';
          ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.moveTo(x0, toY(prev.vF1)); ctx.lineTo(x0, toY(seg.vF0)); ctx.stroke();
          ctx.setLineDash([]);
        }
        if (Math.abs(seg.vR0 - prev.vR1) > 1) {
          ctx.strokeStyle = 'rgba(251,113,133,0.5)';
          ctx.setLineDash([3, 3]);
          ctx.beginPath(); ctx.moveTo(x0, toY(prev.vR1)); ctx.lineTo(x0, toY(seg.vR0)); ctx.stroke();
          ctx.setLineDash([]);
        }
      }
    });

    // Legend
    ctx.fillStyle = '#38bdf8'; ctx.fillText('— v正(正反应速率)', padL + 16, 18);
    ctx.fillStyle = '#fb7185'; ctx.fillText('— v逆(逆反应速率)', padL + 145, 18);

    readout.innerHTML = formatRichText(lastActionInfo);
    renderMath(readout);
  }

  stage.querySelectorAll('[data-act]').forEach((btn) => {
    btn.addEventListener('click', () => applyOp(btn.dataset.act));
  });

  draw();
}
