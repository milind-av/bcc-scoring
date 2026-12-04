// Generates the server's Web Push signing key (VAPID, P-256) as a JWK on stdout, for piping straight into
// the Worker secret without it ever being displayed:
//   node scripts/vapid-keys.mjs | (cd backend/worker && npx wrangler@4 secret put VAPID_JWK)
// Replacing the key later turns off notifications on every device until each turns them on again.
const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const { x, y, d } = await crypto.subtle.exportKey('jwk', pair.privateKey);
process.stdout.write(JSON.stringify({ kty: 'EC', crv: 'P-256', x, y, d }));
