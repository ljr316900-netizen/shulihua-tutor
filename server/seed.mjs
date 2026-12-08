import { getSetting, setSetting } from './db.mjs';

export async function seedIfEmpty(db) {
  if (!(await getSetting(db, 'teacher_pin'))) {
    await setSetting(db, 'teacher_pin', process.env.TEACHER_PIN || '8888');
  }
  if (!(await getSetting(db, 'studio_name'))) {
    await setSetting(db, 'studio_name', process.env.STUDIO_NAME || '数理化私教助手');
  }
  if (!(await getSetting(db, 'ai_provider'))) {
    await setSetting(db, 'ai_provider', 'gemini');
    if ((await getSetting(db, 'ai_model')) === 'gpt-4o-mini') {
      await setSetting(db, 'ai_model', process.env.AI_MODEL || 'gemini-3.5-flash-lite');
    }
  }
  if (!(await getSetting(db, 'ai_base_url'))) {
    await setSetting(db, 'ai_base_url', 'https://api.openai.com/v1');
  }
  if (!(await getSetting(db, 'ai_model'))) {
    await setSetting(db, 'ai_model', process.env.AI_MODEL || 'gemini-3.5-flash-lite');
  }
  if (!(await getSetting(db, 'daily_ai_limit'))) {
    await setSetting(db, 'daily_ai_limit', process.env.DAILY_AI_LIMIT || '15');
  }
}
