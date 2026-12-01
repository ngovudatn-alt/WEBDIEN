// Gửi lệnh tới thiết bị và theo dõi phản hồi (ack) theo id, có timeout.
import { CONFIG } from "../config.js";
import { Emitter, shortId } from "./util.js";
import { store } from "./state.js";

export const CMD_TEXT = {
  reset_energy: "Đặt lại chỉ số điện năng", power: "Bật/tắt hệ thống", buzzer: "Bật/tắt còi", set_interval: "Đổi chu kỳ gửi",
  set_thresholds: "Đặt ngưỡng cảnh báo", restart: "Khởi động lại thiết bị", get_settings: "Tải lại cài đặt",
};

class Commands extends Emitter {
  list = [];           // lịch sử lệnh trong phiên: {id, cmd, body, status, msg, t, doneAt}
  #pending = new Map();

  constructor() {
    super();
    store.on("ack", (a) => this.#onAck(a));
  }

  /** Gửi lệnh; trả Promise resolve(ack) hoặc reject(Error) */
  send(cmd, params = {}) {
    const id = shortId();
    const body = { id, cmd, ...params };
    const item = { id, cmd, body, status: "sending", msg: "", t: Date.now() };
    this.list.unshift(item); this.list.length = Math.min(this.list.length, 30);
    this.emit("change", item);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        this.#finish(item, "timeout", "Không nhận được phản hồi sau " + CONFIG.MQTT.ACK_TIMEOUT_MS / 1000 + " giây");
        reject(new Error(item.msg));
      }, CONFIG.MQTT.ACK_TIMEOUT_MS);
      this.#pending.set(id, { item, resolve, reject, timer });
      store.transport.publishCmd(body).then(() => {
        if (item.status === "sending") { item.status = "sent"; this.emit("change", item); }
      }).catch((e) => {
        clearTimeout(timer); this.#pending.delete(id);
        this.#finish(item, "fail", e.message);
        reject(e);
      });
    });
  }

  /** Lệnh đang chờ cho một loại lệnh (để hiển thị trạng thái nút) */
  pendingOf(cmd) { return [...this.#pending.values()].some((p) => p.item.cmd === cmd); }

  #onAck(a) {
    const p = a && this.#pending.get(a.id);
    if (!p) return;
    clearTimeout(p.timer); this.#pending.delete(a.id);
    if (a.ok) { this.#finish(p.item, "ok", a.msg || ""); p.resolve(a); }
    else { this.#finish(p.item, "fail", a.msg || "Thiết bị từ chối lệnh"); p.reject(new Error(p.item.msg)); }
  }

  #finish(item, status, msg) { item.status = status; item.msg = msg; item.doneAt = Date.now(); this.emit("change", item); }
}

export const commands = new Commands();
