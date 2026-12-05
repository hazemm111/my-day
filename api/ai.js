// MY DAY Gemini proxy for Vercel. Keep GEMINI_API_KEY in Vercel Environment Variables.
const rateBuckets = new Map();
const WINDOW_MS = 60_000;
const MAX_REQUESTS = 12;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }

  const key = process.env.GEMINI_API_KEY;
  if (!key) {
    return res.status(503).json({ error: "ИИ ещё не настроен: добавьте GEMINI_API_KEY в Vercel → Settings → Environment Variables, затем выполните Redeploy." });
  }

  const ip = String(req.headers["x-forwarded-for"] || "unknown").split(",")[0].trim();
  const now = Date.now();
  const bucket = rateBuckets.get(ip);
  if (!bucket || now - bucket.start >= WINDOW_MS) {
    rateBuckets.set(ip, { start: now, count: 1 });
  } else if (bucket.count >= MAX_REQUESTS) {
    return res.status(429).json({ error: "Слишком много запросов. Подожди минуту и попробуй снова." });
  } else {
    bucket.count += 1;
  }

  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  const search = req.body?.search === true;
  if (!prompt) return res.status(400).json({ error: "Пустой запрос." });
  if (prompt.length > 18000) return res.status(413).json({ error: "Слишком длинное задание. Сократи условие и попробуй снова." });

  const model = process.env.GEMINI_MODEL || "gemini-3.8-flash";
  const payload = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.25, maxOutputTokens: 5000 }
  };
  if (search) payload.tools = [{ google_search: {} }];

  try {
    const upstream = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": key },
      body: JSON.stringify(payload)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const detail = data?.error?.message || `Gemini API вернул ошибку ${upstream.status}`;
      const status = upstream.status >= 400 && upstream.status < 500 ? upstream.status : 502;
      return res.status(status).json({ error: detail });
    }
    const text = (data.candidates?.[0]?.content?.parts || []).map(part => part.text || "").join("\n").trim();
    if (!text) return res.status(502).json({ error: "Gemini не вернул текст. Попробуйте ещё раз." });
    const sources = (data.candidates?.[0]?.groundingMetadata?.groundingChunks || [])
      .map(chunk => chunk.web)
      .filter(web => web?.uri)
      .map(web => ({ title: web.title || web.uri, uri: web.uri }));
    return res.status(200).json({ text, sources });
  } catch (error) {
    return res.status(502).json({ error: "Не удалось связаться с Gemini. Проверьте интернет и повторите попытку." });
  }
}
