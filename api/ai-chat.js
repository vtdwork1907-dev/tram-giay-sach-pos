const SUPABASE_URL = 'https://hlmpqachgklowhozqbqj.supabase.co';
const SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhsbXBxYWNoZ2tsb3dob3pxYnFqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU2NTA3NTksImV4cCI6MjEwMTIyNjc1OX0.9ZBOIqVvgvcPLDrIf_d4EV3KAlyPQnEsVTG3vU4hlAI';

// =========================================================================
// 1. XÁC THỰC & TRUY VẤN SUPABASE
// =========================================================================
async function verifySupabaseAuth(req) {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) return { ok: false };
  const token = authHeader.split(' ')[1].trim();

  const userResponse = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    method: 'GET',
    headers: {
      'Authorization': `Bearer ${token}`,
      'apikey': SUPABASE_ANON_KEY
    }
  });
  if (!userResponse.ok) return { ok: false };
  const user = await userResponse.json();
  return { ok: true, token, user };
}

async function supaQuery(path, token, range = null) {
  const headers = {
    'Authorization': `Bearer ${token}`,
    'apikey': SUPABASE_ANON_KEY,
    'Accept': 'application/json'
  };
  if (range) headers['Range'] = range;

  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { headers });
  if (!res.ok) {
    const errTxt = await res.text();
    throw new Error(`Supabase lỗi (${res.status}): ${errTxt.substring(0, 150)}`);
  }
  return await res.json();
}

async function supaFetchAll(path, token, maxRows = 5000) {
  let all = [];
  const step = 1000;
  for (let from = 0; from < maxRows; from += step) {
    const chunk = await supaQuery(path, token, `${from}-${from + step - 1}`);
    if (!Array.isArray(chunk) || chunk.length === 0) break;
    all = all.concat(chunk);
    if (chunk.length < step) break;
  }
  return all;
}

function getVietnamDateInfo() {
  const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
  const fmt = (d) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const todayStr = fmt(vnNow);
  const yest = new Date(vnNow.getTime() - 86400000);
  const yesterdayStr = fmt(yest);
  const timeStr = `${String(vnNow.getUTCHours()).padStart(2, '0')}:${String(vnNow.getUTCMinutes()).padStart(2, '0')}`;
  return { todayStr, yesterdayStr, timeStr, monthPrefix: todayStr.substring(0, 7) };
}

function parsePaymentMeta(pmRaw) {
  let method = pmRaw || null;
  let payDate = null;
  if (method && method.includes('|')) {
    const parts = method.split('|');
    method = parts[0] === 'NONE' ? null : parts[0];
    payDate = parts[1] || null;
  }
  return { method, payDate };
}

function parseJsonSafe(val) {
  if (typeof val === 'string') {
    try { return JSON.parse(val); } catch { return []; }
  }
  return Array.isArray(val) ? val : [];
}

