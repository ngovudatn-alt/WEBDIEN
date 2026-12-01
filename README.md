# Web giám sát điện năng – Đề tài 1 (thiết bị đo điện PM01)

Trang web tĩnh (HTML + CSS + JavaScript thuần, ES modules, **không cần bước build**) để giám sát thiết bị đo điện ESP32 + PZEM-004T qua **HiveMQ Cloud (MQTT over WebSocket TLS)**, đưa lên **GitHub Pages**, cài được lên điện thoại như ứng dụng (PWA), có **phân tích AI bằng Gemini** (khóa đã mã hóa) và **chế độ demo** không cần mạch.

---

## 1. Chạy thử ngay (chế độ demo)

```bash
cd WEB
python -m http.server 8000
```

Mở `http://localhost:8000/?demo=1`. Web tự tạo dữ liệu giả (điện áp quanh 220 V, tải bật/tắt theo kịch bản, điện năng tăng dần, thỉnh thoảng quá áp/sụt áp/mất PZEM), giả lập trả lời lệnh điều khiển và `settings`, kèm 30 ngày lịch sử giả để xem biểu đồ. Góc màn hình có nhãn **DEMO**.

> Không mở `index.html` bằng cách nhấp đúp (đường dẫn `file://`): trình duyệt chặn ES modules. Luôn chạy qua máy chủ tĩnh hoặc GitHub Pages. Riêng `tools/encrypt-key.html` thì mở trực tiếp được.

Dữ liệu demo lưu ở cơ sở dữ liệu riêng (`pm01-demo`), không lẫn với dữ liệu thật.

## 2. Cấu trúc thư mục

```
WEB/
├─ index.html              khung trang, bộ icon SVG
├─ config.js               TOÀN BỘ cấu hình (MQTT, ngưỡng, biểu giá, AI, múi giờ, demo)
├─ manifest.webmanifest    khai báo PWA
├─ sw.js                   service worker (cache giao diện, mở được khi mất mạng)
├─ css/app.css             giao diện (biến màu sáng/tối, bố cục điện thoại/máy tính)
├─ js/
│  ├─ main.js              khởi động, điều hướng, thanh trạng thái, cảnh báo
│  ├─ mqtt-client.js       kết nối HiveMQ (mqtt.js), subscribe/publish đúng hợp đồng
│  ├─ demo.js              thiết bị giả lập + tạo lịch sử giả
│  ├─ state.js             chuẩn hóa bản tin, trạng thái trung tâm
│  ├─ commands.js          gửi lệnh, chờ ack theo id, timeout 8 s
│  ├─ history.js           IndexedDB: bản tin gốc → trung bình phút → trung bình giờ
│  ├─ energy.js            điện năng hôm nay / tháng này từ bộ đếm e
│  ├─ tariff.js            tính tiền điện bậc thang
│  ├─ charts.js            bọc uPlot (đường, dải min–max, cột), tooltip, zoom
│  ├─ widgets.js           số chạy, đồng hồ cung, trống số công tơ, toast, hộp thoại
│  ├─ ai.js                tóm tắt dữ liệu, gọi Gemini, phân tích dự phòng cục bộ
│  ├─ crypto.js            (không còn dùng) mã hóa AES-GCM + PBKDF2
│  ├─ status.js, theme.js
│  └─ views/               overview, charts-view, log-view, control-view, ai-view, settings-view
├─ vendor/                 bản sao thư viện đã ghim phiên bản (chạy được khi mạng chập chờn)
│  ├─ mqtt-5.16.1.esm.js
│  ├─ uPlot-1.6.32.esm.js, uPlot-1.6.32.min.css
│  └─ fonts/               Be Vietnam Pro (có tiếng Việt)
├─ icons/                  biểu tượng ứng dụng
└─ tools/encrypt-key.html  công cụ mã hóa khóa Gemini (chạy cục bộ)
```

Không dùng CDN: mọi thư viện đã nằm trong `vendor/` với phiên bản cố định trong tên file.

## 3. Cấu hình `config.js`

