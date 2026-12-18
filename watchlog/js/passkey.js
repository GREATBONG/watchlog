// Passkeys for the app lock: the device's own unlock (Windows Hello, fingerprint,
// face or PIN) through the browser's WebAuthn feature.
//
// There's no server. The browser asks the device to check it's you, the device
// answers with a signed note, and we check that note here: it must answer the
// random question we just asked, come from this site, and say the device really
// checked you (not just that someone tapped). Your fingerprint or face never
// reaches Watchlog; the browser only tells us yes or no.

const te = new TextEncoder();
const td = new TextDecoder();

const USER_PRESENT = 0x01;
const USER_VERIFIED = 0x04;

export class LockCancelled extends Error {
  constructor() {
    super('Cancelled');
    this.name = 'LockCancelled';
  }
}

export function toB64url(bytes) {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromB64url(text) {
  const s = text.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '==='.slice((s.length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const random = (n) => crypto.getRandomValues(new Uint8Array(n));

const sameBytes = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * Check the device's answer. `clientDataJSON` and `authenticatorData` are the
 * raw bytes from the browser; `expect` holds what we asked.
 */
export async function checkAnswer({ clientDataJSON, authenticatorData }, expect) {
  let client;
  try {
    client = JSON.parse(td.decode(clientDataJSON));
  } catch {
    return false;
  }
  if (client.type !== expect.type) return false;
  if (client.origin !== expect.origin) return false;
  if (client.challenge !== toB64url(expect.challenge)) return false;
  if (!authenticatorData) return expect.type === 'webauthn.create'; // older browsers don't expose it when creating
  const data = new Uint8Array(authenticatorData);
  if (data.length < 37) return false;
  const rpHash = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(expect.rpId)));
  if (!sameBytes(data.slice(0, 32), rpHash)) return false;
  const flags = data[32];
  return Boolean(flags & USER_PRESENT) && Boolean(flags & USER_VERIFIED);
}

/** Is there a fingerprint, face, Windows Hello or screen lock the browser can use? */
export async function lockAvailable() {
  if (!window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials) return false;
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** What this device calls its unlock, for buttons and messages. */
export function unlockName() {
  const ua = navigator.userAgent;
  if (/Windows/.test(ua)) return 'Windows Hello';
  if (/iPhone|iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'Face ID or Touch ID';
  if (/Macintosh/.test(ua)) return 'Touch ID';
  if (/Android/.test(ua)) return 'your fingerprint or face';
  return 'your screen lock';
}

function cancelled(err) {
  return err?.name === 'NotAllowedError' || err?.name === 'AbortError';
}

/** Make this device's lock passkey. Returns what to remember to ask for it later. */
export async function createPasskey() {
  const challenge = random(32);
  let cred;
  try {
    cred = await navigator.credentials.create({
      publicKey: {
        rp: { name: 'Watchlog' },
        // No name or email: the passkey is just called "Watchlog lock".
        user: { id: random(16), name: 'Watchlog lock', displayName: 'Watchlog lock' },
        challenge,
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
        authenticatorSelection: {
          authenticatorAttachment: 'platform',
          userVerification: 'required',
          residentKey: 'discouraged',
          requireResidentKey: false,
        },
        hints: ['client-device'],
        attestation: 'none',
        timeout: 120_000,
      },
    });
  } catch (err) {
    if (cancelled(err)) throw new LockCancelled();
    throw err;
  }
  if (!cred) throw new LockCancelled();
  const ok = await checkAnswer(
    { clientDataJSON: cred.response.clientDataJSON, authenticatorData: cred.response.getAuthenticatorData?.() },
    { type: 'webauthn.create', challenge, origin: location.origin, rpId: location.hostname },
  );
  if (!ok) throw new Error("The device's answer didn't check out, so the lock wasn't turned on.");
  let transports = [];
  try { transports = cred.response.getTransports?.() || []; } catch { /* optional */ }
  return { id: toB64url(cred.rawId), transports };
}

/** Ask the device to check it's you. Resolves true, or throws LockCancelled. */
export async function verifyPasskey({ id, transports }) {
  const challenge = random(32);
  let cred;
  try {
    cred = await navigator.credentials.get({
      publicKey: {
        challenge,
        allowCredentials: [{ type: 'public-key', id: fromB64url(id), ...(transports?.length ? { transports } : {}) }],
        userVerification: 'required',
        hints: ['client-device'],
        timeout: 120_000,
      },
    });
  } catch (err) {
    if (cancelled(err)) throw new LockCancelled();
    throw err;
  }
  if (!cred || toB64url(cred.rawId) !== id) throw new LockCancelled();
  const ok = await checkAnswer(
    { clientDataJSON: cred.response.clientDataJSON, authenticatorData: cred.response.authenticatorData },
    { type: 'webauthn.get', challenge, origin: location.origin, rpId: location.hostname },
  );
  if (!ok) throw new LockCancelled();
  return true;
}
