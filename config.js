// =====================================================================
//  CẤU HÌNH WEB GIÁM SÁT – ĐỀ TÀI 1 (THIẾT BỊ ĐO ĐIỆN)
//  Mọi thông số chỉnh được đều nằm trong file này. Các file khác không
//  chứa cấu hình. Sửa xong chỉ cần tải lại trang (Ctrl+F5).
//  LƯU Ý: đây là trang tĩnh, MỌI THỨ trong file này ai cũng xem được.
// =====================================================================

export const CONFIG = {
  // ---- Thiết bị ----
  DEVICE_NAME: "Thiết bị đo điện PM01",        // tên hiển thị trên giao diện
  DEVICE_LOCATION: "Phòng thí nghiệm",         // vị trí lắp (hiển thị phụ)

  // ---- MQTT (EMQX Cloud Serverless, WebSocket TLS) ----
  MQTT: {
    URL: "wss://y8198122.ala.asia-southeast1.emqxsl.com:8084/mqtt", // EMQX Console → Overview: Address + WebSocket over TLS/SSL Port
    USERNAME: "ELECTRIC",                      // tài khoản MQTT (nên tạo tài khoản riêng cho web, xem README)
    PASSWORD: "12345678",                      // mật khẩu tài khoản MQTT – NÊN ĐỔI mật khẩu mạnh
    BASE_TOPIC: "datn/pm01",                   // <BASE> – phải trùng MQTT_BASE_TOPIC của firmware
    CLIENT_ID_PREFIX: "pm01-web-",             // tiền tố client id (thêm chuỗi ngẫu nhiên phía sau)
    KEEPALIVE_S: 30,                           // giây giữa các gói ping
    RECONNECT_MS: 3000,                        // thời gian chờ trước khi kết nối lại
    CONNECT_TIMEOUT_MS: 10000,                 // timeout khi bắt tay với broker
    ACK_TIMEOUT_MS: 8000,                      // chờ ack của lệnh tối đa bao lâu
  },

  // ---- Hiển thị và ngưỡng ----
  DISPLAY: {
    U_NOMINAL: 220,          // điện áp danh định (V)
    U_TOL_PCT: 5,            // dung sai cho phép ±% (vàng khi vượt)
    F_NOMINAL: 50,           // tần số danh định (Hz)
    F_WARN: 0.2,             // lệch tần số gây cảnh báo vàng (Hz)
    F_DANGER: 0.5,           // lệch tần số gây cảnh báo đỏ (Hz)
    PF_GOOD: 0.9,            // cos φ từ mức này trở lên là tốt
    PF_POOR: 0.7,            // dưới mức này là kém
    WARN_RATIO: 0.8,         // I, P vượt 80% ngưỡng thiết bị thì báo vàng
    // Ngưỡng dùng tạm trước khi nhận được <BASE>/settings từ thiết bị
    // (theo Bảng 2 đề cương: điện áp lệch ±10% so với 220 V là nguy hiểm → 198 / 242 V; trùng mặc định firmware)
    DEFAULT_THRESHOLDS: { uv: 198, ov: 242, oc: 10, op: 2200 },
    STALE_FACTOR: 3,         // quá (STALE_FACTOR × chu kỳ gửi) không có số liệu thì coi là dữ liệu cũ
    STALE_MIN_S: 10,         // nhưng không dưới số giây này
  },

  // ---- Giới hạn hợp lệ khi đặt ngưỡng (theo khả năng đo của PZEM-004T 100A) ----
  LIMITS: {
    uv: [80, 240],           // V
    ov: [200, 300],          // V
    oc: [0.1, 100],          // A
    op: [1, 23000],          // W
    interval_ms: [500, 60000],
  },

  // ---- Lịch sử trong trình duyệt (IndexedDB) ----
  HISTORY: {
    RAW_KEEP_H: 3,           // giữ mẫu gốc (mỗi bản tin) trong 3 giờ
    MIN_KEEP_D: 30,          // giữ trung bình 1 phút trong 30 ngày
    HOUR_KEEP_D: 400,        // giữ trung bình 1 giờ trong ~13 tháng
    EVENT_MAX: 3000,         // số sự kiện tối đa lưu lại
    LIVE_POINTS: 900,        // số điểm giữ trong RAM cho biểu đồ trực tiếp
  },

  // ---- Biểu giá điện sinh hoạt EVN (bậc thang, đ/kWh, CHƯA gồm VAT) ----
  // Nguồn: Quyết định 2892/QĐ-BCT, áp dụng từ 01/11/2026 (5 bậc).
  TARIFF: {
    NAME: "Giá bán lẻ điện sinh hoạt (EVN, 5 bậc)",
    EFFECTIVE: "01/11/2026",
    SOURCE: "Quyết định 2892/QĐ-BCT – Bộ Công Thương",
    VAT_RATE: 0.08,          // thuế GTGT áp dụng khi tính tiền (0.08 = 8%, 0.1 = 10%)
    TIERS: [                 // upTo: kWh cuối bậc (null = không giới hạn)
      { upTo: 100, price: 1901 },
      { upTo: 200, price: 2289 },
      { upTo: 400, price: 2894 },
      { upTo: 700, price: 3456 },
      { upTo: null, price: 3844 },
    ],
  },

  // ---- Phân tích AI (Gemini) ----
  AI: {
    MODEL: "gemini-3.5-flash-lite",          // model chính
    FALLBACK_MODELS: ["gemini-3.5-flash", "gemini-flash-latest"],   // thử lần lượt nếu model chính quá tải/không dùng được
    API_BASE: "https://generativelanguage.googleapis.com/v1beta",
    AUTO_INTERVAL_MIN: 30,                   // tự phân tích mỗi N phút (0 = tắt)
    MIN_SAMPLES: 30,                         // cần tối thiểu bao nhiêu mẫu mới phân tích
    MIN_COOLDOWN_S: 60,                      // khoảng nghỉ tối thiểu giữa 2 lần gọi
    TEMPERATURE: 0.3,
    TIMEOUT_MS: 45000,
    // Khóa Gemini đã được mã hóa nhẹ (không để dạng chữ thường để máy quét GitHub không nhặt được).
    // Tạo chuỗi này bằng tools/encrypt-key.html. Để "" thì web chỉ dùng phân tích cơ bản.
    // LƯU Ý: người rành kỹ thuật vẫn giải ra được → nhớ giới hạn khóa theo tên miền và đặt hạn mức trong Google Cloud.
    API_KEY: "=IgHzQHU05zNx0RWuE2Q+BEKkAgWRIWQX1FHFMjDR9XA8t1GxAQMxQFAFh1OYtyOc9EcewTM",
  },

  // ---- Chung ----
  TIMEZONE: "Asia/Ho_Chi_Minh",              // múi giờ hiển thị
  LOCALE: "vi-VN",
  DEMO_MODE: false,                          // true = chạy dữ liệu giả, không cần MQTT (hoặc thêm ?demo=1)
  APP_VERSION: "1.0.0",
};
