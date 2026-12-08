import { GoogleGenAI } from '@google/genai';
import { getSetting } from './db.mjs';

const GEMINI_FALLBACK_CHAIN = [
  'gemini-3.5-flash-lite',
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
];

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
    status === 503 ||
    msg.includes('503') ||
    msg.includes('429') ||
    msg.includes('404') ||
    msg.includes('high demand') ||
    msg.includes('rate limit') ||
    msg.includes('service_unavailable') ||
    msg.includes('no longer available')
  );
}

export function maskApiKey(key) {
  const s = String(key || '').trim();
  if (!s) return '';
  if (s.length <= 10) return `${s.slice(0, 2)}***${s.slice(-2)}`;
  return `${s.slice(0, 6)}...${s.slice(-4)}`;
}

async function callOpenAICompat(db, { systemInstruction, imageBase64, textPrompt }) {
  const apiKey = await getSetting(db, 'ai_api_key', '');
  const baseUrl = (await getSetting(db, 'ai_base_url', 'https://api.openai.com/v1')).replace(/\/+$/, '');
  const model = await getSetting(db, 'ai_model', 'gpt-4o-mini');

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
    signal: AbortSignal.timeout(45000),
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

export async function runAiInteraction(db, { systemInstruction, imageBase64, textPrompt, schema }) {
  const apiKey = (await getSetting(db, 'ai_api_key', '')) || process.env.GEMINI_API_KEY || '';
  if (!apiKey) {
    throw new Error('尚未配置 AI API 密钥，请联系老师在【设置与备份】中填写。');
  }

  const provider = await getSetting(db, 'ai_provider', 'gemini');
  if (provider === 'openai_compat') {
    const res = await callOpenAICompat(db, { systemInstruction, imageBase64, textPrompt });
    return {
      ...res,
      json: schema ? cleanJsonText(res.text) : null,
    };
  }

  const configuredModel = (await getSetting(db, 'ai_model', 'gemini-3.5-flash-lite')) || 'gemini-3.5-flash-lite';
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

  const client = new GoogleGenAI({ apiKey });
  let lastErr = null;

  for (const model of candidates) {
    try {
      const params = {
        model,
        input: [{ type: 'user_input', content: contentParts }],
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

      const interaction = await client.interactions.create(params);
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
      if (!isRetryableModelError(err)) {
        throw err;
      }
    }
  }

  throw new Error(`所有 Gemini 候选模型均暂时繁忙或不可用：${lastErr?.message || '请稍后重试'}`);
}

const MISTAKE_SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string', enum: ['math', 'physics', 'chemistry'] },
    title: { type: 'string', description: '简明题目标题（10-24字，点明考查模型）' },
    has_diagram: { type: 'boolean', description: '原题是否包含几何图、函数图像、受力图、电路图或化学实验装置图' },
    transcribed_stem: { type: 'string', description: '清洗手写涂改后的完整印刷体题干，数学物理公式用$...$/$$...$$，化学式用\\ce{...}' },
    key_points: { type: 'string', description: '核心考点与破题信号（分条总结）' },
    method_summary: { type: 'string', description: '通用解题方法与三步套路总结' },
    detailed_solution: { type: 'string', description: '符合高考阅卷规范的详细分步解析' },
    pitfall_warning: { type: 'string', description: '本题及同类题高频易错点与隐含条件警示' },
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
  const systemInstruction = `你是资深中国高中数理化高考一对一私教名师。学生上传了一道错题（可能是手机拍摄的试卷/错题本照片，也可能附带文字或卡壳说明）。
请你严格完成以下 5 项任务并输出符合 Schema 的 JSON：
1. 【清洗转录题干 transcribed_stem】：把题目完整准确地转录为印刷级文字。剔除学生乱涂乱画痕迹；所有数学与物理公式使用标准 LaTeX（行内用 $...$，独立公式用 $$...$$），所有化学式/离子/可逆方程式用 \\ce{...}（如 \\ce{N2 + 3H2 <=> 2NH3}）。如果原题带有几何图形、函数图像、物理受力/电路/磁场图或化学流程图，将 has_diagram 设为 true，并在题干末尾补充“（详见原题配图）”并尽可能把图上的关键字母/数值条件写清。
2. 【考点与破题信号 key_points】与【方法套路总结 method_summary】：不要只就题论题！提炼出这道题背后的高考母题模型、破题关键词信号，以及可迁移的通用解题三步法。
3. 【详细规范解析 detailed_solution】与【避坑警示 pitfall_warning】：若照片中能看清学生手写做错的步骤，先在解析开头用一句话温和指出他错在哪一步；随后写出清晰分步的高考满分规范步骤与易错警示。
4. 【命制 2 道梯度相似例题】：
   - variant1（巩固题）：考查完全相同的核心模型，更换数字、函数或物理情境参数，让学生立刻在草稿纸上现学现卖。
   - variant2（变式拔高/设坑题）：在同模型基础上改变设问角度或植入高考经典陷阱（如定义域限制、恒容改恒压、临界相切等），检验是否真正过关。
   两道变式例题都要自洽可解，不需要依赖看不见的新配图（纯文字+公式即可清晰作答），并附带 hint（一句话提示）、answer（简明最终答案）、solution（详细解析）。`;

  const promptParts = [`学生阶段：${studentGrade || '高中'}`];
  if (rawText) promptParts.push(`学生补充题目文字：${rawText}`);
  if (studentCause) promptParts.push(`学生自述卡壳点：${studentCause}`);
  promptParts.push('请分析上面提供的错题并生成完整的 JSON 解析与 2 道相似例题。');

  const res = await runAiInteraction(db, {
    systemInstruction,
    imageBase64,
    textPrompt: promptParts.join('\n'),
    schema: MISTAKE_SCHEMA,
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
  });
  return {
    usedModel: res.usedModel,
    latencyMs: Date.now() - start,
    preview: res.text.slice(0, 40),
  };
}
