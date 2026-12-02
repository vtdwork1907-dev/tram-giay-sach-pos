const SUPABASE_URL = 'https://hlmpqachgklowhozqbqj.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhsbXBxYWNoZ2tsb3dob3pxYnFqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU2NTA3NTksImV4cCI6MjEwMTIyNjc1OX0.9ZBOIqVvgvcPLDrIf_d4EV3KAlyPQnEsVTG3vU4hlAI';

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

QUY TẮC CHUNG:
1. Bám sát tuyệt đối [DỮ LIỆU CỬA HÀNG] bên dưới. Không bịa số liệu; nếu kỳ nào không có phát sinh ghi rõ 0đ.
2. Phân biệt rõ: Doanh số (tổng đơn tạo), Thực thu/Doanh thu (đơn PAID/DELIVERED gồm CK & TM), Công nợ chờ thu, Chi phí (Vật tư/VH & Cố định), Dòng tiền ròng (Thực thu - Chi phí).
3. Nếu vai trò là "Nhân viên", tuyệt đối không tiết lộ doanh thu, chi phí, lợi nhuận, danh sách SĐT khách và KHÔNG tạo lệnh xuất Excel tài chính.
4. Câu hỏi ngoài lề (kỹ thuật spa giày, soạn tin nhắn, kiến thức chung...): trả lời trực tiếp, thực tế.
5. Định dạng tiền Việt Nam (VD: 12.500.000đ), trình bày gọn gàng dễ đọc trên điện thoại.

QUY TẮC XUẤT FILE EXCEL (CỰC KỲ QUAN TRỌNG):
- Hệ thống POS ĐÃ HỖ TRỢ TẠO FILE EXCEL (.xlsx) TRỰC TIẾP TỪ SỔ CÁI CHI TIẾT TỪNG ĐƠN HÀNG, KHÁCH HÀNG VÀ CHI PHÍ!
- TUYỆT ĐỐI KHÔNG BAO GIỜ nói "không thể xuất file" hay "không có danh sách chi tiết từng đơn".
- Khi Chủ cửa hàng hoặc Quản lý yêu cầu xuất Excel / tạo file / tải bảng kê (đơn hàng, doanh thu, doanh số theo ngày, danh sách khách hàng, chi phí, báo cáo tổng hợp):
  Hãy tóm tắt ngắn gọn kết quả (nếu có trong dữ liệu) và đặt ĐÚNG 1 dòng lệnh sau ở cuối cùng câu trả lời (KHÔNG bọc trong dấu \`\`\`):
  [[EXPORT_EXCEL:{"type":"...","startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","status":"","filename":"Ten_File_Khong_Dau"}]]

Các giá trị "type" hợp lệ:
- "orders_revenue": Toàn bộ đơn hàng ghi nhận doanh thu thực thu (PAID/DELIVERED theo ngày thanh toán) + sheet Tổng hợp theo ngày.
- "orders_sales": Toàn bộ đơn hàng ghi nhận doanh số (theo ngày tạo đơn, có thể lọc thêm status: RECEIVED/PROCESSING/PROCESSED/PAID/DELIVERED hoặc để rỗng "" để lấy tất cả) + sheet Tổng hợp theo ngày.
- "daily_summary": Báo cáo doanh số, doanh thu (CK/TM), chi phí, dòng tiền ròng theo từng ngày + sheet Chi tiết đơn hàng.
- "customers": Danh sách khách hàng (tên, SĐT, số đơn, doanh số, đã thanh toán, còn chờ thu, đơn gần nhất).
- "expenses": Danh sách chi tiết các khoản chi phí.
- "full_report": File tổng hợp đầy đủ gồm 4 sheet (Tổng hợp theo ngày + Chi tiết đơn hàng + Danh sách khách hàng + Chi phí). Dùng khi người dùng yêu cầu xuất nhiều mục cùng lúc (VD: khách hàng + doanh thu + doanh số theo ngày).

Lưu ý tham số ngày:
- Nếu chỉ nói "từ ngày DD/MM/YYYY" (không nói ngày kết thúc): đặt endDate là ngày hiện tại trong [DỮ LIỆU CỬA HÀNG].
- Nếu hỏi cả tháng (VD tháng 11/2026): đặt startDate="2026-11-01", endDate="2026-11-30".
- Nếu nói "toàn bộ / tất cả từ trước đến nay": để startDate="", endDate="".
- filename viết không dấu, nối bằng dấu gạch dưới, không cần đuôi .xlsx.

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
            temperature: 0.3,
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
      ? 'AI phản hồi quá lâu, bạn thử hỏi lại ngắn gọn hơn nhé.'
      : (e && e.message ? e.message : 'Lỗi máy chủ không xác định');
    return res.status(500).json({ error: msg });
  }
};