// =========================================================================
// 2. KHAI BÁO 6 CÔNG CỤ CHO GEMINI
// =========================================================================
const AI_TOOLS = [
  {
    functionDeclarations: [
      {
        name: "get_finance_summary",
        description: "Tính toán chính xác Doanh số (tổng tiền đơn tạo), Doanh thu thực thu (tiền đã thu chuyển khoản/tiền mặt), Chi phí, Lợi nhuận ròng, Tổng số đơn, Tổng số đôi giày và cơ cấu dịch vụ trong một khoảng thời gian bất kỳ. Chỉ dùng cho Chủ/Quản lý.",
        parameters: {
          type: "OBJECT",
          properties: {
            start_date: { type: "STRING", description: "Ngày bắt đầu định dạng YYYY-MM-DD (bỏ trống nếu xem từ đầu)." },
            end_date: { type: "STRING", description: "Ngày kết thúc định dạng YYYY-MM-DD (bỏ trống nếu xem đến hiện tại)." }
          }
        }
      },
      {
        name: "get_order_issues",
        description: "Quét toàn bộ vấn đề tồn đọng hiện tại: số lượng đơn theo trạng thái, tổng dịch vụ chưa làm, đơn quá hạn chưa xong, đơn đã xong chờ khách lấy, đơn thiếu ảnh After và đơn có ghi chú/phát sinh.",
        parameters: {
          type: "OBJECT",
          properties: {
            overdue_days: { type: "INTEGER", description: "Số ngày tính là quá hạn (mặc định 4)." }
          }
        }
      },
      {
        name: "search_orders",
        description: "Tìm kiếm chi tiết đơn hàng trong toàn bộ lịch sử Supabase theo mã đơn (VD: BON-4105), tên khách, SĐT, trạng thái hoặc khoảng ngày.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: { type: "STRING", description: "Từ khóa: mã đơn, tên khách hàng hoặc SĐT." },
            status: { type: "STRING", description: "Trạng thái: RECEIVED, PROCESSING, PROCESSED, PAID, DELIVERED." },
            start_date: { type: "STRING", description: "Từ ngày YYYY-MM-DD." },
            end_date: { type: "STRING", description: "Đến ngày YYYY-MM-DD." },
            limit: { type: "INTEGER", description: "Số đơn tối đa trả về (mặc định 15, tối đa 40)." }
          }
        }
      },
      {
        name: "get_expenses",
        description: "Tra cứu danh sách và tổng số tiền các khoản chi phí theo khoảng ngày hoặc từ khóa. Chỉ dùng cho Chủ/Quản lý.",
        parameters: {
          type: "OBJECT",
          properties: {
            start_date: { type: "STRING", description: "Từ ngày YYYY-MM-DD." },
            end_date: { type: "STRING", description: "Đến ngày YYYY-MM-DD." },
            keyword: { type: "STRING", description: "Từ khóa tên khoản chi." }
          }
        }
      },
      {
        name: "get_top_customers",
        description: "Xem bảng xếp hạng khách hàng VIP chi tiêu nhiều nhất từ trước đến nay. Chỉ dùng cho Chủ/Quản lý.",
        parameters: {
          type: "OBJECT",
          properties: {
            limit: { type: "INTEGER", description: "Số lượng khách cần lấy (mặc định 10)." }
          }
        }
      },
      {
        name: "get_staff_attendance",
        description: "Kiểm tra tình hình chấm công và lịch làm việc đăng ký của nhân viên trong một tháng cụ thể. Chỉ dùng cho Chủ/Quản lý.",
        parameters: {
          type: "OBJECT",
          properties: {
            month: { type: "STRING", description: "Tháng định dạng YYYY-MM (mặc định tháng hiện tại)." },
            staff_name: { type: "STRING", description: "Tên hoặc email nhân viên muốn lọc." }
          }
        }
      }
    ]
  }
];

