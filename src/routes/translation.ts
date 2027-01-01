import { Router } from 'express';
import { requireAuth } from '../middleware/auth';

export const translationRouter = Router();

const DEEPL_FREE_URL = 'https://api-free.deepl.com/v2/translate';
const allowedTargets: Record<string, string> = {
  fr: 'FR',
  ar: 'AR',
  es: 'ES',
  pt: 'PT-PT',
  hi: 'HI',
  zh: 'ZH',
  ha: 'HA',
  ig: 'IG'
};

const hits = new Map<string, { count: number; resetAt: number }>();
const cache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 5000;

function rateLimit(key: string) {
  const now = Date.now();
  const current = hits.get(key);
  if (!current || current.resetAt <= now) {
    hits.set(key, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  current.count += 1;
  return current.count > 30;
}

translationRouter.post('/translate', requireAuth, async (req, res) => {
  const ip = String(req.ip || 'unknown');
  if (rateLimit(ip)) {
    return res.status(429).json({ error: 'TRANSLATION_RATE_LIMITED' });
  }

  const key = process.env.DEEPL_AUTH_KEY?.trim();
  if (!key) return res.status(503).json({ error: 'TRANSLATION_NOT_CONFIGURED' });

  const language = String(req.body?.language || '').toLowerCase();
  const targetLang = allowedTargets[language];
  if (!targetLang) return res.status(400).json({ error: 'UNSUPPORTED_LANGUAGE' });

  const input = req.body?.texts;
  if (!Array.isArray(input) || input.length < 1 || input.length > 40) {
    return res.status(400).json({ error: 'INVALID_TRANSLATION_TEXTS' });
  }

  const texts: string[] = [];
  for (const value of input) {
    if (typeof value !== 'string' || value.length > 1000) {
      return res.status(400).json({ error: 'INVALID_TRANSLATION_TEXT' });
    }
    const text = value.trim();
    if (!text || text.length > 1000) return res.status(400).json({ error: 'INVALID_TRANSLATION_TEXT' });
    texts.push(text);
  }

  const totalCharacters = texts.reduce((sum, value) => sum + value.length, 0);
  if (totalCharacters > 8000) {
    return res.status(413).json({ error: 'TRANSLATION_BATCH_TOO_LARGE' });
  }

  const cacheKeys = texts.map(text => language + ':' + text);
  const output = new Array<string>(texts.length);
  const missingIndexes: number[] = [];
  const missingTexts: string[] = [];

  texts.forEach((value, index) => {
    const cached = cache.get(cacheKeys[index]);
    if (cached !== undefined) output[index] = cached;
    else {
      missingIndexes.push(index);
      missingTexts.push(value);
    }
  });

  if (missingTexts.length) {
    try {
      const response = await fetch(DEEPL_FREE_URL, {
        method: 'POST',
        headers: {
          'Authorization': 'DeepL-Auth-Key ' + key,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ text: missingTexts, source_lang: 'EN', target_lang: targetLang }),
        signal: AbortSignal.timeout(20_000)
      });

      const raw = await response.text();
      let data: any;
      try { data = JSON.parse(raw); } catch { data = null; }

      if (!response.ok) {
        const upstreamCode = Number(response.status);
        console.warn(JSON.stringify({
          level: 'warn',
          event: 'DEEPL_TRANSLATION_REJECTED',
          upstreamStatus: upstreamCode
        }));
        if (upstreamCode === 456) return res.status(429).json({ error: 'TRANSLATION_QUOTA_EXCEEDED' });
        if (upstreamCode === 403 || upstreamCode === 401) return res.status(503).json({ error: 'TRANSLATION_AUTH_FAILED' });
        return res.status(502).json({ error: 'TRANSLATION_PROVIDER_ERROR' });
      }

      const translations = Array.isArray(data?.translations) ? data.translations : [];
      if (translations.length !== missingTexts.length ||
          translations.some((item: any) => typeof item?.text !== 'string')) {
        return res.status(502).json({ error: 'TRANSLATION_INVALID_RESPONSE' });
      }

      translations.forEach((item: any, index: number) => {
        const translated = item.text as string;
        const originalIndex = missingIndexes[index];
        output[originalIndex] = translated;
        if (cache.size >= MAX_CACHE_ENTRIES) cache.clear();
        cache.set(cacheKeys[originalIndex], translated);
      });
    } catch (error) {
      console.warn(JSON.stringify({
        level: 'warn',
        event: 'DEEPL_TRANSLATION_REQUEST_FAILED',
        error: error instanceof Error ? error.name : 'unknown'
      }));
      return res.status(502).json({ error: 'TRANSLATION_UNAVAILABLE' });
    }
  }

  return res.json({ translations: output, cached: texts.length - missingTexts.length });
});