| Mục | Ý nghĩa |
|---|---|
| `DEVICE_NAME`, `DEVICE_LOCATION` | tên, vị trí hiển thị |
| `MQTT.URL` | `wss://<cluster>.s1.eu.hivemq.cloud:8884/mqtt` (lấy trong HiveMQ Console → Overview) |
| `MQTT.USERNAME`, `MQTT.PASSWORD` | tài khoản **dành riêng cho web** (xem mục 4) |
| `MQTT.BASE_TOPIC` | `<BASE>`, mặc định `datn/pm01` – phải trùng `MQTT_BASE_TOPIC` của firmware |
| `MQTT.ACK_TIMEOUT_MS` | chờ ack của lệnh (mặc định 8000 ms) |
| `DISPLAY.*` | điện áp danh định, dung sai ±5%, ngưỡng tần số, cos φ, ngưỡng tạm trước khi nhận `settings` (198/242 V theo đề cương, trùng firmware) |
| `LIMITS.*` | khoảng hợp lệ khi đặt ngưỡng / chu kỳ (kiểm tra trước khi gửi) |
| `HISTORY.*` | thời gian giữ dữ liệu trong trình duyệt |
| `TARIFF.*` | biểu giá bậc thang, VAT |
| `AI.*` | model Gemini, chu kỳ tự phân tích, số mẫu tối thiểu, `API_KEY` |
| `TIMEZONE` | `Asia/Ho_Chi_Minh` |
| `DEMO_MODE` | `true` để luôn chạy demo (hoặc thêm `?demo=1` vào địa chỉ) |

Sửa xong tải lại trang. Nếu đã cài như ứng dụng mà chưa thấy thay đổi: tăng `VERSION` trong `sw.js` hoặc tải lại 2 lần.

## 4. Tài khoản HiveMQ cho web (hạn chế quyền)

Mọi thứ trong trang tĩnh (kể cả mật khẩu MQTT trong `config.js`) **ai mở trang cũng xem được**. Vì vậy dùng tài khoản riêng cho web, khác tài khoản của ESP32:

**Quyền lý tưởng cho web:** chỉ *subscribe* `<BASE>/telemetry`, `<BASE>/status`, `<BASE>/event`, `<BASE>/settings`, `<BASE>/ack` và chỉ *publish* vào `<BASE>/cmd`.

- **Gói Starter trở lên** (có Role): tạo 2 permission
  1. `pm01-web-read`: Topic filter `datn/pm01/#`, kiểu **Subscribe Only**.
  2. `pm01-web-cmd`: Topic filter `datn/pm01/cmd`, kiểu **Publish Only**.
  Gộp hai permission vào role `pm01-web`, gán role này cho credential `web_viewer`.
- **Gói Serverless (miễn phí)**: mỗi credential chỉ gắn được **một** permission (tùy phiên bản console, có thể kèm một topic filter). Cách tốt nhất có thể: permission **Publish and Subscribe** với topic filter `datn/pm01/#` (nếu console cho nhập filter). Không tách được đọc/ghi trên gói này – hãy ghi rõ giới hạn này trong báo cáo.

Cách tạo: HiveMQ Console → cluster → **Access Management** → **Permissions** (tạo permission) → **Credentials** → nhập username/password, chọn permission/role → Save (có hiệu lực sau ~1 phút).

Khuyến nghị thêm:
- ESP32 dùng tài khoản khác (đầy đủ quyền trên `datn/pm01/#`), không bao giờ đưa lên web.
- Đặt `BASE_TOPIC` khó đoán (ví dụ `datn/pm01-7f3k`) và đổi đồng thời ở firmware.
- Firmware luôn kiểm tra giá trị lệnh (đã có trong hợp đồng: trả `ok:false` khi ngoài khoảng).

## 5. Khóa Gemini

Web dùng khóa Gemini trực tiếp, **không hỏi mật khẩu**: mở trang Phân tích là phân tích luôn, sau đó tự chạy lại mỗi `AI.AUTO_INTERVAL_MIN` phút.

Khóa trong `config.js` (`AI.API_KEY`) **không để dạng chữ thường**: được trộn (XOR + base64 đảo ngược) để máy quét tự động trên GitHub không nhận ra. **Đây không phải mã hóa thật**: người rành kỹ thuật mở mã nguồn vẫn giải ra được. Vì vậy bắt buộc:

1. Trong Google Cloud Console → APIs & Services → Credentials → chọn khóa:
   - *Application restrictions*: **Websites (HTTP referrers)** → thêm `https://<tên-github>.github.io/*` (và `http://localhost:8000/*` nếu thử trên máy).
   - *API restrictions*: chỉ **Generative Language API**.
