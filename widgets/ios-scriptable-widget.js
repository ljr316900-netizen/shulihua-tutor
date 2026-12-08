// ============================================================================
// 高中数理化私教助手 - iOS Scriptable 免上架桌面小组件模板
// 使用方法：
//   1. 在 iPhone App Store 下载免费工具「Scriptable」
//   2. 新建脚本，把本文件全部内容粘贴进去（或直接在学生端点「放桌面」一键复制预填好地址的版本）
//   3. 修改下方 SERVER_URL 为老师电脑的局域网/公网地址，STUDENT_CODE 为学生口令
//   4. 在 iPhone 主屏幕长按 -> 添加小组件 -> 选择 Scriptable (中号推荐) -> 选中本脚本
// ============================================================================

const SERVER_URL = "http://192.168.1.100:3080";
const STUDENT_CODE = "S01";

const fm = FileManager.local();
const cachePath = fm.joinPath(
  fm.documentsDirectory(),
  `shulihua_widget_${STUDENT_CODE}.json`
);

let data = null;
let isOffline = false;

try {
  const req = new Request(`${SERVER_URL}/api/widget/${encodeURIComponent(STUDENT_CODE)}`);
  req.timeoutInterval = 5;
  data = await req.loadJSON();
  if (data && data.ok) {
    fm.writeString(cachePath, JSON.stringify(data));
  }
} catch (err) {
  isOffline = true;
  if (fm.fileExists(cachePath)) {
    data = JSON.parse(fm.readString(cachePath));
  }
}

function cleanFormulaText(str) {
  return String(str || "")
    .replace(/\\ce\{([^}]+)\}/g, "$1")
    .replace(/\$\$/g, "")
    .replace(/\$/g, "")
    .replace(/\*\*/g, "")
    .replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, "($1)/($2)")
    .replace(/\\sqrt\{([^}]+)\}/g, "√($1)")
    .replace(/\\le/g, "≤")
    .replace(/\\ge/g, "≥")
    .replace(/\\ne/g, "≠")
    .replace(/\\implies/g, "⇒")
    .replace(/\\circ/g, "°")
    .trim();
}

const widget = new ListWidget();
const bg = new LinearGradient();
bg.colors = [new Color("#0f172a"), new Color("#1e1b4b")];
bg.locations = [0, 1];
widget.backgroundGradient = bg;
widget.setPadding(14, 16, 14, 16);
widget.url = SERVER_URL;

if (!data || !data.ok) {
  const h = widget.addText("📘 数理化私教小组件");
  h.font = Font.boldSystemFont(15);
  h.textColor = Color.white();
  widget.addSpacer(6);
  const sub = widget.addText("请先在同 Wi-Fi 下连网刷新一次，即可开启离线公式轮播。");
  sub.font = Font.systemFont(12);
  sub.textColor = new Color("#cbd5e1");
} else {
  // Header row
  const head = widget.addStack();
  head.layoutHorizontally();
  head.centerAlignContent();

  const streak = head.addText(`🔥 ${data.streakDays || 0}天连胜`);
  streak.font = Font.boldSystemFont(12);
  streak.textColor = new Color("#fbbf24");

  head.addSpacer(8);
  const prog = head.addText(`今日待刷 ${data.pendingCount} 项`);
  prog.font = Font.semiboldSystemFont(12);
  prog.textColor = data.pendingCount > 0 ? new Color("#38bdf8") : new Color("#34d399");

  head.addSpacer();
  const badge = head.addText(isOffline ? "离线轮播" : data.studentName);
  badge.font = Font.mediumSystemFont(11);
  badge.textColor = new Color("#94a3b8");

  widget.addSpacer(8);

  // Pick featured card or rotate offlinePack by hour
  const pack = Array.isArray(data.offlinePack) ? data.offlinePack : [];
  const rotIdx = new Date().getHours() % Math.max(1, pack.length);
  const card = (!isOffline && data.featuredCard) ? data.featuredCard : (pack[rotIdx] || data.featuredCard);

  if (card) {
    const subjMap = { math: "【数学】", physics: "【物理】", chemistry: "【化学】" };
    const frontTxt = widget.addText(`${subjMap[card.subject] || ""}${cleanFormulaText(card.front)}`);
    frontTxt.font = Font.boldSystemFont(13);
    frontTxt.textColor = Color.white();
    frontTxt.lineLimit = 2;

    widget.addSpacer(5);

    const tipText = card.precondition
      ? `⚠️ 前提：${cleanFormulaText(card.precondition)}`
      : cleanFormulaText(card.back);
    const tip = widget.addText(tipText);
    tip.font = Font.systemFont(11.5);
    tip.textColor = card.precondition ? new Color("#fda4af") : new Color("#cbd5e1");
    tip.lineLimit = 2;
  } else {
    const empty = widget.addText("🎉 今日微任务已全部清零，保持节奏！");
    empty.font = Font.semiboldSystemFont(14);
    empty.textColor = new Color("#34d399");
  }

  widget.addSpacer();
  const foot = widget.addText(
    data.nextLessonAt ? `📅 下次课: ${data.nextLessonAt} · 点击进入草稿攻克` : "点击图标直接打开今日微任务"
  );
  foot.font = Font.systemFont(10);
  foot.textColor = new Color("#64748b");
}

if (config.runsInWidget) {
  Script.setWidget(widget);
} else {
  await widget.presentMedium();
}
Script.complete();
