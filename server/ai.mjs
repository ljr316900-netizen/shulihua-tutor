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
    "SELECT key, value FROM settings WHERE key IN ('ai_api_key', 'ai_provider', 'ai_model', 'ai_base_url', 'deepseek_api_key', 'deepseek_base_url', 'deepseek_model', 'deepseek_enabled')"
  );
  const map = Object.fromEntries((rows || []).map((r) => [r.key, r.value]));
  const deepseekApiKey = String(map.deepseek_api_key || process.env.DEEPSEEK_API_KEY || '').trim();
  const deepseekEnabledFlag =
    map.deepseek_enabled === undefined
      ? Boolean(deepseekApiKey)
      : String(map.deepseek_enabled) !== '0' && String(map.deepseek_enabled) !== 'false';
  return {
    apiKey: String(map.ai_api_key || process.env.GEMINI_API_KEY || '').trim(),
    provider: String(map.ai_provider || 'gemini').trim(),
    model: String(map.ai_model || 'gemini-3.5-flash').trim(),
    baseUrl: String(map.ai_base_url || 'https://api.openai.com/v1').trim().replace(/\/+$/, ''),
    deepseekApiKey,
    deepseekBaseUrl: String(map.deepseek_base_url || 'https://api.deepseek.com').trim().replace(/\/+$/, ''),
    deepseekModel: String(map.deepseek_model || 'deepseek-chat').trim(),
    deepseekEnabled: Boolean(deepseekApiKey) && deepseekEnabledFlag,
    deepseekEnabledFlag,
  };
}