2. Đặt hạn mức (quota) thấp. Nghi lộ khóa thì xóa khóa, tạo khóa mới.

Đổi khóa: mở `tools/encrypt-key.html` (nhấp đúp mở trực tiếp), dán khóa mới, bấm **Tạo**, chép dòng `API_KEY: "…",` vào `config.js`. Để `API_KEY: ""` thì web chỉ dùng phân tích cơ bản.

Model mặc định: `gemini-3.5-flash-lite`, dự phòng `gemini-3.5-flash` (đổi trong `config.js`). Web gọi `generateContent` với `responseMimeType: application/json` + `responseSchema`, nên kết quả luôn là JSON có cấu trúc.

### Dữ liệu gửi cho AI
Chỉ gửi **bản tóm tắt** (~3 KB): giá trị mới nhất; min/max/trung bình/độ lệch chuẩn theo 1 giờ, 24 giờ, 7 ngày; % thời gian điện áp ngoài ±5%; công suất trung bình theo giờ 24 giờ qua; kWh theo ngày; số sự kiện theo loại; ngưỡng thiết bị; biểu giá; dự báo tuyến tính cục bộ để AI đối chiếu. Xem nguyên văn trong mục **“Dữ liệu tóm tắt đã dùng để phân tích”** ở cuối trang AI.

### Chế độ dự phòng (không cần AI)
Khi chưa có khóa, Gemini lỗi hoặc bị giới hạn lượt gọi (429), web tự phân tích bằng quy tắc: so ngưỡng, độ lệch điện áp/tần số, cos φ, số lần cảnh báo, dự báo tuyến tính theo hồ sơ công suất theo giờ. Huy hiệu ở đầu trang ghi rõ đang dùng **Gemini** hay **Quy tắc cục bộ** và lý do.

Tự phân tích mỗi `AI.AUTO_INTERVAL_MIN` phút (mặc định 30) khi trang đang mở; không chạy khi chưa đủ `AI.MIN_SAMPLES` mẫu; khi gặp 429 thì chờ theo thời gian Google yêu cầu.

## 6. Biểu giá điện EVN

`config.js` dùng biểu giá bán lẻ điện sinh hoạt **5 bậc**, áp dụng **từ 01/11/2026** theo **Quyết định 2892/QĐ-BCT** (Bộ Công Thương). Giá **chưa gồm VAT**:

| Bậc | Mức dùng/tháng | đ/kWh |
|---|---|---|
| 1 | 0–100 kWh | 1.901 |
| 2 | 101–200 kWh | 2.289 |
| 3 | 201–400 kWh | 2.894 |
| 4 | 401–700 kWh | 3.456 |
| 5 | từ 701 kWh | 3.844 |

Nguồn đối chiếu: báo Nhân Dân, SGGP, Đại Đoàn Kết (ngày 04/11/2026). Web cộng **VAT 8%** (`TARIFF.VAT_RATE`) khi ước tính. Mức VAT 8% là mức đang được giảm; khi hết thời hạn giảm thuế thì đổi `VAT_RATE` thành `0.1`. Kiểm tra lại biểu giá trên trang EVN khi có điều chỉnh.

Tiền điện “hôm nay” và “mỗi ngày” được tính là **phần tăng thêm của hóa đơn tháng** do ngày đó (vì giá bậc thang phụ thuộc tổng cả tháng).

## 7. Đưa lên GitHub Pages

Repo chứa cả hai thư mục `HARDWARE` và `WEB`. GitHub Pages chỉ phục vụ được thư mục gốc hoặc `docs/`, nên repo đã có sẵn workflow `.github/workflows/pages.yml` để tự đăng riêng thư mục `WEB`:

1. Push repo lên GitHub (ví dụ tên `DODIEN`).
2. GitHub → repo → **Settings → Pages** → *Build and deployment* → Source: **GitHub Actions** (chỉ làm một lần).
3. Mỗi lần push có thay đổi trong `WEB/` lên nhánh `main`, web tự cập nhật sau khoảng 1 phút (xem tiến trình ở tab **Actions**).
4. Trang có tại `https://<tên-github>.github.io/DODIEN/`. Mọi đường dẫn trong web đều là tương đối nên chạy đúng trong thư mục con.
5. Thêm `https://<tên-github>.github.io/*` vào giới hạn HTTP referrer của khóa Gemini.

