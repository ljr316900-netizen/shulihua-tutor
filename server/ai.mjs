import { GoogleGenAI } from '@google/genai';
import { getSetting } from './db.mjs';

const GEMINI_FALLBACK_CHAIN = [
  'gemini-3.5-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
];
const MODELS_REQUIRING_LOW_THINKING = new Set(['gemini-3.8-flash', 'gemini-4-hydrogen']);

function parseDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) return null;
  return { mimeType: match[1].toLowerCase(), base64Data: match[2] };
}

function cleanJsonText(raw) {
  let text = String(raw || '').trim();
  text = text.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```\s*$/i, '').trim();
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace > 0 && lastBrace > firstBrace) {
    text = text.slice(firstBrace, lastBrace + 1);
  }
  return JSON.parse(text);
}

function isRetryableModelError(err) {
  const status = Number(err?.status || err?.code || 0);
  const msg = String(err?.message || '').toLowerCase();
  return (
    status === 404 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('502') ||
    msg.includes('429') ||
    msg.includes('404') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('aborted') ||
    msg.includes('fetch failed') ||
    msg.includes('high demand') ||
    msg.includes('rate limit') ||
    msg.includes('service_unavailable') ||
    msg.includes('no longer available') ||
    (status === 400 && msg.includes('thinking'))
  );
}

async function getAiSettings(db) {
  const rows = await db.all(
    "SELECT key, value FROM settings WHERE key IN ('ai_api_key', 'ai_provider', 'ai_model', 'ai_base_url')"
  );
  const map = Object.fromEntries((rows || []).map((r) => [r.key, r.value]));
  return {
    apiKey: String(map.ai_api_key || process.env.GEMINI_API_KEY || '').trim(),
    provider: String(map.ai_provider || 'gemini').trim(),
    model: String(map.ai_model || 'gemini-3.5-flash').trim(),
    baseUrl: String(map.ai_base_url || 'https://api.openai.com/v1').trim().replace(/\/+$/, ''),
  };
}

export function maskApiKey(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 10) return `${s.slice(0, 2)}***${s.slice(-2)}`;
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

async function callOpenAICompat(db, { systemInstruction, imageBase64, textPrompt, aiCfg }) {
  const cfg = aiCfg || (await getAiSettings(db));
  const apiKey = cfg.apiKey;
  const baseUrl = cfg.baseUrl;
  const model = cfg.model || 'gpt-4o-mini';

  const userContent = [];
  if (textPrompt) userContent.push({ type: 'text', text: textPrompt });
  if (imageBase64) userContent.push({ type: 'image_url', image_url: { url: imageBase64 } });

  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.2,
      messages: [
        ...(systemInstruction ? [{ role: 'system', content: systemInstruction }] : []),
        { role: 'user', content: userContent },
      ],
    }),
    signal: AbortSignal.timeout(22000),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`兼容接口返回异常 (${res.status}): ${errText.slice(0, 200)}`);
  }
  const json = await res.json();
  return {
    text: json.choices?.[0]?.message?.content || '',
    usedModel: model,
    interactionId: '',
  };
}

export async function runAiInteraction(
  db,
  {
    systemInstruction,
    imageBase64,
    textPrompt,
    schema,
    thinkingLevel = 'minimal',
    maxOutputTokens = 2048,
    attemptTimeoutMs = 14000,
    totalBudgetMs = 23000,
  }
) {
  const aiCfg = await getAiSettings(db);
  if (!aiCfg.apiKey) {
    throw new Error('尚未配置 AI API 密钥，请联系老师在【设置与备份】中填写。');
  }

  if (aiCfg.provider === 'openai_compat') {
    const res = await callOpenAICompat(db, { systemInstruction, imageBase64, textPrompt, aiCfg });
    return {
      ...res,
      json: schema ? cleanJsonText(res.text) : null,
    };
  }

  const configuredModel = aiCfg.model || 'gemini-3.5-flash';
  const candidates = [configuredModel, ...GEMINI_FALLBACK_CHAIN].filter((v, idx, arr) => v && arr.indexOf(v) === idx);

  const contentParts = [];
  const parsedImg = parseDataUrl(imageBase64);
  if (parsedImg) {
    contentParts.push({
      type: 'image',
      mime_type: parsedImg.mimeType,
      data: parsedImg.base64Data,
    });
  }
  contentParts.push({ type: 'text', text: textPrompt });

  let lastErr = null;
  const startedAt = Date.now();

  for (const model of candidates) {
    const remaining = totalBudgetMs - (Date.now() - startedAt);
    if (remaining < 3500) break;
    const timeoutMs = Math.min(attemptTimeoutMs, remaining);
    const client = new GoogleGenAI({ apiKey: aiCfg.apiKey });

    try {
      const effectiveThinking =
        MODELS_REQUIRING_LOW_THINKING.has(model) && thinkingLevel === 'minimal' ? 'low' : thinkingLevel;
      const params = {
        model,
        input: [{ type: 'user_input', content: contentParts }],
        generation_config: {
          thinking_level: effectiveThinking,
          ...(maxOutputTokens ? { max_output_tokens: maxOutputTokens } : {}),
        },
      };
      if (systemInstruction) {
        params.system_instruction = systemInstruction;
      }
      if (schema) {
        params.response_format = {
          type: 'text',
          mime_type: 'application/json',
          schema,
        };
      }

      let timer = null;
      const timeoutPromise = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(`模型 ${model} 响应超时 (timeout)`)), timeoutMs + 300);
      });
      const interaction = await Promise.race([
        client.interactions.create(params, { timeout_ms: timeoutMs, maxRetries: 0 }),
        timeoutPromise,
      ]).finally(() => {
        if (timer) clearTimeout(timer);
      });

      const outText = interaction?.output_text || '';
      if (!outText) {
        throw new Error(`模型 ${model} 返回内容为空`);
      }
      return {
        text: outText,
        json: schema ? cleanJsonText(outText) : null,
        usedModel: model,
        interactionId: interaction?.id || '',
      };
    } catch (err) {
      lastErr = err;
      console.warn(`[AI fallback] model=${model} elapsed=${Date.now() - startedAt}ms err=${err?.status || err?.code || ''} ${err?.message || err}`);
      if (!isRetryableModelError(err)) {
        throw err;
      }
    }
  }

  throw new Error(`所有 Gemini 候选模型均暂时繁忙或响应超时：${lastErr?.message || '请稍后重试'}`);
}

const MISTAKE_SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string', enum: ['math', 'physics', 'chemistry'] },
    title: { type: 'string' },
    has_diagram: { type: 'boolean' },
    transcribed_stem: { type: 'string' },
    key_points: { type: 'string' },
    method_summary: { type: 'string' },
    detailed_solution: { type: 'string' },
    pitfall_warning: { type: 'string' },
    variant1: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        stem: { type: 'string' },
        hint: { type: 'string' },
        answer: { type: 'string' },
        solution: { type: 'string' },
      },
      required: ['title', 'stem', 'hint', 'answer', 'solution'],
    },
    variant2: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        stem: { type: 'string' },
        hint: { type: 'string' },
        answer: { type: 'string' },
        solution: { type: 'string' },
      },
      required: ['title', 'stem', 'hint', 'answer', 'solution'],
    },
  },
  required: [
    'subject',
    'title',
    'has_diagram',
    'transcribed_stem',
    'key_points',
    'method_summary',
    'detailed_solution',
    'pitfall_warning',
    'variant1',
    'variant2',
  ],
};

export async function analyzeStudentMistake(db, { imageBase64, rawText, studentCause, studentGrade }) {
  const systemInstruction = `你是资深中国高中数理化高考一对一私教名师。请把学生上传的错题照片/文字清理转录并输出精炼准确的 JSON：
- title：10-24字简明标题，点明模型；
- transcribed_stem：剔除手写涂改的印刷体题干（数学物理用$...$/$$...$$，化学用\\ce{...}；有配图则 has_diagram=true 并在末尾注明“（详见原题配图）”）；
- key_points / method_summary：核心考点、破题信号与三步通用方法；
- detailed_solution / pitfall_warning：若能看清学生手写错处先一句话指出，再给分步满分规范解析与易错警示；
- variant1（同类巩固）、variant2（变式设坑）：两道自洽不依赖新配图的相似例题（含 title、stem、hint、answer、solution）。各字段直击得分点，勿冗长。`;

  const promptParts = [`学生阶段：${studentGrade || '高中'}`];
  if (rawText) promptParts.push(`学生补充题目文字：${rawText}`);
  if (studentCause) promptParts.push(`学生自述卡壳点：${studentCause}`);
  promptParts.push('请分析上面提供的错题并生成完整的 JSON 解析与 2 道相似例题。');

  const res = await runAiInteraction(db, {
    systemInstruction,
    imageBase64,
    textPrompt: promptParts.join('\n'),
    schema: MISTAKE_SCHEMA,
    thinkingLevel: 'minimal',
    maxOutputTokens: 2600,
    attemptTimeoutMs: 16000,
    totalBudgetMs: 25500,
  });

  return {
    parsed: res.json,
    usedModel: res.usedModel,
    interactionId: res.interactionId,
  };
}

export async function askMistakeFollowUp(db, { mistake, chatHistory, question }) {
  const systemInstruction = `你是耐心的中国高中数理化一对一私教小助教。学生正在复盘自己的一道错题，他对解析或相似例题的某一步有疑问，向你发起追问。
要求：
1. 直接针对他的疑问回答，语言亲切清晰，先点破关键思路再推导，不要长篇大论重复抄写整道原题。
2. 数学物理公式必须使用 $...$ 或 $$...$$，化学式与方程式使用 \\ce{...}。`;

  let v1 = {};
  let v2 = {};
  try { v1 = JSON.parse(mistake.variant1_json || '{}'); } catch {}
  try { v2 = JSON.parse(mistake.variant2_json || '{}'); } catch {}

  const historyLines = (chatHistory || [])
    .slice(-8)
    .map((m) => `${m.role === 'user' ? '学生' : 'AI助教'}：${m.content}`)
    .join('\n');

  const textPrompt = `【当前错题背景】
学科：${mistake.subject} | 标题：${mistake.title}
题干：${mistake.transcribed_stem}
考点与方法：${mistake.key_points}\n${mistake.method_summary}
原题解析：${mistake.detailed_solution}
变式例题1：${v1.stem || ''}（答案：${v1.answer || ''}）
变式例题2：${v2.stem || ''}（答案：${v2.answer || ''}）

${historyLines ? `【此前对话】\n${historyLines}\n` : ''}
【学生本次追问】：${question}`;

  const res = await runAiInteraction(db, {
    systemInstruction,
    textPrompt,
    thinkingLevel: 'minimal',
    maxOutputTokens: 1536,
    attemptTimeoutMs: 14000,
    totalBudgetMs: 24500,
  });

  return {
    reply: res.text.trim(),
    usedModel: res.usedModel,
    interactionId: res.interactionId,
  };
}

const TEACHER_PROBLEM_SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string', enum: ['math', 'physics', 'chemistry'] },
    grade_tag: { type: 'string' },
    model_name: { type: 'string' },
    title: { type: 'string' },
    difficulty: { type: 'integer' },
    stem: { type: 'string' },
    hint1: { type: 'string' },
    hint2: { type: 'string' },
    solution: { type: 'string' },
    answer_check: { type: 'string' },
    pitfalls: { type: 'string' },
  },
  required: ['subject', 'grade_tag', 'model_name', 'title', 'difficulty', 'stem', 'hint1', 'hint2', 'solution', 'answer_check', 'pitfalls'],
};

export async function parseTeacherProblemWithAI(db, { rawText, imageBase64 }) {
  const systemInstruction = `你是资深中国高中数理化命题与教研专家。请把老师提供的题目（文字或拍题图片）拆解为母题 JSON：
- 数学/物理公式使用 $...$ 或 $$...$$，化学式用 \\ce{...}；
- hint1 为“破题信号与切入角度”，hint2 为“核心列式与隐含条件避坑”，solution 为“高考满分规范步骤”；
- difficulty 取 1~5 整数。`;

  const res = await runAiInteraction(db, {
    systemInstruction,
    imageBase64,
    textPrompt: rawText ? `题目内容：\n${rawText}` : '请识别图片中的高中数理化题目并拆解为三级锦囊母题。',
    schema: TEACHER_PROBLEM_SCHEMA,
    thinkingLevel: 'minimal',
    maxOutputTokens: 1600,
    attemptTimeoutMs: 14000,
    totalBudgetMs: 24500,
  });

  return {
    parsed: res.json,
    usedModel: res.usedModel,
  };
}

const KNOWLEDGE_EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    points: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          subject: { type: 'string', enum: ['math', 'physics', 'chemistry'] },
          chapter: { type: 'string' },
          title: { type: 'string' },
          importance: { type: 'integer' },
          core_notes: { type: 'string' },
          methods: { type: 'string' },
          pitfalls: { type: 'string' },
          example_qa: { type: 'string' },
        },
        required: ['subject', 'chapter', 'title', 'importance', 'core_notes', 'methods', 'pitfalls', 'example_qa'],
      },
    },
  },
  required: ['points'],
};

export async function extractKnowledgePointsWithAI(db, { subject, chapterHint, sourceTag, rawText, imageBase64 }) {
  const subjectHint = subject && subject !== 'auto' ? `指定学科：${subject}` : '请根据内容自动识别学科（math/physics/chemistry）';
  const systemInstruction = `你是资深中国高中数理化教研与一对一私教专家。老师会上传一份讲义、板书照片、试卷片段或备课笔记，请你整合并提炼出 1~6 条条理清晰、适合考前复习的核心考点 JSON（points 数组）：
- subject：必须为 math / physics / chemistry 之一；
- chapter：所属专题章节（如“导数与函数”、“电磁感应”、“化学平衡”）；
- title：考点标题（8-24字）；
- importance：重要程度 1~5 整数（5为必考高频）；
- core_notes：核心概念、公式与定理结论（数学/物理用 $...$/$$...$$，化学用 \\ce{...}）；
- methods：通用破题思路与解题步骤（条理分点）；
- pitfalls：高频易错点与隐含条件避坑；
- example_qa：一道极简代表性例题或问答（含答案要点）。内容精炼直击考点，避免冗余废话。`;

  const promptParts = [subjectHint];
  if (chapterHint) promptParts.push(`参考章节专题：${chapterHint}`);
  if (sourceTag) promptParts.push(`资料来源：${sourceTag}`);
  if (rawText) promptParts.push(`资料正文：\n${rawText}`);
  promptParts.push('请提炼整合为结构化考点列表 points JSON。');

  const res = await runAiInteraction(db, {
    systemInstruction,
    imageBase64,
    textPrompt: promptParts.join('\n\n'),
    schema: KNOWLEDGE_EXTRACT_SCHEMA,
    thinkingLevel: 'minimal',
    maxOutputTokens: 2800,
    attemptTimeoutMs: 16000,
    totalBudgetMs: 25500,
  });

  const points = Array.isArray(res.json?.points) ? res.json.points : [];
  return {
    points,
    usedModel: res.usedModel,
  };
}

const MISTAKE_SUMMARY_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    weak_points: { type: 'array', items: { type: 'string' } },
    next_focus: { type: 'string' },
    summary_markdown: { type: 'string' },
  },
  required: ['title', 'weak_points', 'next_focus', 'summary_markdown'],
};

export async function summarizeMistakesWithAI(db, { student, mistakes, subjectFilter, rangeDays }) {
  const systemInstruction = `你是资深中国高中数理化一对一私教名师。请根据学生的历史错题记录，生成一份高价值的阶段错题总结 JSON：
- title：简明总结标题（如“高三数学·近期错题诊断与提分重点”）；
- weak_points：提炼 2~6 个最高频的薄弱考点或错误习惯短标签（每个 4~14 字）；
- next_focus：下次一对一上课最优先讲解的 1~3 个核心问题（直接给出可执行的讲课提纲）；
- summary_markdown：结构清晰的复盘诊断正文，包含【错因规律诊断】、【薄弱板块拆解】、【课后巩固建议】三部分。公式用 $...$/$$...$$，化学用 \\ce{...}。`;

  const recentList = (mistakes || []).slice(0, 30).map((m, idx) => {
    const subjName = m.subject === 'physics' ? '物理' : m.subject === 'chemistry' ? '化学' : '数学';
    const statusName = m.mastery_status === 'mastered' ? '已掌握' : m.mastery_status === 'reviewing' ? '复习中' : '待攻克';
    return `${idx + 1}. [${subjName}][${statusName}] ${m.title} | 考点：${m.key_points || '未标'} | 错因：${m.student_cause || '未填'} | 避坑：${(m.pitfall_warning || '').slice(0, 60)}${m.teacher_comment ? ` | 师评：${m.teacher_comment}` : ''}`;
  });

  const rangeLabel = Number(rangeDays) > 0 ? `近 ${rangeDays} 天` : '全部累计';
  const subjLabel = subjectFilter === 'math' ? '数学' : subjectFilter === 'physics' ? '物理' : subjectFilter === 'chemistry' ? '化学' : '数理化全科';

  const textPrompt = `学生：${student?.name || ''}（${student?.grade || '高中'}）
筛选范围：${rangeLabel} | 学科：${subjLabel} | 共 ${mistakes.length} 道错题
【错题明细（最新最多30道）】
${recentList.join('\n')}`;

  const res = await runAiInteraction(db, {
    systemInstruction,
    textPrompt,
    schema: MISTAKE_SUMMARY_SCHEMA,
    thinkingLevel: 'minimal',
    maxOutputTokens: 2200,
    attemptTimeoutMs: 16000,
    totalBudgetMs: 25500,
  });

  return {
    parsed: res.json,
    usedModel: res.usedModel,
  };
}

export async function testAiConnection(db) {
  const start = Date.now();
  const res = await runAiInteraction(db, {
    textPrompt: '请简短回复“连接成功”四个字。',
    thinkingLevel: 'minimal',
    maxOutputTokens: 64,
    attemptTimeoutMs: 12000,
    totalBudgetMs: 24000,
  });
  return {
    usedModel: res.usedModel,
    latencyMs: Date.now() - start,
    preview: res.text.slice(0, 40),
  };
}
