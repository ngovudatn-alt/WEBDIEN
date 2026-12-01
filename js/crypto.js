// Mã hóa/giải mã khóa API bằng Web Crypto: PBKDF2-SHA256 → AES-GCM 256 bit.
// Bản mã có dạng: { v:1, kdf:"PBKDF2-SHA256", iter, salt, iv, ct } (base64).
// tools/encrypt-key.html chứa bản sao y hệt thuật toán này (chạy được khi mở file trực tiếp).

export const DEFAULT_ITER = 310000; // ≥ 200.000 vòng theo yêu cầu

const te = new TextEncoder();
const td = new TextDecoder();
const subtle = () => {
  const s = globalThis.crypto?.subtle;
  if (!s) throw new Error("Trình duyệt không hỗ trợ Web Crypto (cần HTTPS hoặc localhost).");
  return s;
};

export const b64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
};
export const unb64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));

async function deriveKey(password, salt, iter) {
  const base = await subtle().importKey("raw", te.encode(password), "PBKDF2", false, ["deriveKey"]);
  return subtle().deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt, iterations: iter },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Mã hóa chuỗi bí mật bằng mật khẩu */
export async function encryptSecret(plain, password, iter = DEFAULT_ITER) {
  if (!plain || !password) throw new Error("Thiếu khóa hoặc mật khẩu");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt, iter);
  const ct = await subtle().encrypt({ name: "AES-GCM", iv }, key, te.encode(plain));
  return { v: 1, kdf: "PBKDF2-SHA256", iter, salt: b64(salt), iv: b64(iv), ct: b64(ct) };
}

/** Giải mã; sai mật khẩu → ném lỗi "Sai mật khẩu" */
export async function decryptSecret(blob, password) {
  if (!blob || blob.v !== 1) throw new Error("Bản mã không hợp lệ");
  const key = await deriveKey(password, unb64(blob.salt), blob.iter || DEFAULT_ITER);
  try {
    const pt = await subtle().decrypt({ name: "AES-GCM", iv: unb64(blob.iv) }, key, unb64(blob.ct));
    return td.decode(pt);
  } catch {
    throw new Error("Sai mật khẩu");
  }
}