async function callDeepSeek(
  aiCfg,
  { systemInstruction, textPrompt, jsonMode = false, maxTokens = 2048, timeoutMs = 14000 }
) {
  const baseUrl = (aiCfg.deepseekBaseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const model = aiCfg.deepseekModel || 'deepseek-chat';

  const body = {
    model,
    temperature: 0.2,
    max_tokens: maxTokens,
    messages: [
      ...(systemInstruction ? [{ role: 'system', content: String(systemInstruction) }] : []),
      { role: 'user', content: String(textPrompt || '') },
    ],
  };
  if (jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${aiCfg.deepseekApiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    let msg = errText.slice(0, 220);
    try {
      const parsed = JSON.parse(errText);
      msg = parsed?.error?.message || parsed?.message || msg;
    } catch {}
    const err = new Error(`DeepSeek 接口异常 (${res.status}): ${msg}`);
    err.status = res.status;
    throw err;
  }

  const json = await res.json();
  const text = String(json?.choices?.[0]?.message?.content || '');
  if (!text.trim()) {
    throw new Error('DeepSeek 返回内容为空');
  }
  return {
    text,
    json: jsonMode ? cleanJsonText(text) : null,
    usedModel: json?.model || model,
    interactionId: json?.id || '',
  };
}

async function fetchDeepSeekBalance(aiCfg) {
  try {
    const baseUrl = (aiCfg.deepseekBaseUrl || 'https://api.deepseek.com')
      .replace(/\/+$/, '')
      .replace(/\/v1$/, '');
    const res = await fetch(`${baseUrl}/user/balance`, {
      headers: { Authorization: `Bearer ${aiCfg.deepseekApiKey}` },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    const info = Array.isArray(data?.balance_infos) ? data.balance_infos[0] : null;
    if (!info) return null;
    return {
      isAvailable: Boolean(data?.is_available),
      totalBalance: String(info.total_balance ?? ''),
      currency: String(info.currency || 'CNY'),
    };
  } catch {
    return null;
  }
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

const IMAGE_OCR_SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string', enum: ['math', 'physics', 'chemistry'] },
    has_diagram: { type: 'boolean' },
    transcribed_stem: { type: 'string' },
    handwriting_note: { type: 'string' },
  },
  required: ['subject', 'has_diagram', 'transcribed_stem', 'handwriting_note'],
};

async function transcribeImageWithGemini(db, { imageBase64, rawText, studentCause }) {
  const systemInstruction = `你是精准的数理化题目图像转录助手。请只做一件事：把图片中的题目完整准确地转为纯文本 + LaTeX（数学/物理用 $...$ 或 $$...$$，化学用 \\ce{...}）：
- subject：判断学科（math / physics / chemistry）；
- has_diagram：原题是否包含几何图、函数图像、电路/受力图、实验装置图等必须看图才能做题的配图（boolean）；
- transcribed_stem：剔除涂改后的完整印刷体题干、选项、已知数据与设问；若有配图则在末尾加“（详见原题配图）”；
- handwriting_note：若图中有学生手写演算或错误步骤，用1句话客观描述手写内容与疑似错处；若无手写则填空字符串。`;

  const hints = [];
  if (rawText) hints.push(`补充文字参考：${rawText}`);
  if (studentCause) hints.push(`学生自述卡壳点：${studentCause}`);
  hints.push('请精确识别图片题目并输出 JSON。');

  const res = await runAiInteraction(db, {
    systemInstruction,
    imageBase64,
    textPrompt: hints.join('\n'),
    schema: IMAGE_OCR_SCHEMA,
    thinkingLevel: 'minimal',
    maxOutputTokens: 1024,
    attemptTimeoutMs: 9500,
    totalBudgetMs: 12500,
  });

  const ocr = res.json || {};
  return {
    ocr: {
      subject: ['math', 'physics', 'chemistry'].includes(ocr.subject) ? ocr.subject : 'math',
      has_diagram: Boolean(ocr.has_diagram),
      transcribed_stem: String(ocr.transcribed_stem || rawText || '').trim(),
      handwriting_note: String(ocr.handwriting_note || '').trim(),
    },
    usedModel: res.usedModel,
  };
}

function normalizeSubjectVal(val, fallback = 'math') {
  return ['math', 'physics', 'chemistry'].includes(val) ? val : fallback;
}

function validateMistakeJson(parsed, fallbackOcr = null) {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('AI 返回错题 JSON 格式无效');
  }
  const stem = String(parsed.transcribed_stem || fallbackOcr?.transcribed_stem || '').trim();
  const title = String(parsed.title || '').trim();
  const solution = String(parsed.detailed_solution || '').trim();
  const v1 = parsed.variant1 && typeof parsed.variant1 === 'object' ? parsed.variant1 : {};
  const v2 = parsed.variant2 && typeof parsed.variant2 === 'object' ? parsed.variant2 : {};
  if (!title || !stem || !solution || !String(v1.stem || '').trim() || !String(v2.stem || '').trim()) {
    throw new Error('AI 返回错题解析字段不完整');
  }
  return {
    ...parsed,
    subject: normalizeSubjectVal(parsed.subject, fallbackOcr?.subject || 'math'),
    title,
    has_diagram: Boolean(parsed.has_diagram || fallbackOcr?.has_diagram),
    transcribed_stem: stem,
    key_points: String(parsed.key_points || '').trim(),
    method_summary: String(parsed.method_summary || '').trim(),
    detailed_solution: solution,
    pitfall_warning: String(parsed.pitfall_warning || '').trim(),
    variant1: {
      title: String(v1.title || '同类巩固题').trim(),
      stem: String(v1.stem || '').trim(),
      hint: String(v1.hint || '').trim(),
      answer: String(v1.answer || '').trim(),
      solution: String(v1.solution || '').trim(),
    },
    variant2: {
      title: String(v2.title || '变式设坑题').trim(),
      stem: String(v2.stem || '').trim(),
      hint: String(v2.hint || '').trim(),
      answer: String(v2.answer || '').trim(),
      solution: String(v2.solution || '').trim(),
    },
  };
}

export async function analyzeStudentMistake(db, { imageBase64, rawText, studentCause, studentGrade }) {
  const systemInstruction = `你是资深中国高中数理化高考一对一私教名师。请把学生上传的错题清理转录并输出严格合法的 JSON 对象（不要输出 markdown 以外的多余文字；JSON 字符串内 LaTeX 反斜杠必须双写如 \\\\frac、\\\\ce）：
字段要求：
- subject：必须是 "math" | "physics" | "chemistry" 之一；
- title：10-24字简明标题，点明模型；
- has_diagram：boolean，是否包含原题配图；
- transcribed_stem：剔除手写涂改的印刷体题干（数学物理用$...$/$$...$$，化学用\\ce{...}；有配图则 has_diagram=true 并在末尾注明“（详见原题配图）”）；
- key_points / method_summary：核心考点、破题信号与三步通用方法（字符串）；
- detailed_solution / pitfall_warning：若有手写错处先一句话指出，再给分步满分规范解析与易错警示（字符串）；
- variant1（同类巩固）、variant2（变式设坑）：两道自洽不依赖新配图的相似例题对象，均含 title、stem、hint、answer、solution 字段。各字段直击得分点，勿冗长。`;

  const aiCfg = await getAiSettings(db);
  const startedAt = Date.now();

  if (aiCfg.deepseekEnabled) {
    let ocrRes = null;
    if (imageBase64) {
      ocrRes = await transcribeImageWithGemini(db, { imageBase64, rawText, studentCause });
      if (ocrRes?.ocr?.has_diagram) {
        const remaining = Math.max(10000, 26500 - (Date.now() - startedAt));
        const diagramParts = [
          `学生阶段：${studentGrade || '高中'}`,
          '【重要提示】本题包含几何图/函数图像/电路或实验装置图等关键配图，请直接结合原图中的图形与标注作答，不要丢失图像信息，并确保两道变式题自洽且不依赖新配图。',
        ];
        if (ocrRes.ocr.transcribed_stem) diagramParts.push(`初步识别题干：\n${ocrRes.ocr.transcribed_stem}`);
        if (ocrRes.ocr.handwriting_note) diagramParts.push(`手写痕迹：${ocrRes.ocr.handwriting_note}`);
        if (rawText) diagramParts.push(`学生补充题目文字：${rawText}`);
        if (studentCause) diagramParts.push(`学生自述卡壳点：${studentCause}`);
        diagramParts.push('请直接结合原图输出完整的 JSON 解析与 2 道相似例题。');

        const geminiRes = await runAiInteraction(db, {
          systemInstruction,
          imageBase64,
          textPrompt: diagramParts.join('\n'),
          schema: MISTAKE_SCHEMA,
          thinkingLevel: 'minimal',
          maxOutputTokens: 2600,
          attemptTimeoutMs: Math.min(14000, remaining),
          totalBudgetMs: remaining,
        });
        return {
          parsed: validateMistakeJson(geminiRes.json, ocrRes.ocr),
          usedModel: `${geminiRes.usedModel}(带图直解)`,
          interactionId: geminiRes.interactionId,
        };
      }
    }

    const dsPromptParts = [`学生阶段：${studentGrade || '高中'}`];
    if (ocrRes) {
      dsPromptParts.push(`初步判断学科：${ocrRes.ocr.subject} | 含配图：${ocrRes.ocr.has_diagram ? '是' : '否'}`);
      dsPromptParts.push(`【图片识别题干】\n${ocrRes.ocr.transcribed_stem}`);
      if (ocrRes.ocr.handwriting_note) {
        dsPromptParts.push(`【图片手写痕迹】${ocrRes.ocr.handwriting_note}`);
      }
    }
    if (rawText) dsPromptParts.push(`学生补充题目文字：${rawText}`);
    if (studentCause) dsPromptParts.push(`学生自述卡壳点：${studentCause}`);
    dsPromptParts.push('请输出完整的错题解析与 2 道相似例题 JSON。');

    try {
      const dsRes = await callDeepSeek(aiCfg, {
        systemInstruction,
        textPrompt: dsPromptParts.join('\n\n'),
        jsonMode: true,
        maxTokens: 2800,
        timeoutMs: ocrRes ? 13500 : 15500,
      });
      const parsed = validateMistakeJson(dsRes.json, ocrRes?.ocr || null);
      return {
        parsed,
        usedModel: ocrRes ? `${ocrRes.usedModel}→${dsRes.usedModel}` : dsRes.usedModel,
        interactionId: dsRes.interactionId,
      };
    } catch (dsErr) {
      console.warn(
        `[AI fallback] DeepSeek mistake solve failed (status=${dsErr?.status || ''}): ${dsErr?.message || dsErr}, falling back to Gemini`
      );
      if (!aiCfg.apiKey) throw dsErr;

      const remaining = Math.max(9000, 26500 - (Date.now() - startedAt));
      const fallbackParts = [`学生阶段：${studentGrade || '高中'}`];
      if (ocrRes?.ocr?.transcribed_stem) fallbackParts.push(`识别题干：\n${ocrRes.ocr.transcribed_stem}`);
      if (ocrRes?.ocr?.handwriting_note) fallbackParts.push(`手写痕迹：${ocrRes.ocr.handwriting_note}`);
      if (rawText) fallbackParts.push(`学生补充题目文字：${rawText}`);
      if (studentCause) fallbackParts.push(`学生自述卡壳点：${studentCause}`);
      fallbackParts.push('请分析上面提供的错题并生成完整的 JSON 解析与 2 道相似例题。');

      const geminiRes = await runAiInteraction(db, {
        systemInstruction,
        imageBase64: ocrRes && !ocrRes.ocr.has_diagram ? undefined : imageBase64,
        textPrompt: fallbackParts.join('\n'),
        schema: MISTAKE_SCHEMA,
        thinkingLevel: 'minimal',
        maxOutputTokens: 2600,
        attemptTimeoutMs: Math.min(13000, remaining),
        totalBudgetMs: remaining,
      });
      return {
        parsed: validateMistakeJson(geminiRes.json, ocrRes?.ocr || null),
        usedModel: `${geminiRes.usedModel}(DeepSeek回退)`,
        interactionId: geminiRes.interactionId,
      };
    }
  }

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

  const aiCfg = await getAiSettings(db);
  if (aiCfg.deepseekEnabled) {
    try {
      const dsRes = await callDeepSeek(aiCfg, {
        systemInstruction,
        textPrompt,
        jsonMode: false,
        maxTokens: 1536,
        timeoutMs: 13500,
      });
      return {
        reply: dsRes.text.trim(),
        usedModel: dsRes.usedModel,
        interactionId: dsRes.interactionId,
      };
    } catch (dsErr) {
      console.warn(
        `[AI fallback] DeepSeek follow-up failed (status=${dsErr?.status || ''}): ${dsErr?.message || dsErr}, falling back to Gemini`
      );
      if (!aiCfg.apiKey) throw dsErr;
      const geminiRes = await runAiInteraction(db, {
        systemInstruction,
        textPrompt,
        thinkingLevel: 'minimal',
        maxOutputTokens: 1536,
        attemptTimeoutMs: 12000,
        totalBudgetMs: 18000,
      });
      return {
        reply: geminiRes.text.trim(),
        usedModel: `${geminiRes.usedModel}(DeepSeek回退)`,
        interactionId: geminiRes.interactionId,
      };
    }
  }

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

function validateTeacherProblemJson(parsed, fallbackOcr = null) {
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('AI 返回母题 JSON 格式无效');
  }
  const stem = String(parsed.stem || fallbackOcr?.transcribed_stem || '').trim();
  const title = String(parsed.title || '').trim();
  const solution = String(parsed.solution || '').trim();
  if (!title || !stem || !solution) {
    throw new Error('AI 返回母题字段不完整');
  }
  return {
    ...parsed,
    subject: normalizeSubjectVal(parsed.subject, fallbackOcr?.subject || 'math'),
    grade_tag: String(parsed.grade_tag || '高三').trim(),
    model_name: String(parsed.model_name || '核心模型').trim(),
    title,
    difficulty: Math.min(5, Math.max(1, Number(parsed.difficulty || 3))),
    stem,
    hint1: String(parsed.hint1 || '').trim(),
    hint2: String(parsed.hint2 || '').trim(),
    solution,
    answer_check: String(parsed.answer_check || '').trim(),
    pitfalls: String(parsed.pitfalls || '').trim(),
  };
}

export async function parseTeacherProblemWithAI(db, { rawText, imageBase64 }) {
  const systemInstruction = `你是资深中国高中数理化命题与教研专家。请把老师提供的题目（文字或拍题图片）拆解为严格合法的母题 JSON（包含 subject, grade_tag, model_name, title, difficulty, stem, hint1, hint2, solution, answer_check, pitfalls 字段；JSON 内 LaTeX 反斜杠双写如 \\\\frac、\\\\ce）：
- subject：必须是 "math" | "physics" | "chemistry" 之一；
- 数学/物理公式使用 $...$ 或 $$...$$，化学式用 \\ce{...}；
- hint1 为“破题信号与切入角度”，hint2 为“核心列式与隐含条件避坑”，solution 为“高考满分规范步骤”；
- difficulty 取 1~5 整数。`;

  const aiCfg = await getAiSettings(db);
  const startedAt = Date.now();

  if (aiCfg.deepseekEnabled) {
    let ocrRes = null;
    if (imageBase64) {
      ocrRes = await transcribeImageWithGemini(db, { imageBase64, rawText });
      if (ocrRes?.ocr?.has_diagram) {
        const remaining = Math.max(10000, 25500 - (Date.now() - startedAt));
        const diagramPrompt = [
          '【重要提示】本题包含几何/图像/电路/实验配图，请直接结合原图信息拆解为三级锦囊母题 JSON。',
          ocrRes.ocr.transcribed_stem ? `初步识别题干：\n${ocrRes.ocr.transcribed_stem}` : '',
          rawText ? `补充文字：\n${rawText}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');

        const geminiRes = await runAiInteraction(db, {
          systemInstruction,
          imageBase64,
          textPrompt: diagramPrompt,
          schema: TEACHER_PROBLEM_SCHEMA,
          thinkingLevel: 'minimal',
          maxOutputTokens: 1600,
          attemptTimeoutMs: Math.min(14000, remaining),
          totalBudgetMs: remaining,
        });
        return {
          parsed: validateTeacherProblemJson(geminiRes.json, ocrRes.ocr),
          usedModel: `${geminiRes.usedModel}(带图直解)`,
        };
      }
    }
    const dsPrompt = ocrRes
      ? `初步判断学科：${ocrRes.ocr.subject}\n【图片识别题干】\n${ocrRes.ocr.transcribed_stem}${rawText ? `\n\n补充文字：\n${rawText}` : ''}\n\n请拆解为三级锦囊母题 JSON。`
      : `题目内容：\n${rawText}\n\n请拆解为三级锦囊母题 JSON。`;

    try {
      const dsRes = await callDeepSeek(aiCfg, {
        systemInstruction,
        textPrompt: dsPrompt,
        jsonMode: true,
        maxTokens: 1800,
        timeoutMs: 13500,
      });
      return {
        parsed: validateTeacherProblemJson(dsRes.json, ocrRes?.ocr || null),
        usedModel: ocrRes ? `${ocrRes.usedModel}→${dsRes.usedModel}` : dsRes.usedModel,
      };
    } catch (dsErr) {
      console.warn(
        `[AI fallback] DeepSeek teacher problem parse failed (status=${dsErr?.status || ''}): ${dsErr?.message || dsErr}, falling back to Gemini`
      );
      if (!aiCfg.apiKey) throw dsErr;
      const remaining = Math.max(9000, 25500 - (Date.now() - startedAt));
      const geminiRes = await runAiInteraction(db, {
        systemInstruction,
        imageBase64: ocrRes && !ocrRes.ocr.has_diagram ? undefined : imageBase64,
        textPrompt: ocrRes?.ocr?.transcribed_stem
          ? `识别题干：\n${ocrRes.ocr.transcribed_stem}${rawText ? `\n补充文字：\n${rawText}` : ''}`
          : rawText
            ? `题目内容：\n${rawText}`
            : '请识别图片中的高中数理化题目并拆解为三级锦囊母题。',
        schema: TEACHER_PROBLEM_SCHEMA,
        thinkingLevel: 'minimal',
        maxOutputTokens: 1600,
        attemptTimeoutMs: Math.min(13000, remaining),
        totalBudgetMs: remaining,
      });
      return {
        parsed: validateTeacherProblemJson(geminiRes.json, ocrRes?.ocr || null),
        usedModel: `${geminiRes.usedModel}(DeepSeek回退)`,
      };
    }
  }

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

  const textPrompt = promptParts.join('\n\n');
  try {
    const res = await runAiInteraction(db, {
      systemInstruction,
      imageBase64,
      textPrompt,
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
  } catch (gemErr) {
    const aiCfg = await getAiSettings(db);
    if (!imageBase64 && aiCfg.deepseekEnabled) {
      console.warn(`[AI fallback] Gemini knowledge extract failed: ${gemErr?.message || gemErr}, falling back to DeepSeek`);
      const dsRes = await callDeepSeek(aiCfg, {
        systemInstruction: `${systemInstruction}\n输出格式必须是合法 JSON 对象 {"points":[...]}。`,
        textPrompt,
        jsonMode: true,
        maxTokens: 2800,
        timeoutMs: 14000,
      });
      const points = Array.isArray(dsRes.json?.points) ? dsRes.json.points : [];
      return {
        points,
        usedModel: `${dsRes.usedModel}(Gemini回退)`,
      };
    }
    throw gemErr;
  }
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
  const systemInstruction = `你是资深中国高中数理化一对一私教名师。请根据学生的历史错题记录，生成一份高价值的阶段错题总结 JSON（字段：title, weak_points, next_focus, summary_markdown）：
- title：简明总结标题（如“高三数学·近期错题诊断与提分重点”）；
- weak_points：提炼 2~6 个最高频的薄弱考点或错误习惯短标签数组（每个 4~14 字）；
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

  try {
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
  } catch (gemErr) {
    const aiCfg = await getAiSettings(db);
    if (aiCfg.deepseekEnabled) {
      console.warn(`[AI fallback] Gemini summary failed: ${gemErr?.message || gemErr}, falling back to DeepSeek`);
      const dsRes = await callDeepSeek(aiCfg, {
        systemInstruction: `${systemInstruction}\n请输出严格合法的 JSON 对象。`,
        textPrompt,
        jsonMode: true,
        maxTokens: 2200,
        timeoutMs: 14000,
      });
      return {
        parsed: dsRes.json,
        usedModel: `${dsRes.usedModel}(Gemini回退)`,
      };
    }
    throw gemErr;
  }
}

export async function testAiConnection(db) {
  const start = Date.now();
  const aiCfg = await getAiSettings(db);

  const geminiPromise = aiCfg.apiKey
    ? (async () => {
        const t = Date.now();
        const res = await runAiInteraction(db, {
          textPrompt: '请简短回复“连接成功”四个字。',
          thinkingLevel: 'minimal',
          maxOutputTokens: 64,
          attemptTimeoutMs: 11000,
          totalBudgetMs: 20000,
        });
        return {
          ok: true,
          usedModel: res.usedModel,
          latencyMs: Date.now() - t,
          preview: res.text.slice(0, 40),
        };
      })()
    : Promise.resolve({ ok: false, configured: false, error: '未配置 Gemini 密钥' });

  const deepseekPromise = aiCfg.deepseekEnabled
    ? (async () => {
        const t = Date.now();
        const [res, balance] = await Promise.all([
          callDeepSeek(aiCfg, {
            textPrompt: '请简短回复“连接成功”四个字。',
            jsonMode: false,
            maxTokens: 64,
            timeoutMs: 12000,
          }),
          fetchDeepSeekBalance(aiCfg),
        ]);
        return {
          ok: true,
          configured: true,
          enabled: true,
          usedModel: res.usedModel,
          latencyMs: Date.now() - t,
          preview: res.text.slice(0, 40),
          balance,
        };
      })()
    : Promise.resolve({
        ok: false,
        configured: Boolean(aiCfg.deepseekApiKey),
        enabled: aiCfg.deepseekEnabledFlag,
        error: aiCfg.deepseekApiKey ? 'DeepSeek 未启用' : '未配置 DeepSeek 密钥',
      });

  const [gmSettled, dsSettled] = await Promise.allSettled([geminiPromise, deepseekPromise]);
  const gemini =
    gmSettled.status === 'fulfilled'
      ? { configured: Boolean(aiCfg.apiKey), ...gmSettled.value }
      : { configured: Boolean(aiCfg.apiKey), ok: false, error: gmSettled.reason?.message || 'Gemini 连接失败' };
  const deepseek =
    dsSettled.status === 'fulfilled'
      ? dsSettled.value
      : {
          configured: Boolean(aiCfg.deepseekApiKey),
          enabled: aiCfg.deepseekEnabledFlag,
          ok: false,
          error: dsSettled.reason?.message || 'DeepSeek 连接失败',
        };

  if (!gemini.ok && !deepseek.ok) {
    const errs = [
      deepseek.enabled ? `DeepSeek: ${deepseek.error}` : '',
      gemini.configured ? `Gemini: ${gemini.error}` : '',
    ]
      .filter(Boolean)
      .join('；');
    throw new Error(errs || '尚未配置可用的 AI 密钥');
  }

  const balStr =
    deepseek.balance?.totalBalance !== undefined && deepseek.balance?.totalBalance !== ''
      ? `，余额 ${deepseek.balance.totalBalance} ${deepseek.balance.currency}`
      : '';
  const parts = [];
  if (deepseek.ok) parts.push(`DeepSeek(${deepseek.usedModel}${balStr})`);
  if (gemini.ok) parts.push(`Gemini(${gemini.usedModel})`);

  let usedModel = parts.join(' + ');
  if (gemini.ok && deepseek.enabled && !deepseek.ok) {
    usedModel += '（DeepSeek 异常，已自动由 Gemini 兜底）';
  } else if (deepseek.ok && gemini.configured && !gemini.ok) {
    usedModel += '（Gemini 异常，纯文本已由 DeepSeek 接管）';
  }

  return {
    usedModel,
    latencyMs: Date.now() - start,
    preview: deepseek.ok && gemini.ok ? '双引擎连通正常' : deepseek.preview || gemini.preview || '连接成功',
    gemini,
    deepseek,
  };
}