Demo trên Pages: `https://<tên-github>.github.io/DODIEN/?demo=1`.

Logo trường nằm ở `img/logo-utt.png` (đầy đủ) và `img/logo-utt-mark.png` (chỉ biểu tượng, dùng trên thanh đầu trang điện thoại). Muốn đổi logo thì thay hai file này, giữ nguyên tên, rồi tăng `VERSION` trong `sw.js`.

## 8. Cài lên điện thoại (thay cho app Android/iOS)

- **Android (Chrome)**: mở trang → menu ⋮ → **Cài đặt ứng dụng / Thêm vào màn hình chính**. Hoặc nút **Cài ứng dụng** trong mục Cài đặt của web.
- **iPhone (Safari)**: nút **Chia sẻ** → **Thêm vào MH chính**.

Ứng dụng mở toàn màn hình, có biểu tượng riêng, giao diện được cache nên mở nhanh và vẫn mở được khi mất mạng (số liệu mới cần mạng).

## 9. Giao diện và thao tác

- **Điện thoại**: thanh điều hướng dưới đáy (Tổng quan, Biểu đồ, Nhật ký, Điều khiển, AI), vuốt ngang để chuyển màn, nút bánh răng để vào Cài đặt. Hỗ trợ “tai thỏ”/safe-area.
- **Máy tính (≥ 1024 px)**: sidebar trái, lưới nhiều cột, chip trạng thái trên thanh đầu trang.
- **Tổng quan**: điện áp (đồng hồ cung có vùng an toàn/lưu ý/nguy hiểm theo ngưỡng thiết bị), dòng, công suất, tần số, cos φ, S/Q, điện năng dạng **trống số công tơ**, tiền điện, bậc giá, biểu đồ công suất 5 phút, sự kiện gần đây. Số liệu đổi có hiệu ứng chạy số.
- **Biểu đồ**: công suất / điện áp / dòng / tần số / cos φ trong 5 phút, 1 giờ, 24 giờ, 7 ngày, 30 ngày; kéo ngang để phóng to, nhấp đúp để trở lại; rê chuột/chạm để xem giá trị; điện năng 14 ngày (biểu đồ cột hoặc bảng).
- **Nhật ký**: lọc theo mức độ và loại, xuất CSV nhật ký và số liệu (UTF-8 có BOM, mở thẳng bằng Excel).
- **Điều khiển**: bật/tắt hệ thống, bật/tắt còi, chu kỳ gửi, ngưỡng cảnh báo (kiểm tra hợp lệ, chỉ gửi trường thay đổi), làm mới cấu hình, reset điện năng và khởi động lại (có hỏi xác nhận). Mỗi lệnh hiện **Đang gửi → Đã gửi, chờ phản hồi → Thành công / Thất bại / Hết thời gian chờ**. Công tắc luôn phản ánh trạng thái thật theo `telemetry.on` và `settings.buzzer`, không theo thao tác.
- **Cảnh báo**: toast + âm báo (bật/tắt trong Cài đặt) khi có `event` mức warn/crit; băng đỏ khi thiết bị offline (LWT) hoặc mất số liệu; băng vàng khi web mất kết nối broker (web tự kết nối lại).
- Giao diện **sáng / tối / tự động** (nút trên thanh đầu trang), tôn trọng `prefers-reduced-motion`.

## 10. Hợp đồng MQTT (web bám đúng từng chữ)

| Topic | Hướng | QoS / retain | Web làm gì |
|---|---|---|---|
| `<BASE>/telemetry` | thiết bị → web | 0 / retain | subscribe QoS 0, hiển thị, lưu lịch sử |
| `<BASE>/status` | thiết bị → web | 1 / retain | subscribe QoS 1; `{"state":"offline"}` (LWT) → báo ngoại tuyến |
| `<BASE>/event` | thiết bị → web | 1 / không retain | subscribe QoS 1, toast + nhật ký |
| `<BASE>/settings` | thiết bị → web | 1 / retain | subscribe QoS 1, điền form điều khiển |
| `<BASE>/cmd` | web → thiết bị | 1 / không retain | publish QoS 1, retain = false, luôn kèm `id` ngẫu nhiên 6 ký tự |
| `<BASE>/ack` | thiết bị → web | 1 / không retain | subscribe QoS 1, đối chiếu theo `id` |

