const SUPABASE_URL = 'https://hlmpqachgklowhozqbqj.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhsbXBxYWNoZ2tsb3dob3pxYnFqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU2NTA3NTksImV4cCI6MjEwMTIyNjc1OX0.9ZBOIqVvgvcPLDrIf_d4EV3KAlyPQnEsVTG3vU4hlAI';

async function verifyToken(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return false;
  const token = auth.split(' ')[1].trim();
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { 'Authorization': `Bearer ${token}`, 'apikey': SUPABASE_ANON_KEY }
  });
  return r.ok;
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method Not Allowed" });

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return res.status(500).json({ error: "Thiếu GEMINI_API_KEY trên Vercel" });

    const ok = await verifyToken(req);
    if (!ok) return res.status(401).json({ error: "Phiên đăng nhập không hợp lệ" });

    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const message = (body.message || "").trim();
    const contextSummary = (body.contextSummary || "").trim();
    const role = body.role === "owner" || body.role === "manager" ? body.role : "staff";
    const history = Array.isArray(body.history) ? body.history.slice(-4) : [];

    if (!message) return res.status(400).json({ error: "Thiếu câu hỏi" });

    const systemPrompt = `Bạn là Trợ lý AI của tiệm spa giày "TRẠM GIÀY SẠCH". Vai trò người hỏi: ${role}.
- Nếu hỏi về số liệu, đơn hàng, doanh số, doanh thu, tồn đọng: chỉ dựa vào [TÓM TẮT DỮ LIỆU] bên dưới, không tự bịa số. Nếu thiếu ngày/dữ liệu trong tóm tắt, hãy báo rõ.
- Nếu vai trò là "staff", không tiết lộ số tiền/doanh thu/chi phí.
- Nếu hỏi kiến thức ngoài lề (mẹo vệ sinh, tẩy ố, da lộn, boost, soạn tin nhắn, đời sống...): trả lời thẳng, rõ ràng, thực tế.
- Trình bày ngắn gọn, dễ đọc trên điện thoại.

[TÓM TẮT DỮ LIỆU]
${contextSummary || "Không có dữ liệu đính kèm."}`;

    const contents = [
      ...history
        .filter(h => h && typeof h.text === "string" && h.text.trim())
        .map(h => ({
          role: h.role === "assistant" ? "model" : "user",
          parts: [{ text: h.text }]
        })),
      { role: "user", parts: [{ text: message }] }
    ];

    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: { temperature: 0.4, maxOutputTokens: 900 }
        })
      }
    );

    const data = await geminiRes.json();
    if (!geminiRes.ok) {
      return res.status(geminiRes.status).json({ error: data?.error?.message || "Lỗi Gemini API" });
    }

    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || "Không có phản hồi.";
    return res.status(200).json({ reply });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