// =========================================================================
// 3. THỰC THI CÔNG CỤ TRA CỨU SUPABASE
// =========================================================================
async function executeAITool(name, args, token, userRole, vnDate) {
  const isManagerOrOwner = (userRole === 'owner' || userRole === 'manager');

  if (name === "get_finance_summary") {
    if (!isManagerOrOwner) return { error: "Tài khoản Nhân viên không có quyền xem dữ liệu tài chính." };

    const start = (args.start_date || "").trim();
    const end = (args.end_date || "").trim();
    const ordersMap = new Map();

    let q1 = `orders?select=id,date,total,extra_fee_val,status,payment_method,customer_phone,items,shoes&order=date.desc`;
    if (start) q1 += `&date=gte.${encodeURIComponent(start + ' 00:00')}`;
    if (end) q1 += `&date=lte.${encodeURIComponent(end + ' 23:59:59')}`;
    const createdOrders = await supaFetchAll(q1, token);
    createdOrders.forEach(o => ordersMap.set(o.id, o));

    if (start || end) {
      const targetStart = start || end;
      const targetEnd = end || start;
      const d1 = new Date(targetStart + 'T00:00:00Z');
      const d2 = new Date(targetEnd + 'T00:00:00Z');
      const daySpan = Math.round((d2 - d1) / 86400000);

      let q2List = [];
      if (daySpan <= 31 && targetStart.substring(0, 7) === targetEnd.substring(0, 7)) {
        const filterStr = daySpan === 0 ? targetStart : targetStart.substring(0, 7);
        q2List = await supaFetchAll(
          `orders?select=id,date,total,extra_fee_val,status,payment_method,customer_phone&status=in.(PAID,DELIVERED)&payment_method=ilike.${encodeURIComponent('*' + filterStr + '*')}`,
          token
        );
      } else {
        q2List = await supaFetchAll(
          `orders?select=id,date,total,extra_fee_val,status,payment_method,customer_phone&status=in.(PAID,DELIVERED)&order=date.desc`,
          token
        );
      }
      q2List.forEach(o => { if (!ordersMap.has(o.id)) ordersMap.set(o.id, o); });
    }

    let qExp = `expenses?select=amount,date,cat&order=date.desc`;
    if (start) qExp += `&date=gte.${encodeURIComponent(start)}`;
    if (end) qExp += `&date=lte.${encodeURIComponent(end)}`;
    const [expenses, services] = await Promise.all([
      supaFetchAll(qExp, token),
      supaQuery(`services?select=id,name,category`, token)
    ]);

    const svcCatById = {};
    (services || []).forEach(s => { svcCatById[s.id] = s.category; });

    const inRange = (dStr) => {
      if (!dStr) return false;
      const d = String(dStr).split(' ')[0].split('T')[0];
      if (start && d < start) return false;
      if (end && d > end) return false;
      return true;
    };

    let grossSales = 0, revenue = 0, ckRev = 0, tmRev = 0;
    let totalOrders = 0, totalShoes = 0;
    const uniquePhones = new Set();
    const svcCounts = {};
    const catLabels = { CLEAN: 'Vệ sinh', SOLE: 'Thay đế', STAIN: 'Tẩy ố', REPAINT: 'Repaint', GLUE: 'Dán đế', KHAC: 'Khác' };

    for (const o of ordersMap.values()) {
      const finalAmt = (Number(o.total) || 0) + (Number(o.extra_fee_val) || 0);

      if (inRange(o.date)) {
        totalOrders++;
        if (o.customer_phone) uniquePhones.add(o.customer_phone);
        const shoesArr = parseJsonSafe(o.shoes);
        totalShoes += (shoesArr.length > 0 ? shoesArr.length : 1);
        grossSales += finalAmt;

        parseJsonSafe(o.items).forEach(it => {
          const cat = svcCatById[it.id] || it.category || 'KHAC';
          const label = catLabels[cat] || 'Khác';
          svcCounts[label] = (svcCounts[label] || 0) + (Number(it.qty) || 1);
        });
      }

      if (o.status === 'PAID' || o.status === 'DELIVERED') {
        const { method, payDate } = parsePaymentMeta(o.payment_method);
        const effDate = payDate || o.date;
        if (inRange(effDate)) {
          revenue += finalAmt;
          if (method === 'CASH') tmRev += finalAmt;
          else ckRev += finalAmt;
        }
      }
    }

    let totalExpenses = 0, supplyExp = 0, opExp = 0;
    expenses.forEach(e => {
      const amt = Number(e.amount) || 0;
      totalExpenses += amt;
      if (e.cat === 'SUPPLY') supplyExp += amt;
      else opExp += amt;
    });

    return {
      period: (start || end) ? `${start || 'đầu'} đến ${end || 'hiện tại'}` : "Toàn thời gian",
      total_orders: totalOrders,
      total_shoes: totalShoes,
      unique_customers: uniquePhones.size,
      gross_sales_vnd: grossSales,
      actual_revenue_vnd: revenue,
      revenue_transfer_vnd: ckRev,
      revenue_cash_vnd: tmRev,
      total_expenses_vnd: totalExpenses,
      expenses_supply_vnd: supplyExp,
      expenses_fixed_vnd: opExp,
      net_profit_vnd: revenue - totalExpenses,
      service_breakdown: svcCounts
    };
  }

  if (name === "get_order_issues") {
    const overdueThreshold = Number(args.overdue_days) || 4;
    const [activeOrders, services] = await Promise.all([
      supaFetchAll(
        `orders?select=id,date,customer_name,customer_phone,customer_note,items,shoes,images,images_after,total,extra_fee_val,extra_fee_reason,status,delay_note&status=in.(RECEIVED,PROCESSING,PROCESSED)&order=date.asc`,
        token
      ),
      supaQuery(`services?select=id,name,category`, token)
    ]);

    const svcCatById = {};
    (services || []).forEach(s => { svcCatById[s.id] = s.category; });
    const pendingServices = { 'Vệ sinh': 0, 'Thay đế': 0, 'Tẩy ố': 0, 'Repaint': 0, 'Dán đế': 0 };
    const catLabels = { CLEAN: 'Vệ sinh', SOLE: 'Thay đế', STAIN: 'Tẩy ố', REPAINT: 'Repaint', GLUE: 'Dán đế' };

    const counts = { RECEIVED: 0, PROCESSING: 0, PROCESSED: 0 };
    const overdueOrders = [];
    const processedWaiting = [];
    const missingAfterPhotos = [];
    const specialNotesOrExtra = [];
    const todayMs = new Date(vnDate.todayStr + 'T00:00:00Z').getTime();

    activeOrders.forEach(o => {
      if (counts[o.status] !== undefined) counts[o.status]++;
      const dStr = String(o.date || '').substring(0, 10);
      const diffDays = dStr ? Math.floor((todayMs - new Date(dStr + 'T00:00:00Z').getTime()) / 86400000) : 0;
      const items = parseJsonSafe(o.items);
      const shoes = parseJsonSafe(o.shoes);
      const beforeImgs = parseJsonSafe(o.images);
      const afterImgs = parseJsonSafe(o.images_after).filter(u => u && String(u).trim() !== '');

      if (o.status === 'RECEIVED' || o.status === 'PROCESSING') {
        items.forEach(it => {
          if (it.status !== 'PROCESSED') {
            const cat = svcCatById[it.id] || it.category;
            if (catLabels[cat]) pendingServices[catLabels[cat]] += (Number(it.qty) || 1);
          }
        });
      }

      const requiredAfter = shoes.length > 0
        ? shoes.reduce((acc, s) => acc + Math.max((s.images || []).length, 1), 0)
        : Math.max(beforeImgs.length, 1);
      const enoughAfter = afterImgs.length >= requiredAfter && requiredAfter > 0;
      const svcText = items.map(i => `${i.name} (x${i.qty})`).join(', ');
      const totalAmt = (Number(o.total) || 0) + (Number(o.extra_fee_val) || 0);

      if ((o.status === 'RECEIVED' || o.status === 'PROCESSING') && diffDays >= overdueThreshold) {
        overdueOrders.push({
          id: o.id, customer: o.customer_name, phone: o.customer_phone,
          days_old: diffDays, status: o.status, services: svcText,
          delay_note: o.delay_note || "Chưa có ghi chú trễ"
        });
      }
      if (o.status === 'PROCESSED') {
        processedWaiting.push({
          id: o.id, customer: o.customer_name, phone: o.customer_phone,
          days_old: diffDays, total_vnd: totalAmt,
          after_photos: enoughAfter ? "Đủ ảnh" : `Thiếu (${afterImgs.length}/${requiredAfter})`
        });
        if (!enoughAfter) {
          missingAfterPhotos.push({ id: o.id, customer: o.customer_name, photos: `${afterImgs.length}/${requiredAfter}` });
        }
      }
      if ((o.status === 'RECEIVED' || o.status === 'PROCESSING') && ((o.customer_note && o.customer_note.trim()) || o.extra_fee_val)) {
        specialNotesOrExtra.push({
          id: o.id, customer: o.customer_name, note: o.customer_note || "",
          extra_fee_vnd: Number(o.extra_fee_val) || 0, extra_reason: o.extra_fee_reason || ""
        });
      }
    });

    return {
      today: vnDate.todayStr,
      active_order_counts: counts,
      pending_services_count: pendingServices,
      overdue_total: overdueOrders.length,
      overdue_orders: overdueOrders.slice(0, 30),
      processed_waiting_total: processedWaiting.length,
      processed_waiting_orders: processedWaiting.slice(0, 25),
      missing_after_photos_total: missingAfterPhotos.length,
      missing_after_photos: missingAfterPhotos.slice(0, 25),
      special_notes_or_extra_total: specialNotesOrExtra.length,
      special_notes_or_extra: specialNotesOrExtra.slice(0, 20)
    };
  }

  if (name === "search_orders") {
    const q = (args.query || "").trim();
    const status = (args.status || "").trim().toUpperCase();
    const start = (args.start_date || "").trim();
    const end = (args.end_date || "").trim();
    const limit = Math.min(Math.max(Number(args.limit) || 15, 1), 40);

    let path = `orders?select=id,date,customer_name,customer_phone,customer_note,items,total,extra_fee_val,extra_fee_reason,status,payment_method,delay_note&order=date.desc&limit=${limit}`;
    if (q) {
      const cleanDigits = q.replace(/[\s\-\+]/g, '');
      const encQ = encodeURIComponent(`*${q}*`);
      const encClean = encodeURIComponent(`*${cleanDigits}*`);
      path += `&or=(id.ilike.${encQ},customer_name.ilike.${encQ},customer_phone.ilike.${encQ},customer_phone.ilike.${encClean})`;
    }
    if (status) path += `&status=eq.${encodeURIComponent(status)}`;
    if (start) path += `&date=gte.${encodeURIComponent(start + ' 00:00')}`;
    if (end) path += `&date=lte.${encodeURIComponent(end + ' 23:59:59')}`;

    const rows = await supaQuery(path, token);
    return {
      found: rows.length,
      orders: rows.map(o => {
        const { method, payDate } = parsePaymentMeta(o.payment_method);
        const items = parseJsonSafe(o.items);
        return {
          id: o.id, date: o.date, customer: o.customer_name, phone: o.customer_phone,
          status: o.status, payment_method: method, payment_date: payDate,
          total_vnd: (Number(o.total) || 0) + (Number(o.extra_fee_val) || 0),
          extra_fee_vnd: Number(o.extra_fee_val) || 0, extra_fee_reason: o.extra_fee_reason || "",
          customer_note: o.customer_note || "", delay_note: o.delay_note || "",
          items: items.map(i => `${i.name} (x${i.qty}) [${i.status || 'RECEIVED'}]`)
        };
      })
    };
  }

  if (name === "get_expenses") {
    if (!isManagerOrOwner) return { error: "Tài khoản Nhân viên không có quyền xem dữ liệu chi phí." };
    const start = (args.start_date || "").trim();
    const end = (args.end_date || "").trim();
    const kw = (args.keyword || "").trim();

    let path = `expenses?select=date,name,amount,cat&order=date.desc`;
    if (start) path += `&date=gte.${encodeURIComponent(start)}`;
    if (end) path += `&date=lte.${encodeURIComponent(end)}`;
    if (kw) path += `&name=ilike.${encodeURIComponent('*' + kw + '*')}`;

    const rows = await supaFetchAll(path, token, 2000);
    const total = rows.reduce((s, r) => s + (Number(r.amount) || 0), 0);
    return {
      count: rows.length,
      total_vnd: total,
      items: rows.slice(0, 30).map(r => ({
        date: r.date, name: r.name, amount_vnd: Number(r.amount) || 0,
        category: r.cat === 'SUPPLY' ? 'Vận hành/Vật tư' : 'Cố định'
      }))
    };
  }

  if (name === "get_top_customers") {
    if (!isManagerOrOwner) return { error: "Tài khoản Nhân viên không có quyền xem thống kê khách VIP." };
    const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 30);
    const rows = await supaFetchAll(`orders?select=customer_name,customer_phone,total,extra_fee_val,status`, token);
    const map = {};
    rows.forEach(o => {
      const phone = (o.customer_phone || '').trim();
      if (!/^\d+$/.test(phone.replace(/[\s\.\-\+]/g, ''))) return;
      if (!map[phone]) map[phone] = { name: o.customer_name, phone, order_count: 0, total_paid_vnd: 0 };
      map[phone].order_count++;
      if (o.status === 'PAID' || o.status === 'DELIVERED') {
        map[phone].total_paid_vnd += (Number(o.total) || 0) + (Number(o.extra_fee_val) || 0);
      }
    });
    return { top_customers: Object.values(map).sort((a, b) => b.total_paid_vnd - a.total_paid_vnd).slice(0, limit) };
  }

  if (name === "get_staff_attendance") {
    if (!isManagerOrOwner) return { error: "Tài khoản Nhân viên không có quyền xem chấm công chung." };
    const month = (args.month || vnDate.monthPrefix).trim();
    const staffFilter = (args.staff_name || "").trim().toLowerCase();
    const [users, timesheets, schedules] = await Promise.all([
      supaQuery(`users?select=username,name,role,work_type`, token),
      supaQuery(`timesheets?select=username,type,date&date=gte.${month}-01&date=lte.${month}-31`, token),
      supaQuery(`schedules?select=username,date,status&date=gte.${month}-01&date=lte.${month}-31`, token)
    ]);

    const summary = (users || [])
      .filter(u => u.role !== 'owner')
      .filter(u => !staffFilter || (u.name || '').toLowerCase().includes(staffFilter) || (u.username || '').toLowerCase().includes(staffFilter))
      .map(u => {
        const uTs = (timesheets || []).filter(t => t.username === u.username);
        const uSch = (schedules || []).filter(s => s.username === u.username);
        return {
          name: u.name, username: u.username, work_type: u.work_type || 'parttime',
          days_checked_in: [...new Set(uTs.filter(t => t.type === 'in').map(t => t.date))].length,
          days_checked_out: [...new Set(uTs.filter(t => t.type === 'out').map(t => t.date))].length,
          approved_schedule_days: uSch.filter(s => s.status === 'approved').length,
          pending_schedule_days: uSch.filter(s => s.status === 'pending').length
        };
      });

    return { month, staff_summary: summary };
  }

  return { error: `Không tìm thấy công cụ: ${name}` };
}