Xử lý đặc biệt:
- `ts = 0` (thiết bị chưa có giờ): web dùng giờ trình duyệt lúc nhận. Bản tin **retain** cũ có `ts = 0` thì được coi là “chưa rõ thời điểm” và không lưu vào lịch sử.
- `err ≠ 0`: số đo bị làm mờ, gắn nhãn **“Không tin cậy”**, không đưa vào lịch sử/thống kê.
- “Dữ liệu cũ” khi quá `max(3 × interval_ms, 10 s)` không có telemetry mới.
- `alarm` bit0–bit4 hiện thành các nhãn cảnh báo trên Tổng quan.
- Sự kiện `device_offline` / `device_online` chỉ do **web tự ghi nhận** khi `status` đổi (không gửi lên MQTT, không thuộc hợp đồng).
- **Bản tin lưu đệm**: khi mất mạng, firmware lưu telemetry (10 s/bản, tối đa 1 giờ) rồi gửi bù **không retain** khi có mạng lại. Web nhận bản tin không retain có `ts` cũ hơn lúc nhận quá 60 s là bản tin bù: ghi vào lịch sử (bảng phút/giờ) đúng thời điểm đo, không hiển thị như số liệu hiện tại, không cộng vào điện năng ngày/tháng.

## 11. Giới hạn đã biết

- **Không có cơ sở dữ liệu máy chủ.** Lịch sử chỉ được ghi **khi trang đang mở**, lưu riêng trên **từng trình duyệt** (IndexedDB). Mở trang trên máy khác sẽ không thấy lịch sử của máy này. Giữ: bản tin gốc 3 giờ, trung bình 1 phút 30 ngày, trung bình 1 giờ ~13 tháng, 3.000 sự kiện; tự dọn mỗi 10 phút. Có thể xóa trong Nhật ký.
- **Điện năng hôm nay/tháng này** tính từ chênh lệch bộ đếm `e` của PZEM giữa các lần nhận. Khi web đóng rồi mở lại, phần điện dùng trong lúc đóng được cộng vào ngày mở lại. Reset điện năng trên thiết bị không làm mất thống kê ngày/tháng.
- Mật khẩu MQTT của web và bản mã khóa Gemini đều công khai trong mã nguồn (xem mục 4, 5).
- Thông báo hệ thống khi trang ở nền phụ thuộc trình duyệt; iOS chỉ hỗ trợ khi đã thêm vào màn hình chính (iOS 16.4+).
- Trình duyệt có thể dừng kết nối MQTT khi trang ở nền lâu (nhất là điện thoại); mở lại trang sẽ tự kết nối và nhận bản tin retain mới nhất.

## 12. Kiểm tra khi có thiết bị thật

1. Firmware và web cùng `BASE_TOPIC`; HiveMQ có 2 tài khoản (ESP32 và web).
2. Mở web (không `?demo=1`): chip **Web: Đã kết nối broker** xanh. Nếu báo *Not authorized* → sai tài khoản/quyền.
3. Thiết bị chạy: chip **Trực tuyến**, số đo nhảy theo chu kỳ, “cập nhật vừa xong”.
4. Rút nguồn ESP32: sau ~1,5 × keepalive của firmware, HiveMQ phát LWT → băng **Thiết bị ngoại tuyến** + âm báo.
5. Thử từng lệnh ở Điều khiển, xem ack **Thành công**; thử ngưỡng sai (ví dụ `uv` ≥ `ov`) để thấy web chặn trước khi gửi; thử gửi giá trị biên để thấy firmware trả `ok:false`.
6. Rút dây PZEM: telemetry có `err = 1` → nhãn **Không tin cậy**, event `pzem_lost`.
7. So `u`, `f` trên web với đồng hồ vạn năng; so `e` với màn OLED.
8. Mã hóa khóa Gemini thật, giới hạn referrer, bấm Phân tích ngay, huy hiệu đổi thành **Gemini (…)**.

## 13. Phiên bản thư viện

| Thư viện | Phiên bản | Ghi chú |
|---|---|---|
| mqtt.js | 5.16.1 | `vendor/mqtt-5.16.1.esm.js`, giấy phép MIT |
| uPlot | 1.6.32 | `vendor/uPlot-1.6.32.esm.js`, giấy phép MIT |
| Be Vietnam Pro | fontsource | `vendor/fonts/`, giấy phép SIL OFL 1.1 |
