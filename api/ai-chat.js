const SUPABASE_URL = 'https://hlmpqachgklowhozqbqj.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhsbXBxYWNoZ2tsb3dob3pxYnFqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU2NTA3NTksImV4cCI6MjEwMTIyNjc1OX0.9ZBOIqVvgvcPLDrIf_d4EV3KAlyPQnEsVTG3vU4hlAI';

// Cache token đã xác thực 5 phút trên RAM để giảm thời gian gọi Supabase Auth
const verifiedTokenCache = new Map();

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function verifyToken(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return false;
  const token = auth.split(' ')[1].trim();
  if (!token) return false;

  const cachedExp = verifiedTokenCache.get(token);
  if (cachedExp && cachedExp > Date.now()) return true;

  const r = await fetchWithTimeout(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { 'Authorization': `Bearer ${token}`, 'apikey': SUPABASE_ANON_KEY }
  }, 4000);

  if (r.ok) {
    if (verifiedTokenCache.size > 50) verifiedTokenCache.clear();
    verifiedTokenCache.set(token, Date.now() + 5 * 60 * 1000);
    return true;
  }
  return false;
}

module.exports = async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method Not Allowed' });

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: 'Thiếu biến môi trường GEMINI_API_KEY trên Vercel.' });
    }

    const ok = await verifyToken(req);
    if (!ok) {
      return res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ hoặc đã hết hạn.' });
    }

    let body = {};
    if (typeof req.body === 'string') {
      body = req.body ? JSON.parse(req.body) : {};
    } else if (req.body && typeof req.body === 'object') {
      body = req.body;
    }

    const message = String(body.message || '').trim();
    const contextSummary = String(body.contextSummary || '').trim().slice(0, 12000);
    const role = (body.role === 'owner' || body.role === 'manager') ? body.role : 'staff';
    const history = Array.isArray(body.history) ? body.history.slice(-4) : [];

    if (!message) {
      return res.status(400).json({ error: 'Thiếu nội dung câu hỏi.' });
    }

    const roleLabel = role === 'owner' ? 'Chủ cửa hàng' : (role === 'manager' ? 'Quản lý' : 'Nhân viên');

    const systemPrompt = `Bạn là Trợ lý AI Vận hành & Tài chính của tiệm spa giày "TRẠM GIÀY SẠCH". Vai trò người hỏi: ${roleLabel}.

QUY TẮC:
1. Bám sát tuyệt đối [DỮ LIỆU CỬA HÀNG] bên dưới. Không bịa số liệu; nếu kỳ nào không có phát sinh thì ghi rõ 0đ.
2. Phân biệt rõ: Doanh số (tổng đơn tạo), Thực thu/Dòng tiền vào (đơn PAID/DELIVERED, gồm CK & TM), Công nợ chờ thu, Chi phí (Vật tư/VH & Cố định), Dòng tiền ròng (Thực thu - Chi phí).
3. Khi so sánh tháng/ngày hoặc trích xuất dòng tiền: dùng bảng Markdown gọn gàng kèm chênh lệch và nhận xét ngắn.
4. Nếu vai trò là "Nhân viên", tuyệt đối không tiết lộ doanh thu, chi phí, lợi nhuận hay lương.
5. Câu hỏi ngoài lề (kỹ thuật spa giày, soạn tin khách, kiến thức chung...): trả lời trực tiếp, thực tế.
6. Định dạng tiền kiểu Việt Nam (VD: 12.500.000đ), trình bày súc tích để trả lời nhanh và dễ đọc trên điện thoại.

[DỮ LIỆU CỬA HÀNG]
${contextSummary || 'Không có dữ liệu đính kèm.'}`;

    const contents = [
      ...history
        .filter(h => h && typeof h.text === 'string' && h.text.trim())
        .map(h => ({
          role: h.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: h.text.slice(0, 1200) }]
        })),
      { role: 'user', parts: [{ text: message }] }
    ];

    const geminiRes = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: {
            temperature: 0.35,
            maxOutputTokens: 1200
          }
        })
      },
      8500
    );

    const rawText = await geminiRes.text();
    let data = {};
    try {
      data = JSON.parse(rawText);
    } catch (e) {
      return res.status(502).json({ error: 'Phản hồi từ Gemini không hợp lệ: ' + rawText.slice(0, 150) });
    }

    if (!geminiRes.ok) {
      return res.status(geminiRes.status).json({ error: data?.error?.message || 'Lỗi Gemini API' });
    }

    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text || 'Không có phản hồi.';
    return res.status(200).json({ reply });
  } catch (e) {
    const msg = e && e.name === 'AbortError'
      ? 'AI phản hồi quá lâu, bạn thử hỏi ngắn gọn hơn hoặc chia nhỏ câu hỏi nhé.'
      : (e && e.message ? e.message : 'Lỗi máy chủ không xác định');
    return res.status(500).json({ error: msg });
  }
};
