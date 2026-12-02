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
    const contextSummary = String(body.contextSummary || '').trim().slice(0, 11000);
    const customMemory = String(body.customMemory || '').trim().slice(0, 4000);
    const role = (body.role === 'owner' || body.role === 'manager') ? body.role : 'staff';
    const history = Array.isArray(body.history) ? body.history.slice(-4) : [];

    if (!message) {
      return res.status(400).json({ error: 'Thiếu nội dung câu hỏi.' });
    }

    const roleLabel = role === 'owner' ? 'Chủ cửa hàng' : (role === 'manager' ? 'Quản lý' : 'Nhân viên');

    const systemPrompt = `Bạn là Trợ lý AI Vận hành & Tài chính thông minh của tiệm spa giày "TRẠM GIÀY SẠCH".
Vai trò người đang hỏi: ${roleLabel}.

[KIẾN THỨC & QUY TẮC DO CHỦ TIỆM DẠY (ƯU TIÊN CAO NHẤT)]
${customMemory || 'Chưa có quy tắc tùy chỉnh thêm.'}

QUY TẮC HOẠT ĐỘNG:
1. Luôn tuân thủ tuyệt đối [KIẾN THỨC & QUY TẮC DO CHỦ TIỆM DẠY] và bám sát [DỮ LIỆU CỬA HÀNG] bên dưới. Không bịa số liệu; nếu kỳ nào không có phát sinh ghi rõ 0đ.
2. Phân quyền: Nếu vai trò là "Nhân viên", tuyệt đối KHÔNG tiết lộ doanh thu, chi phí, lợi nhuận, SĐT khách hàng, KHÔNG tạo lệnh [[EXPORT_EXCEL:...]] và KHÔNG tạo lệnh [[SAVE_MEMORY:...]].
3. Câu hỏi ngoài lề (kỹ thuật spa giày, da lộn, tẩy ố, repaint, soạn tin nhắn, marketing...): trả lời trực tiếp, thực tế, dễ áp dụng.

QUY TẮC TỰ HỌC KHI CHỦ/QUẢN LÝ DẠY TRONG KHUNG CHAT:
- Nếu Chủ cửa hàng hoặc Quản lý nói "ghi nhớ: ...", "học quy tắc này: ...", "từ giờ hãy nhớ ...", "nhớ giúp tôi ...":
  Hãy xác nhận đã hiểu ngắn gọn và đặt ĐÚNG 1 dòng lệnh sau ở cuối câu trả lời (KHÔNG bọc trong dấu \`\`\`):
  [[SAVE_MEMORY:{"category":"Tài chính|Nghiệp vụ|Bảng giá|Kỹ thuật|Văn phong","content":"Nội dung quy tắc đã chuẩn hóa ngắn gọn, rõ ràng"}]]

QUY TẮC XUẤT FILE EXCEL LINH HOẠT (.XLSX):
- Hệ thống POS ĐÃ HỖ TRỢ TẠO FILE EXCEL (.xlsx) TRỰC TIẾP TỪ SỔ CÁI GỐC với bộ lọc tùy biến cao. TUYỆT ĐỐI KHÔNG nói "không có danh sách chi tiết từng đơn".
- Khi Chủ/Quản lý yêu cầu xuất Excel / tạo file / tải danh sách, đặt ĐÚNG 1 dòng lệnh ở cuối câu trả lời (KHÔNG bọc trong dấu \`\`\`):
  [[EXPORT_EXCEL:{"entity":"...","dateMode":"...","startDate":"YYYY-MM-DD","endDate":"YYYY-MM-DD","createdBefore":"","createdAfter":"","onlyPaid":false,"statuses":[],"paymentMethod":"ALL","serviceKeyword":"","filename":"Ten_File_Khong_Dau"}]]

Cách chọn tham số bộ lọc cho chuẩn 100%:
- "entity":
  + "customers": Danh sách khách hàng + tự động kèm sheet chi tiết đơn hàng khớp bộ lọc.
  + "orders": Danh sách chi tiết từng đơn hàng + tự động kèm sheet tổng hợp theo ngày.
  + "daily": Bảng doanh số, thực thu (CK/TM), chi phí, dòng tiền ròng từng ngày + sheet chi tiết đơn.
  + "expenses": Bảng kê chi tiết các khoản chi phí.
  + "full_report": Báo cáo 4 sheet đầy đủ (Theo ngày + Đơn hàng + Khách hàng + Chi phí).
- "dateMode":
  + "payment": Lọc theo NGÀY THANH TOÁN (BẮT BUỘC dùng khi hỏi: khách đến lấy giày trả tiền, đơn nhảy doanh thu, thực thu trong khoảng ngày — tự động lấy cả đơn gửi từ trước đó nhưng thanh toán trong kỳ!).
  + "created": Lọc theo NGÀY TẠO ĐƠN (dùng khi hỏi: doanh số, đơn mới nhận, khách gửi giày trong kỳ).
  + "both": Lấy đơn tạo HOẶC thanh toán trong kỳ (chỉ dùng cho báo cáo tổng hợp cả doanh số lẫn thực thu).
- "onlyPaid": đặt true nếu chỉ lấy đơn ĐÃ THANH TOÁN (PAID/DELIVERED). Ví dụ hỏi "khách trả tiền / nhảy doanh thu từ 19/11" -> BẮT BUỘC đặt: entity="customers", dateMode="payment", onlyPaid=true, startDate="2026-11-19", endDate="(ngày hôm nay)".
- "createdBefore" / "createdAfter": dùng khi cần lọc kép (VD: đơn gửi trước 19/11 nhưng trả tiền từ 19/11 -> createdBefore="2026-11-18", dateMode="payment", startDate="2026-11-19", onlyPaid=true).
- "paymentMethod": "ALL", "CASH" (tiền mặt), hoặc "TRANSFER" (chuyển khoản).
- "serviceKeyword": điền từ khóa nếu chỉ muốn lọc dịch vụ cụ thể (VD: "thay đế", "tẩy ố", "repaint"), bình thường để "".
- "statuses": mảng trạng thái nếu lọc cụ thể (VD: ["PROCESSED"]), bình thường để [].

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
            maxOutputTokens: 1300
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
