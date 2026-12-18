// Test only, loaded by the local test server: a pretend fingerprint reader so
// the app lock can be tried without the real Windows Hello. In the console:
//   localStorage.setItem('watchlog:devFakePasskey', 'yes')   // always says it's you
//   localStorage.setItem('watchlog:devFakePasskey', 'no')    // always cancels
(() => {
  if (!localStorage.getItem('watchlog:devFakePasskey')) return;
  const te = new TextEncoder();
  const rawId = new Uint8Array([7, 7, 7, 7, 1, 2, 3, 4]);
  const b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  window.fakePasskeyCalls = [];
  async function answer(type, challenge) {
    window.fakePasskeyCalls.push(type);
    if (localStorage.getItem('watchlog:devFakePasskey') !== 'yes') throw new DOMException('Cancelled', 'NotAllowedError');
    const client = te.encode(JSON.stringify({ type, challenge: b64(new Uint8Array(challenge)), origin: location.origin, crossOrigin: false }));
    const auth = new Uint8Array(37);
    auth.set(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(location.hostname))));
    auth[32] = 0x05;
    const response = { clientDataJSON: client.buffer, authenticatorData: auth.buffer, getAuthenticatorData: () => auth.buffer, getTransports: () => ['internal'] };
    return { type: 'public-key', id: b64(rawId), rawId: rawId.buffer, response };
  }
  if (!window.PublicKeyCredential) window.PublicKeyCredential = class {};
  PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable = async () => true;
  navigator.credentials.create = (o) => answer('webauthn.create', o.publicKey.challenge);
  navigator.credentials.get = (o) => answer('webauthn.get', o.publicKey.challenge);
})();
