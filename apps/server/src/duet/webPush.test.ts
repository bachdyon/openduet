// oxlint-disable effecttsgo/node-builtin-import -- plays the browser's side of RFC 8291 to decrypt what the server sends
import * as NodeCrypto from "node:crypto";

import { describe, expect, it } from "vite-plus/test";

import { buildPushRequest, generateVapidKeys } from "./webPush.ts";

const hkdf = (salt: Uint8Array, ikm: Uint8Array, info: string | Buffer, length: number) =>
  Buffer.from(NodeCrypto.hkdfSync("sha256", ikm, salt, info, length));

function decrypt(body: Buffer, receiver: NodeCrypto.ECDH, auth: Buffer) {
  const salt = body.subarray(0, 16);
  const idLength = body[20]!;
  const serverPublic = body.subarray(21, 21 + idLength);
  const ciphertext = body.subarray(21 + idLength);
  const shared = receiver.computeSecret(serverPublic);
  const ikm = hkdf(
    auth,
    shared,
    Buffer.concat([Buffer.from("WebPush: info\0"), receiver.getPublicKey(), serverPublic]),
    32,
  );
  const cek = hkdf(salt, ikm, "Content-Encoding: aes128gcm\0", 16);
  const nonce = hkdf(salt, ikm, "Content-Encoding: nonce\0", 12);
  const decipher = NodeCrypto.createDecipheriv("aes-128-gcm", cek, nonce);
  decipher.setAuthTag(ciphertext.subarray(-16));
  return Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()]);
}

describe("webPush", () => {
  it("decrypts the RFC 8291 appendix A message, so the browser side here follows the spec", () => {
    const receiver = NodeCrypto.createECDH("prime256v1");
    receiver.setPrivateKey(Buffer.from("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94", "base64url"));
    const body = Buffer.from(
      "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN",
      "base64url",
    );
    const plain = decrypt(body, receiver, Buffer.from("BTBZMqHH6r4Tts7J_aSIgg", "base64url"));
    expect(plain.subarray(0, -1).toString("utf8")).toBe(
      "When I grow up, I want to be a watermelon",
    );
  });

  it("encrypts a payload the subscriber can decrypt and signs a VAPID token for the endpoint", () => {
    const browser = NodeCrypto.createECDH("prime256v1");
    browser.generateKeys();
    const auth = NodeCrypto.randomBytes(16);
    const keys = generateVapidKeys();
    const request = buildPushRequest({
      subscription: {
        endpoint: "https://push.example.com/send/abc",
        keys: {
          p256dh: browser.getPublicKey().toString("base64url"),
          auth: auth.toString("base64url"),
        },
      },
      payload: { title: "Xong", body: "Phiên phụ đã xong" },
      keys,
      subject: "mailto:openduet@localhost",
      nowSeconds: 1_000,
    });

    const plain = decrypt(request.body, browser, auth);
    expect(plain.at(-1)).toBe(2);
    expect(JSON.parse(plain.subarray(0, -1).toString("utf8"))).toEqual({
      title: "Xong",
      body: "Phiên phụ đã xong",
    });

    const match = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(request.headers.Authorization);
    expect(match).not.toBeNull();
    const [, header, claims, signature, k] = match!;
    expect(k).toBe(keys.publicKey);
    expect(JSON.parse(Buffer.from(claims!, "base64url").toString())).toMatchObject({
      aud: "https://push.example.com",
      exp: 1_000 + 12 * 60 * 60,
    });
    const verifier = NodeCrypto.createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: Buffer.from(keys.publicKey, "base64url").subarray(1, 33).toString("base64url"),
        y: Buffer.from(keys.publicKey, "base64url").subarray(33).toString("base64url"),
      },
      format: "jwk",
    });
    expect(
      NodeCrypto.verify(
        "sha256",
        Buffer.from(`${header}.${claims}`),
        { key: verifier, dsaEncoding: "ieee-p1363" },
        Buffer.from(signature!, "base64url"),
      ),
    ).toBe(true);
  });
});