// =========================================================================
// 4. GỌI GEMINI API (CÓ FALLBACK MODEL)
// =========================================================================
async function callGeminiWithFallback(apiKey, payload) {
  const models = ["gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash"];
  let lastError = "";

  for (const model of models) {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      }
    );

    if (res.ok) {
      const data = await res.json();
      return { data, model };
    } else {
      lastError = await res.text();
      if (![429, 503, 404].includes(res.status)) break;
    }
  }
  throw new Error(`Gemini API lỗi: ${lastError.substring(0, 220)}`);
}

// =========================================================================
// 5. HANDLER CHÍNH CỦA VERCEL SERVERLESS FUNCTION
// =========================================================================
module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");

  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({ error: "Method Not Allowed" });

  try {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: "Chưa cấu hình biến môi trường GEMINI_API_KEY trên Vercel." });
    }

    const auth = await verifySupabaseAuth(req);
    if (!auth.ok) {
      return res.status(401).json({ error: "Unauthorized - Token không hợp lệ" });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body) : (req.body || {});
    const message = (body.message || "").trim();
    const history = Array.isArray(body.history) ? body.history : [];
    if (!message) return res.status(400).json({ error: "Thiếu nội dung câu hỏi" });

    // Xác minh vai trò thật trực tiếp từ Supabase
    let realRole = 'staff';
    let userName = auth.user?.email || 'Người dùng';
    try {
      const email = auth.user?.email || '';
      if (email) {
        const uRows = await supaQuery(`users?username=eq.${encodeURIComponent(email)}&select=role,name`, auth.token);
        if (Array.isArray(uRows) && uRows.length > 0) {
          realRole = uRows[0].role || 'staff';
          userName = uRows[0].name || userName;
        } else if (email === 'admin@tramgiaysach.com') {
          realRole = 'owner';
          userName = 'Chủ Cửa Hàng';
        }
      }
    } catch (e) {}

    const vnDate = getVietnamDateInfo();
    const roleLabel = realRole === 'owner' ? 'Chủ cửa hàng' : (realRole === 'manager' ? 'Quản lý' : 'Nhân viên');

    const systemPrompt = `Bạn là Trợ lý AI thông minh tích hợp trong hệ thống POS của tiệm spa giày "TRẠM GIÀY SẠCH" (vệ sinh, tẩy ố, dán đế, thay đế, repaint giày).
- Thời gian hiện tại (giờ Việt Nam): ${vnDate.timeStr}, hôm nay là ${vnDate.todayStr}, hôm qua là ${vnDate.yesterdayStr}, tháng hiện tại là ${vnDate.monthPrefix}.
- Người đang hỏi: ${userName} (Vai trò: ${roleLabel}).

NGUYÊN TẮC BẮT BUỘC:
1. Bất cứ khi nào người dùng hỏi về số liệu, đơn hàng, doanh số, doanh thu, chi phí, tồn đọng, ảnh After, khách hàng VIP hoặc chấm công: BẮT BUỘC gọi công cụ tương ứng để lấy dữ liệu thật từ Supabase. Không tự bịa số liệu.
2. Phân biệt rõ: "Doanh số" = tổng giá trị đơn nhận tạo trong kỳ; "Doanh thu thực thu" = tiền đã thu về (PAID/DELIVERED).
3. Nếu hỏi so sánh nhiều mốc thời gian, gọi công cụ cho từng mốc rồi đối chiếu rõ ràng.
4. Nếu câu hỏi là kiến thức ngoài dữ liệu app (kỹ thuật xử lý giày/ố nhựa/da lộn/boost/keo/repaint, soạn tin nhắn báo khách, marketing, kiến thức chung...): Trả lời trực tiếp thật thông minh, sâu sắc và thực tế.
5. Trình bày gọn gàng, dùng gạch đầu dòng và **in đậm** cho điểm quan trọng để dễ đọc trên điện thoại.`;

    const validHistory = history
      .filter(h => h && typeof h.text === "string" && h.text.trim() !== "")
      .slice(-6)
      .map(h => ({
        role: h.role === "assistant" ? "model" : "user",
        parts: [{ text: h.text }]
      }));

    const contents = [...validHistory, { role: "user", parts: [{ text: message }] }];

    let finalReply = "";
    let usedModel = "";
    const toolsUsed = [];

    for (let step = 0; step < 4; step++) {
      const payload = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents,
        tools: AI_TOOLS,
        generationConfig: { temperature: 0.4, maxOutputTokens: 1600 }
      };

      const { data, model } = await callGeminiWithFallback(apiKey, payload);
      usedModel = model;

      const modelContent = data?.candidates?.[0]?.content;
      const parts = modelContent?.parts || [];
      const functionCalls = parts.filter(p => p.functionCall);

      if (functionCalls.length > 0) {
        contents.push(modelContent);
        const toolResponseParts = await Promise.all(
          functionCalls.map(async (part) => {
            const fc = part.functionCall;
            toolsUsed.push(fc.name);
            let resultData;
            try {
              resultData = await executeAITool(fc.name, fc.args || {}, auth.token, realRole, vnDate);
            } catch (toolErr) {
              resultData = { error: toolErr.message };
            }
            return {
              functionResponse: {
                name: fc.name,
                response: { result: resultData }
              }
            };
          })
        );
        contents.push({ role: "user", parts: toolResponseParts });
        continue;
      }

      finalReply = parts.filter(p => p.text).map(p => p.text).join("\n").trim();
      break;
    }

    if (!finalReply) {
      finalReply = "Mình đã tra cứu dữ liệu nhưng chưa tổng hợp được câu trả lời. Bạn thử hỏi cụ thể hơn nhé!";
    }

    return res.status(200).json({ reply: finalReply, model: usedModel, toolsUsed });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
};
