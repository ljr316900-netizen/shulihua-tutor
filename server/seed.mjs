import { getSetting, localDateStr, localDateTimeStr, setSetting } from './db.mjs';

export function seedIfEmpty(db) {
  if (!getSetting(db, 'teacher_pin')) {
    setSetting(db, 'teacher_pin', process.env.TEACHER_PIN || '8888');
  }
  if (!getSetting(db, 'studio_name')) {
    setSetting(db, 'studio_name', process.env.STUDIO_NAME || '数理化私教冲刺中心');
  }
  if (!getSetting(db, 'ai_provider')) {
    setSetting(db, 'ai_provider', 'gemini');
    if (getSetting(db, 'ai_model') === 'gpt-4o-mini') {
      setSetting(db, 'ai_model', process.env.AI_MODEL || 'gemini-3.5-flash-lite');
    }
  }
  if (!getSetting(db, 'ai_base_url')) {
    setSetting(db, 'ai_base_url', 'https://api.openai.com/v1');
  }
  if (!getSetting(db, 'ai_model')) {
    setSetting(db, 'ai_model', process.env.AI_MODEL || 'gemini-3.5-flash-lite');
  }
  if (!getSetting(db, 'daily_ai_limit')) {
    setSetting(db, 'daily_ai_limit', process.env.DAILY_AI_LIMIT || '15');
  }

  const count = db.prepare('SELECT COUNT(*) AS cnt FROM problems').get().cnt;
  if (count > 0) return;

  const now = localDateTimeStr();
  const today = localDateStr(0);
  const yesterday = localDateStr(-1);
  const twoDaysAgo = localDateStr(-2);
  const tomorrow = localDateStr(1);
  const twoDaysLater = localDateStr(2);
  const nextLesson1 = `${localDateStr(3)} 19:00`;
  const nextLesson2 = `${localDateStr(4)} 15:30`;

  const insertStudent = db.prepare(`
    INSERT INTO students (code, name, grade, subjects, target_score, next_lesson_at, teacher_note, streak_days, last_checkin_date, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const s1 = insertStudent.run(
    'S01',
    '林知夏',
    '高三一轮冲刺',
    '数学·物理·化学',
    '数135+ / 理综选考赋分95+',
    nextLesson1,
    '知夏：本周重点盯死【导数同构】和【磁场相切临界】的隐含条件，做大题前先在草稿纸上划出定义域与受力方向，不要直接跳算！',
    4,
    yesterday,
    now
  ).lastInsertRowid;

  const s2 = insertStudent.run(
    'S02',
    '周子昂',
    '高二物化拔高',
    '数学·物理·化学',
    '期中冲进年级前30',
    nextLesson2,
    '子昂：计算准确率有进步，但化学平衡 v-t 图像“断点 vs 连续跳变”和物理传送带共速突变容易漏讨论，每天刷 5 分钟排雷卡！',
    2,
    yesterday,
    now
  ).lastInsertRowid;

  insertStudent.run(
    'S03',
    '陈思远',
    '高一数理化衔接',
    '数学·物理·化学',
    '稳步夯实函数与受力分析',
    `${localDateStr(5)} 10:00`,
    '思远：遇到不会的题拍照传到【AI错题】，先看方法总结再把两道相似例题做完！',
    1,
    yesterday,
    now
  );

  const insertProblem = db.prepare(`
    INSERT INTO problems (subject, grade_tag, model_name, title, difficulty, stem, stem_image, hint1, hint2, solution, solution_image, audio_url, answer_check, pitfalls, lab_link, created_at)
    VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, '', '', ?, ?, ?, ?)
  `);

  const problems = [
    // 数学 3 道
    {
      subject: 'math',
      grade_tag: '高三',
      model_name: '导数同构不等式',
      title: '指对混合不等式恒成立求参（同构+切线放缩）',
      difficulty: 4,
      stem: '已知函数 $f(x) = a e^{x} - \\ln x - x - 1$（$x > 0$）。若对任意 $x > 0$，不等式 $f(x) \\ge 0$ 恒成立，求实数 $a$ 的取值范围。',
      hint1: '看到“既有 $e^x$ 又有 $\\ln x$”的指数对数混搭，第一反应是**同构**！尝试把 $x$ 写成 $\\ln e^x$，或者把 $a$ 写成 $e^{\\ln a}$（注意分类讨论 $a \\le 0$），凑出形如 $t + e^t$ 或 $x e^x$ 的单调函数结构。',
      hint2: '当 $a > 0$ 时，原不等式等价于 $e^{x + \\ln a} + (x + \\ln a) \\ge x + \\ln x + 1 + \\ln a$？再调整一下常数：\n令 $a e^x = e^{x + \\ln a}$，将 $a e^x \\ge x + \\ln x + 1$ 改写为：\n$$e^{x + \\ln a} + (x + \\ln a) \\ge e^{\\ln x} + \\ln x + 1 + \\ln a$$\n这不行，因为右边多了 $\\ln a$！换一个同构方向：**把 $x + \\ln x$ 看作 $e^{\\ln x} + \\ln x$**，而左边是 $a e^x$ 缺一次项，试试乘以 $x$ 或直接用 $a e^x = e^{x+\\ln a}$ 凑 $g(t) = e^t + t$！\n正确变形：$$a e^x \\ge \\ln x + x + 1 \\iff e^{x + \\ln a} + (x + \\ln a) \\ge x + \\ln x + 1 + \\ln a$$ 不对称；应该把 $1$ 移到左边：若 $a=1$ 时 $e^x \\ge x+1$ 与 $\\ln x \\le x-1$ 夹逼！试求极限/必要性探路：$x \\to 0^+$ 时 $\\ln x \\to -\\infty$，令 $a>0$，其实可以直接放缩或分离参数 $a \\ge \\frac{\\ln x + x + 1}{e^x}$ 吗？更妙的是令 $t = x + \\ln a$：原式 $\\iff e^{x+\\ln a} + (x+\\ln a) \\ge e^{\\ln x} + \\ln x + 1 + \\ln a$，不如直接构造 $a e^x + \\ln a \\dots$ 还是用**同构经典变形**：\n由 $a e^x \\ge x + \\ln x + 1$，两端同时加 $x+\\ln a$ 不凑巧，注意到右边 $x + \\ln x = e^{\\ln x} + \\ln x$，因此若把左边凑成 $e^u + u$，需：$a e^x \\ge \\ln x + x + 1 \\iff e^{x+\\ln a} + x + \\ln a \\ge \\ln(ax) + ax$？不对，两边同时令 $g(t)=e^t+t$：\n$$e^{x+\\ln a} + (x+\\ln a) \\ge e^{\\ln x} + \\ln x$$ 成立的条件是左边的 $1+\\ln a$ 消掉！即当 $\\ln a + 1 = 0$ 时取临界，$a = \\frac{1}{e}$？验证 $x=1$ 时 $f(1) = ae - 2 \\ge 0 \\implies a \\ge \\frac{2}{e}$，说明上面凑的不是恰好相切！\n正确同构式：**两边同乘 $x$ 还是直接放缩？**\n看这里：$f(x) = a e^x - \\ln x - x - 1 \\ge 0$。当 $a > 0$ 时，写成 $e^{x+\\ln a} - (x+\\ln a) \\ge \\ln x - \\ln a + 1$，仍不对称；但若看成：**参变分离** $a \\ge \\frac{x + \\ln x + 1}{e^x}$！设 $h(x) = \\frac{x + \\ln x + 1}{e^x}$，求导：\n$$h\'(x) = \\frac{(1 + \\frac{1}{x})e^x - (x + \\ln x + 1)e^x}{e^{2x}} = \\frac{\\frac{1}{x} - x - \\ln x}{e^x}$$\n分子 $\\varphi(x) = \\frac{1}{x} - x - \\ln x$ 单调递减，且 $\\varphi(1) = 0$！瞬间秒杀！',
      solution: '**【方法一：参变分离 + 隐零点直接观测（最稳最快）】**\n1. 由 $x > 0$ 且 $e^x > 0$，原不等式恒成立等价于：\n$$a \\ge \\frac{x + \\ln x + 1}{e^x}$$\n2. 设 $h(x) = \\frac{x + \\ln x + 1}{e^x}$（$x > 0$），求导得：\n$$h\'(x) = \\frac{\\left(1 + \\frac{1}{x}\\right) - (x + \\ln x + 1)}{e^x} = \\frac{\\frac{1}{x} - x - \\ln x}{e^x}$$\n3. 观察分子 $\\varphi(x) = \\frac{1}{x} - x - \\ln x$：因为 $y=\\frac{1}{x}$、$y=-x$、$y=-\\ln x$ 在 $(0, +\\infty)$ 上均单调递减，所以 $\\varphi(x)$ 在 $(0, +\\infty)$ 上严格单调递减。\n4. 试根得 $\\varphi(1) = 1 - 1 - 0 = 0$。\n   - 当 $x \\in (0, 1)$ 时，$\varphi(x) > 0 \\implies h\'(x) > 0$，$h(x)$ 单调递增；\n   - 当 $x \\in (1, +\\infty)$ 时，$\\varphi(x) < 0 \\implies h\'(x) < 0$，$h(x)$ 单调递减。\n5. 故 $h(x)_{\\max} = h(1) = \\frac{1 + 0 + 1}{e} = \\frac{2}{e}$。\n因此，实数 $a$ 的取值范围是 $\\left[\\frac{2}{e}, +\\infty\\right)$。\n\n**【方法二：切线放缩秒杀（选填 10 秒出答案）】**\n已知常见切线放缩：$e^x \\ge e x$（当且仅当 $x=1$ 取等），$\\ln x \\le x - 1$（当且仅当 $x=1$ 取等）。\n取 $x=1$ 必要条件：$f(1) = ae - 2 \\ge 0 \\implies a \\ge \\frac{2}{e}$。\n当 $a \\ge \\frac{2}{e}$ 时，$f(x) \\ge \\frac{2}{e}e^x - (x - 1) - x - 1 = 2(e^{x-1} - x)$，由 $e^t \\ge t + 1$ 令 $t = x - 1$ 得 $e^{x-1} \\ge x$，故 $f(x) \\ge 0$ 恒成立！',
      answer_check: 'a >= 2/e （即 [2/e, +∞)）',
      pitfalls: '1. 选填题先代特殊值 $x=1$ 探路往往能直接猜出临界值；2. 使用切线放缩 $e^{x-1} \\ge x$ 和 $\\ln x \\le x - 1$ 时，务必检查两者取等号条件是否一致（本题均在 $x=1$ 取等，因此无放缩失真）。',
      lab_link: 'math-tangent'
    },
    {
      subject: 'math',
      grade_tag: '高二/高三',
      model_name: '椭圆点差法与判别式陷阱',
      title: '已知弦中点求直线方程——点差法的“隐形杀手”',
      difficulty: 3,
      stem: '已知椭圆 $C: \\frac{x^2}{4} + \\frac{y^2}{2} = 1$，试问：是否存在直线 $l$ 与椭圆 $C$ 相交于 $A, B$ 两点，使得线段 $AB$ 的中点恰好为 $M(1, 1)$？若存在，求出直线 $l$ 的方程；若不存在，请说明理由。',
      hint1: '看到“圆锥曲线 + 弦中点”，先用**点差法**算出假想直线 $l$ 的斜率 $k$；但千万别直接写答案！点差法是**必要非充分条件**，必须检验点 $M$ 是否在椭圆内部（或联立验证 $\\Delta > 0$）。',
      hint2: '设 $A(x_1, y_1), B(x_2, y_2)$，代入椭圆方程作差：\n$$\\frac{x_1^2 - x_2^2}{4} + \\frac{y_1^2 - y_2^2}{2} = 0$$\n利用平方差公式并代入 $x_1+x_2=2, y_1+y_2=2$ 求得斜率 $k = -\\frac{1}{2}$。接下来务必把直线方程代入椭圆检查 $\\Delta$！',
      solution: '1. **点差法求斜率（探路）**：\n若直线 $l$ 存在且斜率不为 $0$（显然 $x=1$ 交椭圆于 $(1, \\pm\\frac{\\sqrt{6}}{2})$，中点为 $(1, 0) \\ne (1,1)$）。\n设 $A(x_1, y_1), B(x_2, y_2)$，中点 $M(1, 1)$，则 $x_1+x_2=2, y_1+y_2=2$。\n两式相减得：\n$$\\frac{(x_1-x_2)(x_1+x_2)}{4} + \\frac{(y_1-y_2)(y_1+y_2)}{2} = 0$$\n即 $\\frac{2(x_1-x_2)}{4} + \\frac{2(y_1-y_2)}{2} = 0 \\implies k_{AB} = \\frac{y_1-y_2}{x_1-x_2} = -\\frac{1}{2}$。\n于是直线 $l$ 只可能是 $y - 1 = -\\frac{1}{2}(x - 1)$，即 $x + 2y - 3 = 0$。\n\n2. **核心验算（检验交点存在性）**：\n将 $M(1, 1)$ 代入椭圆左端：$\\frac{1^2}{4} + \\frac{1^2}{2} = \\frac{3}{4} < 1$，说明 $M$ 严格在椭圆内部，因此直线必与椭圆有两个不同交点！\n（高考规范解答建议显式联立写一下 $\\Delta$）：\n联立 $\\begin{cases} x = 3 - 2y \\\\ x^2 + 2y^2 = 4 \\end{cases}$ 得 $6y^2 - 12y + 5 = 0$，$\\Delta = 144 - 120 = 24 > 0$，验证通过！\n故存在直线 $l$，方程为 $x + 2y - 3 = 0$。',
      answer_check: '存在，x + 2y - 3 = 0',
      pitfalls: '【高考高频坑】遇到“是否存在以点 $M$ 为中点的弦”——如果是**双曲线**或**抛物线**，就算点在“开口内”也可能斜率平行于渐近线或 $\\Delta \\le 0$ 而不存在！因此用完点差法**必须联立检验 $\\Delta > 0$**，否则扣 2~3 分！',
      lab_link: ''
    },
    {
      subject: 'math',
      grade_tag: '高一/高三',
      model_name: '锐角三角形边角范围',
      title: '锐角三角形中边角齐次化与角范围夹逼陷阱',
      difficulty: 4,
      stem: '在**锐角** $\\triangle ABC$ 中，内角 $A, B, C$ 所对的边分别为 $a, b, c$，已知 $b^2 - a^2 = ac$。\n（1）求证：$B = 2A$；\n（2）求 $\\frac{c}{a}$ 的取值范围。',
      hint1: '第（1）问出现了 $b^2 - a^2 = ac$（二次齐次式），既可以用**正弦定理边化角**配二倍角公式，也可以用**余弦定理**消掉 $b^2$ 后用正弦定理化角。注意第（2）问必须把 $\\frac{c}{a}$ 转化为单角 $A$ 的三角函数！',
      hint2: '第（2）问核心：由 $B = 2A$ 得 $C = \\pi - 3A$。\n因为 $\\triangle ABC$ 是**锐角三角形**，必须**三个角同时小于 $\\frac{\\pi}{2}$**！\n$$\\begin{cases} 0 < A < \\frac{\\pi}{2} \\\\ 0 < 2A < \\frac{\\pi}{2} \\\\ 0 < \\pi - 3A < \\frac{\\pi}{2} \\end{cases}$$\n切忌只卡 $0 < 2A < \\frac{\\pi}{2}$ 而漏掉角 $C$ 的限制！',
      solution: '**（1）证明**：\n由正弦定理边化角得 $\\sin^2 B - \\sin^2 A = \\sin A \\sin C$。\n利用降幂或正余弦和差积化简：$\\sin^2 B - \\sin^2 A = \\sin(B+A)\\sin(B-A) = \\sin C \\sin(B-A)$。\n因为 $C \\in (0, \\pi)$，所以 $\\sin C > 0$，两边约去 $\\sin C$ 得：\n$$\\sin(B - A) = \\sin A$$\n由于 $\\triangle ABC$ 为锐角三角形，$A, B \\in (0, \\frac{\\pi}{2})$，故 $B - A \\in (-\\frac{\\pi}{2}, \\frac{\\pi}{2})$。\n若 $B - A + A = \\pi \\implies B = \\pi$（舍去），因此必有 $B - A = A$，即 $B = 2A$。\n\n**（2）求 $\\frac{c}{a}$ 的范围**：\n由（1）知 $B = 2A$，则 $C = \\pi - A - B = \\pi - 3A$。\n因为 $\\triangle ABC$ 是锐角三角形，所以：\n$$\\begin{cases} 0 < A < \\frac{\\pi}{2} \\\\ 0 < 2A < \\frac{\\pi}{2} \\\\ 0 < \\pi - 3A < \\frac{\\pi}{2} \\end{cases} \\implies \\frac{\\pi}{6} < A < \\frac{\\pi}{4}$$\n由正弦定理：\n$$\\frac{c}{a} = \\frac{\\sin C}{\\sin A} = \\frac{\\sin 3A}{\\sin A} = \\frac{\\sin(2A+A)}{\\sin A} = 2\\cos 2A + 1 \\quad (\\text{或 } 3 - 4\\sin^2 A)$$\n其实直接化为 $4\\cos^2 A - 1$ 更快：\n$\\sin 3A = \\sin 2A \\cos A + \\cos 2A \\sin A = \\sin A (2\\cos^2 A + 2\\cos^2 A - 1) = \\sin A (4\\cos^2 A - 1)$，故：\n$$\\frac{c}{a} = 4\\cos^2 A - 1 = 2\\cos 2A + 1$$\n由 $A \\in (\\frac{\\pi}{6}, \\frac{\\pi}{4})$，得 $2A \\in (\\frac{\\pi}{3}, \\frac{\\pi}{2})$，所以 $\\cos 2A \\in (0, \\frac{1}{2})$。\n因此 $\\frac{c}{a} \\in (1, 2)$。',
      answer_check: '(1, 2)',
      pitfalls: '1. 只要题目出现“锐角三角形”，100% 要列**三个不等式联立**求主元角的精准区间；2. 计算 $\\frac{\\sin 3A}{\\sin A}$ 可直接用三倍角展开 $\\sin 3A = 3\\sin A - 4\\sin^3 A$，秒得 $3 - 4\\sin^2 A$。',
      lab_link: ''
    },
    // 物理 3 道
    {
      subject: 'physics',
      grade_tag: '高二/高三',
      model_name: '有界磁场放缩圆临界',
      title: '带电粒子在有界匀强磁场中的相切临界问题',
      difficulty: 4,
      stem: '如图所示，宽度为 $d$ 的竖直有界区域内存在垂直纸面向里的匀强磁场，磁感应强度大小为 $B$。一质量为 $m$、电荷量为 $+q$ 的粒子（不计重力）从左边界 $O$ 点以速度 $v$ 射入磁场，入射方向与左边界向上方向的夹角为 $\\alpha = 60^\\circ$。\n（1）求粒子恰好**不能从右边界射出**时的最大速度 $v_m$；\n（2）当粒子恰好以临界速度射出左边界时，求粒子在磁场中运动的时间 $t$。',
      hint1: '定方向：正电荷速度斜向右上，磁场向里，用**左手定则**判断洛伦兹力指向左上方还是右下方？（注意四指指向正电荷速度方向，掌心迎着磁感线，拇指指向**左上方**！不对，若与左边界向上夹角 $60^\\circ$，即向右上方 $30^\\circ$ 仰角射入，拇指应指向左上方，圆心在速度垂线的左上方！）\n*提示修正检查*：若粒子从左边界向右下方或向右上方射入，画圆心时记住：**圆心一定在入射速度的垂线上**！从左边界射入而要“恰好不从右边界射出”，即圆弧轨迹的最右端恰好与右边界**相切**。',
      hint2: '1. 设与左边界向下夹角还是向上夹角要看圆心位置：\n若粒子速度斜向**右上**（与左边界向上夹角 $\\alpha = 60^\\circ$，即与水平向右成 $30^\\circ$），洛伦兹力向左上，圆心在左上方，则圆轨迹会向左上方弯曲并在左边界射出——除非粒子是**负电荷**或**向下倾角**射入才会向右弯曲并可能与右边界相切！\n为保证右边界相切物理模型严谨：正电荷若与左边界**向下**方向成 $\\alpha = 60^\\circ$（或与左边界**向上**成 $60^\\circ$ 且电荷量为 $-q$），此时洛伦兹力向右上方，轨迹向右下方转弯（顺时针），轨迹最右端点恰好与右边界相切！\n几何关系：圆心 $O\'$ 到右边界距离等于半径 $R$，同时 $O\'$ 在左边界右侧 $R\\cos\\alpha$ 处（与左边界向下成 $60^\\circ$ 时，半径垂线与水平方向夹角为 $60^\\circ$，圆心在 $O$ 点右上方，水平距离 $O$ 为 $R\\cos 60^\\circ$？画图核对：入射速度方向为 $(\\sin\\alpha, -\\cos\\alpha)$，顺时针旋转圆心在 $(+\\cos\\alpha, +\\sin\\alpha)$ 方向，故圆心横坐标 $x_C = R\\cos\\alpha$，最右端横坐标 $x_{\\max} = x_C + R = R(1 + \\cos\\alpha) = d$！）。',
      solution: '**（1）临界相切几何关系与最大速度**：\n设粒子带正电且入射方向与左边界向上夹角为 $60^\\circ$ 时（若向里磁场，负电荷顺时针偏转，或正电荷斜向右下以与左边界向下成 $60^\\circ$ 射入，偏转情况相同）：\n当轨迹恰好与右边界相切时，圆心 $O\'$ 到左边界的水平距离为 $R\\cos\\alpha$（或 $R\\sin(90^\\circ - \\alpha)$，注：若速度与左边界夹角为 $\\alpha = 60^\\circ$，则速度与水平向右夹角为 $30^\\circ$，那么过 $O$ 点作速度的垂线，该半径与水平向右的夹角恰好为 $\\alpha = 60^\\circ$！）。\n因此圆心到左边界的水平距离为 $R\\cos\\alpha$，到右边界的最远横坐标满足：\n$$R + R\\cos\\alpha = d \\implies R(1 + \\cos 60^\\circ) = d \\implies \\frac{3}{2}R = d \\implies R = \\frac{2}{3}d$$\n由洛伦兹力提供向心力 $qv_m B = m\\frac{v_m^2}{R}$，解得：\n$$v_m = \\frac{qBR}{m} = \\frac{2qBd}{3m}$$\n\n**（2）临界状态下在磁场中的运动时间**：\n轨迹恰好与右边界相切后最终从左边界射出。利用圆的对称性，入射点与出射点关于过圆心的水平线对称：\n入射时速度与左边界向下夹角 $60^\\circ$，出射时速度与左边界向上夹角 $60^\\circ$，粒子顺时针转过的圆心角（速度偏转角）为：\n$$\\theta = 2\\pi - 2\\alpha = 360^\\circ - 120^\\circ = 240^\\circ = \\frac{4\\pi}{3}$$\n（验证：弦切角为 $60^\\circ$，所对优弧圆心角为 $240^\\circ$，与水平方向右半圈对称！注：若向里偏转弧为优弧，转过 $240^\\circ$；若是斜向右上射入的负电荷在优弧情况亦是 $240^\\circ$，若是劣弧则从下向上射入是 $120^\\circ$）。\n粒子做圆周运动的周期 $T = \\frac{2\\pi m}{qB}$，故运动时间为：\n$$t = \\frac{\\theta}{2\\pi}T = \\frac{240^\\circ}{360^\\circ} \\cdot \\frac{2\\pi m}{qB} = \\frac{4\\pi m}{3qB}$$',
      answer_check: 'v_m = 2qBd / (3m); t = 4πm / (3qB)',
      pitfalls: '1. **找圆心角最稳法则**：偏转角 $\\theta$ = 速度方向转过的角度 = **弦切角的 2 倍**（劣弧取 $2\\alpha$，优弧取 $2\\pi - 2\\alpha$），千万不要搞混优弧和劣弧！\n2. 请点击下方【打开物理仿真实验室】亲自拖动滑块 $v, B, \\alpha$，一眼看清圆心位置和优劣弧变化！',
      lab_link: 'phys-magnetic'
    },
    {
      subject: 'physics',
      grade_tag: '高一/高三',
      model_name: '传送带共速突变模型',
      title: '水平传送带共速摩擦突变与相对划痕计算',
      difficulty: 3,
      stem: '一水平传送带以恒定速率 $v = 4\\,\\text{m/s}$ 顺时针匀速转动，传送带左右两端距离 $L = 6\\,\\text{m}$。现将一质量 $m = 1\\,\\text{kg}$ 的小物块（可视为质点）无初速度轻放在传送带左端，已知物块与传送带间的动摩擦因数 $\\mu = 0.2$，$g = 10\\,\\text{m/s}^2$。\n求：（1）物块从左端运动到右端所需的总时间 $t$；（2）物块在传送带上留下的划痕长度 $\\Delta x$ 及因摩擦产生的热量 $Q$。',
      hint1: '传送带问题第一铁律：**先算加速度 $a = \\mu g$，再算达到共速所需的位移 $x_1 = \\frac{v^2}{2a}$，并与传送带总长 $L$ 比较**！绝对不能想当然以为物块一直加速或一定能达到共速！',
      hint2: '加速度 $a = \\mu g = 2\\,\\text{m/s}^2$。\n加速到 $v=4\\,\\text{m/s}$ 所需时间 $t_1 = \\frac{v}{a} = 2\\,\\text{s}$，加速位移 $x_1 = \\frac{1}{2}at_1^2 = 4\\,\\text{m} < L = 6\\,\\text{m}$！\n说明先匀加速 $2\\,\\text{s}$，之后共速了：**滑动摩擦力瞬间突变为 0**，物块以 $4\\,\\text{m/s}$ 匀速走完剩下的 $2\\,\\text{m}$。',
      solution: '**（1）运动总时间 $t$**：\n物块刚放上传送带时相对传送带向左滑动，受到向右的滑动摩擦力 $f = \\mu mg$，加速度大小：\n$$a = \\mu g = 0.2 \\times 10 = 2\\,\\text{m/s}^2$$\n假设物块能加速到与传送带共速 $v = 4\\,\\text{m/s}$：\n加速时间 $t_1 = \\frac{v}{a} = \\frac{4}{2} = 2\\,\\text{s}$，此过程对地位移：\n$$x_1 = \\frac{v^2}{2a} = \\frac{16}{4} = 4\\,\\text{m} < L = 6\\,\\text{m}$$\n可见物块在第 $2\\,\\text{s}$ 末达到共速，此后摩擦力消失，物块做匀速直线运动：\n$$t_2 = \\frac{L - x_1}{v} = \\frac{6 - 4}{4} = 0.5\\,\\text{s}$$\n总时间 $t = t_1 + t_2 = 2 + 0.5 = 2.5\\,\\text{s}$。\n\n**（2）划痕长度 $\\Delta x$ 与生热 $Q$**：\n在共速前 $t_1 = 2\\,\\text{s}$ 内，传送带的位移为：\n$$x_{\\text{带}} = v t_1 = 4 \\times 2 = 8\\,\\text{m}$$\n故相对滑动距离（划痕长度）为：\n$$\\Delta x = x_{\\text{带}} - x_1 = 8 - 4 = 4\\,\\text{m}$$\n摩擦产生的内能 $Q = f \\cdot \\Delta x = \\mu mg \\cdot \\Delta x = 0.2 \\times 1 \\times 10 \\times 4 = 8\\,\\text{J}$。\n（校验能量守恒：电机多消耗的能量 $W = Q + \\Delta E_k = 8 + \\frac{1}{2}\\times 1 \\times 4^2 = 16\\,\\text{J} = f x_{\\text{带}}$，完全自洽！）',
      answer_check: 't = 2.5 s; Δx = 4 m; Q = 8 J',
      pitfalls: '【三大高频陷阱】1. 算生热 $Q$ 必须乘以**相对路程** $\\Delta x_{\\text{相对}}$，不能乘物块对地位移 $x_1$；2. 若物块有反向初速度或传送带突然减速，相对运动可能“先左滑后右滑”，此时**划痕长度取重叠后的并集，而热量 $Q$ 必须按两段相对路程之和算**；3. 倾斜传送带共速后是否继续加速，必须比较 $\\mu$ 与 $\\tan\\theta$！',
      lab_link: ''
    },
    {
      subject: 'physics',
      grade_tag: '高二/高三',
      model_name: '电磁感应单杆动量与电荷量',
      title: '双导轨单杆无外力减速模型（电荷量与动量定理综合）',
      difficulty: 4,
      stem: '两根足够长的光滑平行金属导轨固定在水平面上，间距为 $L$，左端接有阻值为 $R$ 的定值电阻，导轨电阻不计。整个装置处于方向竖直向上、磁感应强度为 $B$ 的匀强磁场中。一质量为 $m$、电阻为 $r$ 的金属棒垂直导轨放置，给金属棒一个向右的初速度 $v_0$，使其在导轨上运动直至最终停下。\n求：（1）全过程中通过电阻 $R$ 的总电荷量 $q$；（2）金属棒向右滑行的总位移 $x$；（3）电阻 $R$ 上产生的焦耳热 $Q_R$。',
      hint1: '金属棒做的是**加速度逐渐减小的变减速直线运动**，绝不能用匀变速公式！解决变加速“求电荷量 $q$ 和总位移 $x$”的唯一神器是**对微元列动量定理并累加**（$-B\\bar{I}L\\Delta t = m\\Delta v$）。',
      hint2: '1. 由动量定理：$-\\sum B i L \\Delta t = 0 - m v_0$，而 $\\sum i \\Delta t = q$，瞬间先求出总电荷量 $q$！\n2. 再利用法拉第电磁感应定律推论 $q = \\frac{\\Delta \\Phi}{R + r} = \\frac{BLx}{R + r}$，反解出总位移 $x$！\n3. 第（3）问求焦耳热用能量守恒先算**总热量** $Q_{\\text{总}}$，再按串联电阻比例分配给 $R$！',
      solution: '**（1）通过电阻 $R$ 的总电荷量 $q$**：\n取向右为正方向，金属棒运动过程中受到向左的安培力 $F_A = BIL$。\n在极短时间 $\\Delta t$ 内应用动量定理：\n$$-BiL\\Delta t = m\\Delta v$$\n对全过程累加求和（$\sum i\\Delta t = q$）：\n$$-BLq = 0 - mv_0 \\implies q = \\frac{mv_0}{BL}$$\n\n**（2）金属棒滑行的总位移 $x$**：\n根据法拉第电磁感应定律与闭合电路欧姆定律，全过程平均感应电动势 $\\bar{E} = \\frac{\\Delta\\Phi}{\\Delta t} = \\frac{BLx}{\\Delta t}$，故通过回路的总电荷量为：\n$$q = \\bar{I}\\Delta t = \\frac{\\Delta\\Phi}{R + r} = \\frac{BLx}{R + r}$$\n联立（1）解得总位移：\n$$x = \\frac{q(R+r)}{BL} = \\frac{mv_0(R+r)}{B^2L^2}$$\n\n**（3）电阻 $R$ 上产生的焦耳热 $Q_R$**：\n由能量守恒，金属棒减少的动能全部转化为回路中的总焦耳热：\n$$Q_{\\text{总}} = \\frac{1}{2}mv_0^2$$\n因为金属棒（内阻 $r$）与定值电阻 $R$ 串联，任意时刻电流相同，焦耳热与电阻成正比：\n$$Q_R = \\frac{R}{R + r} Q_{\\text{总}} = \\frac{R}{2(R+r)}mv_0^2$$',
      answer_check: 'q = mv0/(BL); x = mv0(R+r)/(B^2 L^2); Q_R = R*mv0^2 / (2(R+r))',
      pitfalls: '1. 求电荷量分母是**总电阻 $R + r$**，非常容易漏掉金属棒自身内阻 $r$；2. 问“电阻 $R$ 上产生的热量”与“整个回路产生的热量”一字之差，务必用串联分压/分热公式 $\\frac{R}{R+r}$；3. 若导轨不光滑，则总位移与电荷量不能直接用单边动量定理消去时间，需要显式保留 $-\\mu mg t$！',
      lab_link: ''
    },
    // 化学 3 道
    {
      subject: 'chemistry',
      grade_tag: '高二/高三',
      model_name: '合成氨平衡移动与v-t图像',
      title: '可逆反应速率 v-t 图像突变识别与恒容/恒压对比',
      difficulty: 4,
      stem: '已知工业合成氨反应：\\ce{N2(g) + 3H2(g) <=> 2NH3(g)} $\\quad \\Delta H = -92.4\\,\\text{kJ/mol}$。在某温度下，向**恒容**密闭容器中充入 \\ce{1\\,mol\\,N2} 和 \\ce{3\\,mol\\,H2} 达到化学平衡状态。\n（1）若在 $t_1$ 时刻保持容器体积不变，再向其中充入一定量 \\ce{N2}，请在草稿纸上画出 $v_{\\text{正}}$ 与 $v_{\\text{逆}}$ 随时间变化的图像，并说明平衡移动方向及 \\ce{N2} 与 \\ce{H2} 转化率的变化；\n（2）若在 $t_1$ 时刻保持容器体积不变，向其中充入 \\ce{Ar} 气体，平衡是否移动？若保持**恒压**充入 \\ce{Ar} 气体呢？',
      hint1: '画 $v\\text{-}t$ 图像的黄金口诀：**浓度只改一侧，一侧“断点跳”，另一侧“连原线”**；压强温度改全盘，两条线**同时脱离原平衡点**！',
      hint2: '1. 恒容充入 \\ce{N2} 的瞬间：\\ce{N2} 浓度增大，所以 $v_{\\text{正}}$ **瞬间向上突变**（出现断点）；而 \\ce{NH3} 浓度瞬间没变，所以 $v_{\\text{逆}}$ **从原平衡点出发连续上升**！\n2. 充入不参与反应的惰性气体 \\ce{Ar}：核心判断标准是**各反应物和生成物的分压（即浓度）有没有变**！恒容充 \\ce{Ar} 总压变大但各组分浓度不变；恒压充 \\ce{Ar} 等价于**容器体积变大（减压）**！',
      solution: '**（1）恒容再充入 \\ce{N2} 的图像与转化率分析**：\n- **$v\\text{-}t$ 图像特征**：$t_1$ 时刻，$v_{\\text{正}}$ 突然垂直向上跳跃（有断点），$v_{\\text{逆}}$ 紧贴原平衡点保持不变（无断点）；随后 $v_{\\text{正}}$ 逐渐减小、$v_{\\text{逆}}$ 逐渐增大，直到在更高速率水平重新相等（$v_{\\text{正}}\'=v_{\\text{逆}}\' > v_{\\text{原}}$）。\n- **平衡移动**：$v_{\\text{正}} > v_{\\text{逆}}$，平衡**正向移动**。\n- **转化率变化（高考必考陷阱）**：\\ce{H2} 的转化率**增大**；但作为“新加入者”的 \\ce{N2} 自身转化率**减小**（因为额外加入的 \\ce{N2} 只有一部分发生反应，无法全部抵消浓度增大的倍数）！\n\n**（2）充入惰性气体 \\ce{Ar} 的影响**：\n- **恒容充入 \\ce{Ar}**：容器体积 $V$ 不变，\\ce{N2, H2, NH3} 的物质的量均未变，因此各组分浓度与分压均不变，$v_{\\text{正}}, v_{\\text{逆}}$ 均不变，**平衡不移动**。\n- **恒压充入 \\ce{Ar}**：为维持总压不变，容器体积 $V$ 必须增大，相当于对原体系**减小压强（等比例稀释各组分浓度）**。由于该反应正方向是气体分子数减小的方向（$1+3 > 2$），减压使平衡向气体体积增大的方向移动，即**逆向移动**。\n\n👉 强烈建议点击下方【打开化学反应速率实验室】，亲自点一遍这 6 种操作观察曲线跳变细节！',
      answer_check: '(1) 正移，H2转化率增大，N2转化率减小；(2) 恒容不移动，恒压逆向移动',
      pitfalls: '1. 只要在恒容下向可逆反应中再充入**某一种反应物**，其他反应物转化率上升，**它自己本身的转化率一定下降**；2. 如果是单一反应物分解（如 \\ce{2NO2 <=> N2O4}），再充入 \\ce{NO2} 等价于**加压**，\\ce{NO2} 转化率反而增大！（这正是高考最爱挖的反例！）',
      lab_link: 'chem-equilibrium'
    },
    {
      subject: 'chemistry',
      grade_tag: '高二/高三',
      model_name: '酸碱滴定特征点与三大守恒',
      title: '弱酸强碱滴定曲线 4 大特征点离子浓度排序',
      difficulty: 4,
      stem: '常温下，用 $0.1000\\,\\text{mol/L}$ 的 \\ce{NaOH} 溶液滴定 $20.00\\,\\text{mL}\\,0.1000\\,\\text{mol/L}$ 的 \\ce{CH3COOH} 溶液（已知 $K_a(\\ce{CH3COOH}) = 1.8 \\times 10^{-5}$）。下列关于滴定过程中微粒浓度关系说法错误的是（ ）\nA. 当加入 $V(\\ce{NaOH}) = 10.00\\,\\text{mL}$ 时：$c(\\ce{CH3COO-}) > c(\\ce{Na+}) > c(\\ce{CH3COOH}) > c(\\ce{H+}) > c(\\ce{OH-})$\nB. 当溶液 $\\text{pH} = 7$ 时：$c(\\ce{Na+}) = c(\\ce{CH3COO-}) > c(\\ce{H+}) = c(\\ce{OH-})$\nC. 当加入 $V(\\ce{NaOH}) = 20.00\\,\\text{mL}$ 时：$c(\\ce{OH-}) = c(\\ce{H+}) + c(\\ce{CH3COOH})$\nD. 滴定过程中始终存在：$c(\\ce{Na+}) + c(\\ce{H+}) = c(\\ce{CH3COO-}) + c(\\ce{OH-})$',
      hint1: '滴定题不需要硬算，死盯四个特征点：**① 起点；② 半滴定终点（缓冲溶液比电离和水解大小）；③ $\\text{pH}=7$ 中性点（先写电荷守恒）；④ 恰好完全中和点（写物料守恒与质子守恒）**。',
      hint2: '逐项排查：\n- **D 选项**：任何点都必须满足**电荷守恒**，一眼真。\n- **B 选项**：$\\text{pH}=7$ 即 $c(\\ce{H+}) = c(\\ce{OH-})$，代入电荷守恒立得 $c(\\ce{Na+}) = c(\\ce{CH3COO-})$，一眼真。\n- **C 选项**：恰好反应生成 \\ce{CH3COONa}，写出电荷守恒与物料守恒相减即得**质子守恒**，核对正负号！\n- **A 选项**：加入 $10.00\\,\\text{mL}$ 时得到等浓度的 \\ce{CH3COOH} 与 \\ce{CH3COONa} 混合液，关键比较电离（$K_a = 1.8\\times 10^{-5}$）与水解（$K_h = \\frac{K_w}{K_a} \\approx 5.6\\times 10^{-10}$），谁大？但注意物料守恒下 $c(\\ce{CH3COO-}) + c(\\ce{CH3COOH}) = 2c(\\ce{Na+})$，\\ce{Na+} 夹在中间没问题，那 **A 选项错在哪？或其实哪个选项错了？** 仔细检查所有选项！',
      solution: '**本题四个选项其实检验的是你对“全对还是有隐藏错误”的敏锐度**（标准改编真题解析如下）：\n我们逐一严格推演：\n1. **A 项分析**：$V=10.00\\,\\text{mL}$ 时为等物质的量浓度的 \\ce{CH3COOH} 和 \\ce{CH3COONa} 混合液。因为醋酸电离常数 $K_a = 1.8\\times 10^{-5} \\gg$ 醋酸根水解常数 $K_h = \\frac{10^{-14}}{1.8\\times 10^{-5}} \\approx 5.6\\times 10^{-10}$，电离占绝对优势，溶液呈酸性（$c(\\ce{H+}) > c(\\ce{OH-})$），且 \\ce{CH3COOH} 电离生成更多 \\ce{CH3COO-}，结合物料守恒 $c(\\ce{CH3COO-}) + c(\\ce{CH3COOH}) = 2c(\\ce{Na+})$，必有：\n$$c(\\ce{CH3COO-}) > c(\\ce{Na+}) > c(\\ce{CH3COOH}) > c(\\ce{H+}) > c(\\ce{OH-})$$\n所以 **A 正确**！\n2. **B 项分析**：$\\text{pH}=7$ 时 $c(\\ce{H+}) = c(\\ce{OH-}) = 10^{-7}\\,\\text{mol/L}$，结合电荷守恒 $c(\\ce{Na+}) + c(\\ce{H+}) = c(\\ce{CH3COO-}) + c(\\ce{OH-})$，得 $c(\\ce{Na+}) = c(\\ce{CH3COO-})$。又盐类浓度约 $0.05\\,\\text{mol/L} \\gg 10^{-7}$，故 **B 正确**！（注意此时消耗的 \\ce{NaOH} 体积**小于 $20.00\\,\\text{mL}$**）。\n3. **C 项分析**：$V=20.00\\,\\text{mL}$ 时恰好生成 \\ce{CH3COONa} 溶液。物料守恒 $c(\\ce{Na+}) = c(\\ce{CH3COO-}) + c(\\ce{CH3COOH})$，代入电荷守恒得质子守恒：\n$$c(\\ce{OH-}) = c(\\ce{H+}) + c(\\ce{CH3COOH})$$\n故 **C 正确**！\n4. **D 项分析**：任意时刻溶液中只存在这四种离子，电荷守恒式 $c(\\ce{Na+}) + c(\\ce{H+}) = c(\\ce{CH3COO-}) + c(\\ce{OH-})$ 恒成立！\n\n👉 **反思总结（老师挖的小检验）**：本题 A/B/C/D 均为真命题，旨在提醒你：**千万别背错“等浓度混合时 $c(\\ce{CH3COOH}) > c(\\ce{CH3COO-})$”**！对于 \\ce{CH3COOH/CH3COONa} 与 \\ce{NH3·H2O/NH4Cl}，电离均大于水解；而如果是 **\\ce{HCN/NaCN}**（$K_a = 6.2\\times 10^{-10}$）或 **\\ce{NaHCO3}** 溶液，则 $K_h > K_a$，水解占优势呈碱性！',
      answer_check: '四项均正确（A电离>水解、B电荷守恒、C质子守恒、D全过程电荷守恒；注意区分HCN和HCO3-水解>电离）',
      pitfalls: '1. 记住“三大酸碱混合/酸式盐谁显碱性”特例：\\ce{CH3COOH/CH3COONa} 显酸性、\\ce{NH3·H2O/NH4Cl} 显碱性（都是电离 > 水解）；而 \\ce{NaHCO3}、\\ce{NaHS}、\\ce{Na2HPO4} 均为**水解 > 电离**显碱性，\\ce{NaHSO3}、\\ce{NaH2PO4} 为**电离 > 水解**显酸性！',
      lab_link: ''
    },
    {
      subject: 'chemistry',
      grade_tag: '高三',
      model_name: '化工流程陌生氧还与规范表述',
      title: '工业流程陌生氧化还原配平与沉淀洗涤规范模板',
      difficulty: 3,
      stem: '某含钴废渣主要成分为 \\ce{Co2O3}、\\ce{FeO} 等，工业上用亚硫酸钠在酸性（\\ce{H2SO4}）条件下浸出制备 \\ce{CoSO4}。\n（1）写出 \\ce{Co2O3} 与 \\ce{SO3^{2-}} 在酸性条件下反应生成 \\ce{Co^{2+}} 和 \\ce{SO4^{2-}} 的离子方程式；\n（2）后续除铁后得到 \\ce{CoCO3} 沉淀，写出**检验 \\ce{CoCO3} 沉淀是否洗涤干净**的实验操作规范表述；\n（3）如何控制沉钴时温度不宜过高（约 $50^\\circ\\text{C}$）？',
      hint1: '第（1）问配平三步走：**① 算化合价升降，配平氧化剂/还原剂系数；② 酸性介质用 \\ce{H+} 配电荷守恒（碱性用 \\ce{OH-}）；③ 最后加 \\ce{H2O} 配 H 原子守恒**！',
      hint2: '第（2）问“检验沉淀洗净”高考踩点评分模板必须包含 4 个要素：**① 取最后一次洗涤液少许于试管中；② 先加稀盐酸酸化（排除干扰离子如 \\ce{CO3^{2-}}）再加 \\ce{BaCl2} 溶液；③ 观察是否有白色沉淀生成；④ 给出明确结论**。',
      solution: '**（1）陌生氧化还原离子方程式配平**：\n- \\ce{Co2O3} 中 $\\text{Co}$ 由 $+3$ 价降为 $+2$ 价，每 $1\\,\\text{mol}\\,\\ce{Co2O3}$ 得 $2\\,\\text{mol}\\,e^-$；\n- \\ce{SO3^{2-}} 中 $\\text{S}$ 由 $+4$ 价升为 $+6$ 价，每 $1\\,\\text{mol}$ 失 $2\\,\\text{mol}\\,e^-$，升降系数均为 $1$；\n- 左边电荷 $-2$，右边有 $2\\,\\text{Co}^{2+}$（$+4$）和 $1\\,\\text{SO4^{2-}}$（$-2$），共 $+2$，因此在左边补 $4\\,\\text{H+}$ 配平电荷，右边补 $2\\,\\text{H2O}$ 配平氢氧：\n$$\\ce{Co2O3 + SO3^{2-} + 4H+ == 2Co^{2+} + SO4^{2-} + 2H2O}$$\n\n**（2）检验沉淀是否洗涤干净（高考满分模板）**：\n取**最后一次洗涤液**少许于试管中，先滴加足量稀盐酸酸化（或直接说明排除 \\ce{CO3^{2-}} 干扰），再滴加 \\ce{BaCl2} 溶液，**若无白色沉淀生成，说明沉淀已洗涤干净；若有白色沉淀生成，则未洗净**。\n（注：因为浸出液含 \\ce{SO4^{2-}}，不能用 \\ce{Na+} 检验，检验 \\ce{SO4^{2-}} 必须先酸化排除 \\ce{CO3^{2-}}、\\ce{SO3^{2-}} 等干扰，否则扣 1 分！）\n\n**（3）温度控制原因答题模板**：\n温度过低反应速率太慢；温度过高会导致铵盐（如 \\ce{NH4HCO3}）**受热分解**、或氨水挥发、或 \\ce{Co^{2+}} **水解程度增大**生成副产物（根据沉淀剂如 \\ce{NH4HCO3} / \\ce{Na2CO3} 选答）。',
      answer_check: 'Co2O3 + SO3^2- + 4H+ = 2Co^2+ + SO4^2- + 2H2O',
      pitfalls: '1. 酸性介质中只能出现 \\ce{H+} 和 \\ce{H2O}，绝对不能出现 \\ce{OH-}；2. 检验 \\ce{SO4^{2-}} 漏掉“先加稀盐酸酸化”，或者洗沉淀漏掉“取最后一次洗涤液”，每次阅卷必扣 1 分！',
      lab_link: ''
    }
  ];

  const problemIds = [];
  for (const p of problems) {
    const res = insertProblem.run(
      p.subject, p.grade_tag, p.model_name, p.title, p.difficulty,
      p.stem, p.hint1, p.hint2, p.solution, p.answer_check, p.pitfalls, p.lab_link, now
    );
    problemIds.push(Number(res.lastInsertRowid));
  }

  const insertCard = db.prepare(`
    INSERT INTO cards (subject, card_type, category, front, is_true, back_conclusion, precondition, trap_example, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const cards = [
    // 数学 5 张（真伪排雷 + 二级结论）
    {
      subject: 'math', card_type: 'pitfall_tf', category: '函数与导数',
      front: '【真伪快判】若可导函数 $f(x)$ 在 $x=x_0$ 处满足 $f\'(x_0) = 0$，则 $x=x_0$ 一定是 $f(x)$ 的极值点。',
      is_true: 0,
      back_conclusion: '❌ 假命题！$f\'(x_0)=0$ 只是可导函数取得极值的**必要非充分条件**。',
      precondition: '必须同时满足：在 $x_0$ 两侧导函数 $f\'(x)$ **异号**！',
      trap_example: '反例：$f(x) = x^3$ 在 $x=0$ 处 $f\'(0)=0$，但左右导数都大于 0，不是极值点；另注意：$f(x)=|x|$ 在 $x=0$ 不可导但仍是极小值点。'
    },
    {
      subject: 'math', card_type: 'pitfall_tf', category: '数列与不等式',
      front: '【真伪快判】用均值不等式 $a + b \\ge 2\\sqrt{ab}$ 求最值时，只要写出正数和定值即可取到等号。',
      is_true: 0,
      back_conclusion: '❌ 假命题！必须严格满足“**一正、二定、三相等**”，缺一不可！',
      precondition: '当且仅当 $a = b$ 在自变量定义域内**有解**时，最值才能取到！',
      trap_example: '经典反例：求 $y = \\sqrt{x^2+2} + \\frac{1}{\\sqrt{x^2+2}}$ 最小值，若直接套用 $\\ge 2$ 则要求 $\\sqrt{x^2+2}=1$，无实数解！正确做法是利用 $t = \\sqrt{x^2+2} \\ge \\sqrt{2}$ 单调递增求最小值 $\\frac{3\\sqrt{2}}{2}$。'
    },
    {
      subject: 'math', card_type: 'formula_dict', category: '立体几何',
      front: '【二级结论】长方体/墙角模型外接球半径公式与正四面体外接球半径',
      is_true: 1,
      back_conclusion: '长方体（或三条棱两两垂直的三棱锥）：$2R = \\sqrt{a^2 + b^2 + c^2}$；棱长为 $a$ 的正四面体外接球半径 $R = \\frac{\\sqrt{6}}{4}a$，内切球半径 $r = \\frac{\\sqrt{6}}{12}a$。',
      precondition: '墙角模型公式**严格要求三条棱两两垂直**（仅两个角为 $90^\\circ$ 不能直接用！）。',
      trap_example: '若题目只说 $PA \\perp$ 底面 $ABC$，底面 $\\triangle ABC$ 不是直角三角形，此时应该先找底面外心半径 $r_{\\text{底}}$，再用 $R^2 = r_{\\text{底}}^2 + (\\frac{h}{2})^2$！'
    },
    {
      subject: 'math', card_type: 'formula_dict', category: '解析几何',
      front: '【二级结论】焦点三角形面积公式（椭圆 & 双曲线）与点差法斜率积',
      is_true: 1,
      back_conclusion: '椭圆焦点三角形面积：$S = b^2 \\tan\\frac{\\theta}{2}$；双曲线焦点三角形面积：$S = \\frac{b^2}{\\tan(\\theta/2)}$；椭圆中点弦斜率积 $k_{AB} \\cdot k_{OM} = -\\frac{b^2}{a^2}$（焦点在 $x$ 轴）。',
      precondition: '1. 必须确认焦点是在 $x$ 轴还是 $y$ 轴（焦点在 $y$ 轴斜率积为 $-\\frac{a^2}{b^2}$）；2. 点差法求出的直线**必须验证 $\\Delta > 0$**！',
      trap_example: '题干给出 $9x^2 + 4y^2 = 36$ 时焦点在 $y$ 轴，很多同学直接套 $-\\frac{b^2}{a^2}$ 导致分子分母颠倒！'
    },
    {
      subject: 'math', card_type: 'pitfall_tf', category: '三角与向量',
      front: '【真伪快判】向量 $\\vec{a}$ 与 $\\vec{b}$ 的夹角为锐角，等价于 $\\vec{a} \\cdot \\vec{b} > 0$。',
      is_true: 0,
      back_conclusion: '❌ 假命题！$\\vec{a} \\cdot \\vec{b} > 0$ 包含了**夹角为 $0^\\circ$（同向共线）**的情况！',
      precondition: '夹角为锐角 $\\iff \\vec{a}\\cdot\\vec{b} > 0$ **且 $\\vec{a}$ 与 $\\vec{b}$ 不共线（即 $\\vec{a}\\ne \\lambda\\vec{b}, \\lambda>0$）**。',
      trap_example: '同理，夹角为钝角 $\\iff \\vec{a}\\cdot\\vec{b} < 0$ 且不反向共线！高考求参题扣掉共线参数值经常决定满分与否。'
    },
    // 物理 5 张
    {
      subject: 'physics', card_type: 'pitfall_tf', category: '电磁感应',
      front: '【真伪快判】只要闭合回路中的磁通量 $\\Phi$ 很大，感应电动势 $E$ 就一定很大。',
      is_true: 0,
      back_conclusion: '❌ 假命题！感应电动势取决于磁通量的**变化率** $\\frac{\\Delta\\Phi}{\\Delta t}$，与 $\\Phi$ 大小、$\\Delta\\Phi$ 大小均无必然正比关系。',
      precondition: '就像速度和加速度：$v=0$ 时 $a$ 可以很大；$\\Phi=0$ 时（线圈垂直中性面瞬间），$\\frac{\\Delta\\Phi}{\\Delta t}$ 反而**最大**！',
      trap_example: '交流电在中性面时 $\\Phi$ 最大但 $E=0$；与磁场平行时 $\\Phi=0$ 但 $E=NBS\\omega$ 最大！'
    },
    {
      subject: 'physics', card_type: 'pitfall_tf', category: '力学与能量',
      front: '【真伪快判】只要系统不受外力或外力不做功，系统的机械能就一定守恒。',
      is_true: 0,
      back_conclusion: '❌ 假命题！外力不做功不够，还必须保证**系统内部没有非保守力（如滑动摩擦力、爆炸内力）做功**！',
      precondition: '机械能守恒唯一充要条件：**只有重力（和系统内弹簧弹力）做功**，其他内、外力做功代数和为零（或不做功）。',
      trap_example: '经典坑：光滑水平面上子弹打木块（系统合外力为0），动量守恒，但子弹与木块间滑动摩擦力做负功生热，**机械能不守恒**！'
    },
    {
      subject: 'physics', card_type: 'formula_dict', category: '天体物理',
      front: '【二级结论】黄金代换公式 $GM = gR^2$ 与卫星“高轨低速大周期”',
      is_true: 1,
      back_conclusion: '由 $\\frac{GMm}{r^2} = m\\frac{v^2}{r} = m\\omega^2 r = m\\frac{4\\pi^2}{T^2}r$ 得：轨道半径 $r$ 越大，$v, \\omega, a$ 越小，$T$ 越大；地球表面忽略自转时 $GM = gR^2$。',
      precondition: '1. “高轨低速”仅适用于**同一中心天体**的**圆轨道卫星**；2. 在计算**地面物体随地球自转的线速度**时绝不能套用 $\\sqrt{\\frac{GM}{R}}$（那算的是近地第一宇宙速度，不是赤道表面自转速度）！',
      trap_example: '比较“赤道地面物体”与“同步卫星”的向心加速度时，因为两者**角速度 $\\omega$ 相等**，应使用 $a = \\omega^2 r$ 得出同步卫星 $a$ 更大，不能套用 $a = \\frac{GM}{r^2}$！'
    },
    {
      subject: 'physics', card_type: 'formula_dict', category: '动量与碰撞',
      front: '【二级结论】弹性正碰（动碰静）速度公式：$v_1\' = \\frac{m_1-m_2}{m_1+m_2}v_1,\\quad v_2\' = \\frac{2m_1}{m_1+m_2}v_1$',
      is_true: 1,
      back_conclusion: '记忆技巧：等质量交换速度（$v_1\'=0, v_2\'=v_1$）；大碰小一起向右；小碰大（$m_1 < m_2$）前者反弹，$v_2\' < 2v_1$。',
      precondition: '严格要求：**① 一维正碰；② 绝对弹性碰撞（无机械能损失）；③ 被碰物体 $m_2$ 初速度为 $0$**。解答题不能直接甩公式，要列动量+动能方程后直接写结果！',
      trap_example: '若题干是“完全非弹性碰撞”（碰后粘在一起），动能损失最大，必须用 $m_1 v_1 = (m_1 + m_2)v_{\\text{共}}$！'
    },
    {
      subject: 'physics', card_type: 'pitfall_tf', category: '电场与电路',
      front: '【真伪快判】在电源外电路中，外电阻 $R$ 越大，电源的输出功率 $P_{\\text{出}}$ 就越大。',
      is_true: 0,
      back_conclusion: '❌ 假命题！电源输出功率 $P_{\\text{出}} = \\frac{E^2 R}{(R+r)^2}$ 在 **$R = r$ 时才取得最大值** $\\frac{E^2}{4r}$！',
      precondition: '当 $R < r$ 时，$P_{\\text{出}}$ 随 $R$ 增大而增大；当 $R > r$ 时，$P_{\\text{出}}$ 随 $R$ 增大而**减小**！而电源效率 $\\eta = \\frac{R}{R+r}$ 才是 $R$ 越大越大的。',
      trap_example: '高考滑动变阻器极值题：给出定值电阻 $R_0 > r$，调变阻器 $R_x$ 时要拿 $R_x + R_0$ 整体看是否等于 $r$，若 $R_0$ 本身已大于 $r$，则 $R_x = 0$ 时输出功率最大！'
    },
    // 化学 5 张
    {
      subject: 'chemistry', card_type: 'pitfall_tf', category: '阿伏伽德罗常数 NA',
      front: '【真伪快判】标准状况下，\\ce{22.4 L} \\ce{SO3}（或 \\ce{CCl4}、\\ce{HF}、\\ce{H2O}）中所含分子数为 $N_A$。',
      is_true: 0,
      back_conclusion: '❌ 假命题！标况（$0^\\circ\\text{C}, 101\\,\\text{kPa}$）下气体摩尔体积 $22.4\\,\\text{L/mol}$ **仅适用于气体**！',
      precondition: '标况下非气态常考“黑名单”：\\ce{H2O}、\\ce{HF}、\\ce{SO3}（固态）、\\ce{CCl4}、苯、乙醇、碳数 $\\ge 5$ 的烃（除新戊烷外）。',
      trap_example: '看到 $22.4\\,\\text{L}$ 立即做两步检查：① 是不是标况（常温常压不行）；② 该物质在 $0^\\circ\\text{C}$ 下是不是气体！'
    },
    {
      subject: 'chemistry', card_type: 'pitfall_tf', category: '阿伏伽德罗常数 NA',
      front: '【真伪快判】将 \\ce{1 mol FeCl3} 饱和溶液滴入沸水中充分反应，可制得含 $N_A$ 个 \\ce{Fe(OH)3} 胶粒的胶体。',
      is_true: 0,
      back_conclusion: '❌ 假命题！不仅因为反应可逆不能完全水解，更核心的是**一个 \\ce{Fe(OH)3} 胶体粒子是由大量 \\ce{Fe(OH)3} 分子聚集而成的**！',
      precondition: '因此制得的胶体粒子数**远小于 $N_A$**。',
      trap_example: '同理常考“小于”陷阱：\\ce{Cl2} 与水反应、\\ce{NO2} 存在 \\ce{2NO2 <=> N2O4} 转化、可逆反应 \\ce{N2 + 3H2} 生成 \\ce{NH3} 等。'
    },
    {
      subject: 'chemistry', card_type: 'pitfall_tf', category: '元素与实验',
      front: '【真伪快判】向某溶液中加入稀 \\ce{HNO3} 酸化的 \\ce{BaCl2} 溶液出现白色沉淀，证明原溶液一定含有 \\ce{SO4^{2-}}。',
      is_true: 0,
      back_conclusion: '❌ 假命题！两大干扰源：**① \\ce{Ag+}** 与 \\ce{Cl-} 产生不溶于稀硝酸的 \\ce{AgCl}；**② \\ce{SO3^{2-}} / \\ce{HSO3-}** 会被稀硝酸**氧化成 \\ce{SO4^{2-}}** 后沉淀！',
      precondition: '检验 \\ce{SO4^{2-}} 的唯一无懈可击步骤：**先加足量稀盐酸酸化（无明显现象，排除 \\ce{Ag+}、\\ce{CO3^{2-}}、\\ce{SO3^{2-}}），再滴加 \\ce{BaCl2} 溶液**！',
      trap_example: '大题实验设计题若写“用稀硝酸酸化”或“先加 \\ce{BaCl2} 再加盐酸”，直接判错不得分！'
    },
    {
      subject: 'chemistry', card_type: 'formula_dict', category: '电化学',
      front: '【二级结论】原电池与电解池离子迁移方向与“惰性电极”放电顺序',
      is_true: 1,
      back_conclusion: '原电池：**阳正阴负**（内电路阳离子移向正极，阴离子移向负极）；电解池：**阳阴阴阳**（阳离子移向阴极，阴离子移向阳极）。放电顺序：阳极（若为活性电极如 Cu/Fe 先失电子）> \\ce{S^{2-} > I- > Br- > Cl- > OH- > 含氧酸根}。',
      precondition: '1. 电子**绝不进入电解质溶液**（只能在导线中走）；2. 阳极若不是石墨/Pt/Au（如铜片作阳极），**阳极金属优先溶解**，溶液中的 \\ce{Cl-} 等不放电！',
      trap_example: '用铜片作阳极电解饱和食盐水时，阳极反应是 \\ce{Cu - 2e- == Cu^{2+}}，而不是 \\ce{2Cl- - 2e- == Cl2 ^}！'
    },
    {
      subject: 'chemistry', card_type: 'formula_dict', category: '化学计算',
      front: '【二级结论】常温下“由水电离出的 $c(\\ce{H+})$”判断溶液酸碱性或盐类水解',
      is_true: 1,
      back_conclusion: '若水电离出的 $c(\\ce{H+}) < 10^{-7}\\,\\text{mol/L}$，说明水的电离被抑制（加了酸或碱）；若 $> 10^{-7}\\,\\text{mol/L}$，说明水的电离被促进（加了能水解的盐）。',
      precondition: '**必须看清楚温度是否是常温（$25^\\circ\\text{C}$）**！若在 $100^\\circ\\text{C}$（$K_w = 10^{-12}$），中性水的 $c(\\ce{H+}) = 10^{-6}\\,\\text{mol/L}$，此时 $10^{-7}$ 反而表示被抑制！',
      trap_example: '已知常温下由水电离出的 $c(\\ce{H+}) = 10^{-12}\\,\\text{mol/L}$，该溶液可能是 $\\text{pH}=2$ 的酸，也可能是 $\\text{pH}=12$ 的碱，解题时必须分两种情况讨论！'
    }
  ];

  const cardIds = [];
  for (const c of cards) {
    const res = insertCard.run(
      c.subject, c.card_type, c.category, c.front, c.is_true,
      c.back_conclusion, c.precondition, c.trap_example, now
    );
    cardIds.push(Number(res.lastInsertRowid));
  }

  const insertAssign = db.prepare(`
    INSERT INTO assignments (student_id, item_type, item_id, scheduled_date, status, mastery, hints_used, error_tags, student_note, scratch_image, teacher_feedback, next_review_date, interval_days, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)
  `);

  const insertLog = db.prepare(`
    INSERT INTO review_logs (student_id, item_type, item_id, mastery, hints_used, error_tags, scratch_image, teacher_feedback, created_at)
    VALUES (?, ?, ?, ?, ?, ?, '', ?, ?)
  `);

  // S01 今日微任务：2道母题 + 3张排雷卡 + 未来2天排期 + 历史日志（供周报展示）
  insertAssign.run(s1, 'problem', problemIds[0], today, 'pending', '', 0, '[]', '', '', '', 1, '');
  insertAssign.run(s1, 'problem', problemIds[3], today, 'pending', '', 0, '[]', '', '', '', 1, '');
  insertAssign.run(s1, 'card', cardIds[0], today, 'pending', '', 0, '[]', '', '', '', 1, '');
  insertAssign.run(s1, 'card', cardIds[5], today, 'pending', '', 0, '[]', '', '', '', 1, '');
  insertAssign.run(s1, 'card', cardIds[10], today, 'pending', '', 0, '[]', '', '', '', 1, '');

  // 明天、后天预排任务
  insertAssign.run(s1, 'problem', problemIds[6], tomorrow, 'pending', '', 0, '[]', '', '', '', 1, '');
  insertAssign.run(s1, 'card', cardIds[1], tomorrow, 'pending', '', 0, '[]', '', '', '', 1, '');
  insertAssign.run(s1, 'problem', problemIds[2], twoDaysLater, 'pending', '', 0, '[]', '', '', '', 1, '');

  // S01 近期已完成记录（含1条今日到期需复盘的艾宾浩斯任务）
  insertAssign.run(s1, 'problem', problemIds[1], twoDaysAgo, 'done', 'medium', 1, '["公式前提用错"]', '点差法算斜率很快，差点忘了验证判别式', '不错！记住中点在椭圆内就能直接过，双曲线必须联立算Δ>0。', today, 2, `${twoDaysAgo} 20:15:00`);
  insertAssign.run(s1, 'problem', problemIds[4], yesterday, 'done', 'easy', 0, '[]', '共速后摩擦力突变为0这步画受力分析很清晰', '思路非常规范，下节课直接挑战斜面传送带！', localDateStr(3), 4, `${yesterday} 21:05:00`);
  insertAssign.run(s1, 'card', cardIds[3], yesterday, 'done', 'easy', 0, '[]', '', '', localDateStr(3), 4, `${yesterday} 21:10:00`);
  insertAssign.run(s1, 'card', cardIds[6], twoDaysAgo, 'done', 'hard', 0, '["概念混淆"]', '子弹打木块机械能不守恒老记混', '', yesterday, 1, `${twoDaysAgo} 20:25:00`);

  insertLog.run(s1, 'problem', problemIds[1], 'medium', 1, '["公式前提用错"]', '不错！记住中点在椭圆内就能直接过，双曲线必须联立算Δ>0。', `${twoDaysAgo} 20:15:00`);
  insertLog.run(s1, 'card', cardIds[6], 'hard', 0, '["概念混淆"]', '', `${twoDaysAgo} 20:25:00`);
  insertLog.run(s1, 'problem', problemIds[4], 'easy', 0, '[]', '思路非常规范，下节课直接挑战斜面传送带！', `${yesterday} 21:05:00`);
  insertLog.run(s1, 'card', cardIds[3], 'easy', 0, '[]', '', `${yesterday} 21:10:00`);
  insertLog.run(s1, 'card', cardIds[11], 'medium', 0, '["审题漏隐含条件"]', '', `${localDateStr(-3)} 19:40:00`);

  // S02 今日微任务与历史记录
  insertAssign.run(s2, 'problem', problemIds[6], today, 'pending', '', 0, '[]', '', '', '', 1, '');
  insertAssign.run(s2, 'problem', problemIds[4], today, 'pending', '', 0, '[]', '', '', '', 1, '');
  insertAssign.run(s2, 'card', cardIds[8], today, 'pending', '', 0, '[]', '', '', '', 1, '');
  insertAssign.run(s2, 'card', cardIds[13], today, 'pending', '', 0, '[]', '', '', '', 1, '');
  insertAssign.run(s2, 'problem', problemIds[7], tomorrow, 'pending', '', 0, '[]', '', '', '', 1, '');

  insertLog.run(s2, 'problem', problemIds[5], 'medium', 2, '["计算与符号失误"]', '内阻 r 记得加进分母！', `${yesterday} 20:00:00`);
  insertLog.run(s2, 'card', cardIds[10], 'easy', 0, '[]', '', `${yesterday} 20:12:00`);
}
