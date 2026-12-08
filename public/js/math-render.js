/**
 * Safe HTML escape + lightweight Markdown + KaTeX/mhchem auto-rendering
 */
export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatRichText(raw) {
  if (!raw) return '';
  // Normalize literal \n sequences if pasted from JSON while preserving LaTeX commands like \nabla, \neq, \nu
  let text = String(raw).replace(/\r\n/g, '\n');

  // Protect math blocks before formatting bold/newlines
  const mathTokens = [];
  const stash = (m) => {
    const idx = mathTokens.length;
    mathTokens.push(m);
    return `@@MATH_${idx}@@`;
  };

  text = text.replace(/\$\$[\s\S]*?\$\$/g, stash);
  text = text.replace(/\\\[[\s\S]*?\\\]/g, stash);
  text = text.replace(/\\\([\s\S]*?\\\)/g, stash);
  text = text.replace(/\$[^$\n]+\$/g, stash);
  text = text.replace(/\\ce\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, (m) => stash(`$${m}$`));

  let safe = escapeHtml(text);
  // Lightweight bold & inline code
  safe = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  safe = safe.replace(/`([^`\n]+)`/g, '<code>$1</code>');

  // Paragraphs and line breaks
  safe = safe
    .split('\n')
    .map((line) => line.trimRight())
    .join('<br />');

  safe = safe.replace(/@@MATH_(\d+)@@/g, (_, idx) => escapeHtml(mathTokens[Number(idx)]));
  return safe;
}

export function renderMath(rootEl) {
  if (!rootEl || typeof window.renderMathInElement !== 'function') return;
  try {
    window.renderMathInElement(rootEl, {
      delimiters: [
        { left: '$$', right: '$$', display: true },
        { left: '\\[', right: '\\]', display: true },
        { left: '$', right: '$', display: false },
        { left: '\\(', right: '\\)', display: false },
      ],
      throwOnError: false,
      strict: false,
    });
  } catch {
    // Keep raw text visible on syntax error while editing
  }
}

export const SUBJECT_META = {
  math: { label: '数学', color: '#4f46e5', bg: '#eef2ff', badge: 'badge-math' },
  physics: { label: '物理', color: '#0284c7', bg: '#e0f2fe', badge: 'badge-physics' },
  chemistry: { label: '化学', color: '#059669', bg: '#d1fae5', badge: 'badge-chemistry' },
};

export function subjectBadge(subject) {
  const m = SUBJECT_META[subject] || SUBJECT_META.math;
  return `<span class="badge ${m.badge}">${m.label}</span>`;
}
