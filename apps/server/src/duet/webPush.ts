// Web Push without a dependency: VAPID (RFC 8292) and aes128gcm payload encryption (RFC 8291).
// oxlint-disable-next-line effecttsgo/node-builtin-import -- needs ECDH, HKDF and AES-GCM, which effect/crypto does not offer
import * as NodeCrypto from "node:crypto";

export interface VapidKeys {
  /** Uncompressed P-256 public key, base64url (what the browser's applicationServerKey takes). */
  readonly publicKey: string;
  /** PKCS#8 private key, base64url. */
  readonly privateKey: string;
}

export interface PushSubscriptionJson {
  readonly endpoint: string;
  readonly keys: { readonly p256dh: string; readonly auth: string };
}

const b64u = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
const fromB64u = (text: string) => Buffer.from(text, "base64url");

export function generateVapidKeys(): VapidKeys {
  const { publicKey, privateKey } = NodeCrypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  return {
    publicKey: b64u(publicKey.export({ format: "der", type: "spki" }).subarray(-65)),
    privateKey: b64u(privateKey.export({ format: "der", type: "pkcs8" })),
  };
}

function vapidAuthorization(
  endpoint: string,
  keys: VapidKeys,
  subject: string,
  nowSeconds: number,
) {
  const header = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64u(
    Buffer.from(
      JSON.stringify({
        aud: new URL(endpoint).origin,
        exp: nowSeconds + 12 * 60 * 60,
        sub: subject,
      }),
    ),
  );
  const signingInput = `${header}.${claims}`;
  const key = NodeCrypto.createPrivateKey({
    key: fromB64u(keys.privateKey),
    format: "der",
    type: "pkcs8",
  });
  const signature = NodeCrypto.sign("sha256", Buffer.from(signingInput), {
    key,
    dsaEncoding: "ieee-p1363",
  });
  return `vapid t=${signingInput}.${b64u(signature)}, k=${keys.publicKey}`;
}

const hkdf = (salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, length: number) =>
  Buffer.from(NodeCrypto.hkdfSync("sha256", ikm, salt, info, length));

/** Encrypts one record with the aes128gcm content coding, as RFC 8291 section 4 lays out. */
export function encryptPayload(subscription: PushSubscriptionJson, plaintext: Uint8Array) {
  const clientPublic = fromB64u(subscription.keys.p256dh);
  const authSecret = fromB64u(subscription.keys.auth);
  const local = NodeCrypto.createECDH("prime256v1");
  local.generateKeys();
  const localPublic = local.getPublicKey();
  const shared = local.computeSecret(clientPublic);
  const ikm = hkdf(
    authSecret,
    shared,
    Buffer.concat([Buffer.from("WebPush: info\0"), clientPublic, localPublic]),
    32,
  );
  const salt = NodeCrypto.randomBytes(16);
  const cek = hkdf(salt, ikm, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
  const nonce = hkdf(salt, ikm, Buffer.from("Content-Encoding: nonce\0"), 12);
  const cipher = NodeCrypto.createCipheriv("aes-128-gcm", cek, nonce);
  // A single, final record: the 0x02 delimiter, no padding.
  const body = Buffer.concat([
    cipher.update(Buffer.concat([plaintext, Buffer.from([2])])),
    cipher.final(),
    cipher.getAuthTag(),
  ]);
  const recordSize = Buffer.alloc(4);
  recordSize.writeUInt32BE(4096);
  return Buffer.concat([salt, recordSize, Buffer.from([localPublic.length]), localPublic, body]);
}

/** The request to send one push. The caller performs it; 404/410 mean the subscription is gone. */
export function buildPushRequest(input: {
  readonly subscription: PushSubscriptionJson;
  readonly payload: unknown;
  readonly keys: VapidKeys;
  readonly subject: string;
  readonly nowSeconds: number;
  readonly ttlSeconds?: number;
  readonly urgency?: "very-low" | "low" | "normal" | "high";
}) {
  const body = encryptPayload(
    input.subscription,
    Buffer.from(JSON.stringify(input.payload), "utf8"),
  );
  return {
    url: input.subscription.endpoint,
    body,
    headers: {
      Authorization: vapidAuthorization(
        input.subscription.endpoint,
        input.keys,
        input.subject,
        input.nowSeconds,
      ),
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      TTL: String(input.ttlSeconds ?? 24 * 60 * 60),
      Urgency: input.urgency ?? "normal",
    },
  };
}
