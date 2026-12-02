const SUPABASE_URL = 'https://hlmpqachgklowhozqbqj.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhsbXBxYWNoZ2tsb3dob3pxYnFqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU2NTA3NTksImV4cCI6MjEwMTIyNjc1OX0.9ZBOIqVvgvcPLDrIf_d4EV3KAlyPQnEsVTG3vU4hlAI';

async function verifyToken(req) {
  const auth = req.headers.authorization || '';
  if (!auth.startsWith('Bearer ')) return false;
  const token = auth.split(' ')[1].trim();
  const r = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { 'Authorization': `Bearer ${token}`, 'apikey': SUPABASE_ANON_KEY }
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
    if (!apiKey) return res.status(500).json({ error: "Thiếu biến môi trường GEMINI_API_KEY trên Vercel." });

    const ok = await verifyToken(req);
    if (!ok) return res.status(401).json({ error: "Phiên đăng nhập không hợp lệ hoặc đã hết hạn." });

    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const message = (body.message || "").trim();
    const contextSummary = (body.contextSummary || "").trim();
    const role = (body.role === "owner" || body.role === "manager") ? body.role : "staff";
    const history = Array.isArray(body.history) ? body.history.slice(-4) : [];

    if (!message) return res.status(400).json({ error: "Thiếu nội dung câu hỏi." });

    const roleLabel = role === "owner" ? "Chủ cửa hàng" : (role === "manager" ? "Quản lý" : "Nhân viên");

    const systemPrompt = `Bạn là Trợ lý AI Vận hành & Tài chính chuyên sâu tích hợp trong hệ thống POS của tiệm spa giày "TRẠM GIÀY SẠCH".
Vai trò người đang hỏi: ${roleLabel}.

NGUYÊN TẮC BẮT BUỘC:
1. Dữ liệu cửa hàng: Bám sát TUYỆT ĐỐI vào [DỮ LIỆU HỆ THỐNG CỬA HÀNG] bên dưới. Tuyệt đối KHÔNG tự bịa số liệu, mã đơn hay khoản chi. Nếu một ngày/tháng thực sự không có phát sinh (0đ), báo rõ là 0đ.
2. Phân biệt chuẩn tài chính:
   - "Doanh số": tổng giá trị đơn tạo trong kỳ (đã cộng/trừ phát sinh).
   - "Thực thu (Dòng tiền vào)": tiền đã thu thực tế (đơn PAID/DELIVERED), tách rõ Chuyển khoản (CK) và Tiền mặt (TM).
   - "Công nợ / Tiền chờ thu": tổng tiền các đơn đã nhận/đang làm/đã xong nhưng chưa thanh toán.
   - "Chi phí (Dòng tiền ra)": tách rõ Vận hành/Vật tư và Chi phí cố định.
   - "Dòng tiền ròng (Lợi nhuận)": Thực thu - Chi phí.
3. Khi được yêu cầu so sánh các tháng/ngày hoặc trích xuất dòng tiền:
   - Trình bày bằng bảng Markdown ngắn gọn (| Chỉ tiêu | ... |) kèm phần chênh lệch (số tiền và %) và nhận xét nguyên nhân thực tế.
   - Khi trích xuất chi tiết thu/chi, liệt kê rõ từng khoản và cộng tổng kiểm chứng.
4. Phân quyền: Nếu người hỏi là "Nhân viên", tuyệt đối không tiết lộ hoặc suy đoán bất kỳ số liệu tiền tệ, doanh thu, chi phí, lợi nhuận hay lương nào.
5. Kiến thức ngoài lề (kỹ thuật vệ sinh/tẩy ố/da lộn/boost/repaint, soạn tin nhắn khách, marketing, kiến thức tổng quát): Trả lời trực tiếp, thông minh và thực tế.
6. Định dạng số tiền kiểu Việt Nam (VD: 12.500.000đ), trình bày mạch lạc, dễ đọc trên điện thoại.

[DỮ LIỆU HỆ THỐNG CỬA HÀNG]
${contextSummary \vert{}\vert{} "Không có dữ liệu đính kèm."}`;  const contents = [ ...history .filter(h => h && typeof h.text === "string" && h.text.trim()) .map(h => ({ role: h.role === "assistant" ? "model" : "user", parts: [{ text: h.text }] })), { role: "user", parts: [{ text: message }] } ];  const geminiRes = await fetch( `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: {
            temperature: 0.35,
            maxOutputTokens: 2048
          }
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
