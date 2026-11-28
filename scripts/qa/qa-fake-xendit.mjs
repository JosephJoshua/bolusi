// QA-only fake of the four Xendit QR calls Bolusi makes. Test keys (xnd_development_*) only.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
const qrs = new Map();
const send = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};
http
  .createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const auth = Buffer.from(
        (req.headers.authorization ?? '').replace('Basic ', ''),
        'base64',
      ).toString();
      console.log(new Date().toISOString(), req.method, req.url, raw);
      if (!auth.startsWith('xnd_development_'))
        return send(res, 401, { error_code: 'INVALID_API_KEY' });
      const body = raw ? JSON.parse(raw) : {};
      if (req.method === 'POST' && req.url === '/callback_urls/qr_code')
        return send(res, 200, {
          callback_token: 'qa-callback-token',
          environment: 'TEST',
          url: body.url,
        });
      if (req.method === 'POST' && req.url === '/qr_codes') {
        if (body.amount < 1500) return send(res, 400, { error_code: 'API_VALIDATION_ERROR' });
        const id = 'qr_' + randomUUID();
        qrs.set(id, { amount: body.amount, payments: [] });
        return send(res, 201, {
          id,
          qr_string: '00020101021226QA-FAKE-QRIS-' + id + '-' + body.amount + '5802ID6304ABCD',
          amount: body.amount,
          status: 'ACTIVE',
        });
      }
      const m = req.url.match(/^\/qr_codes\/([^/]+)\/payments(\/simulate)?$/);
      if (m && qrs.has(decodeURIComponent(m[1]))) {
        const qr = qrs.get(decodeURIComponent(m[1]));
        if (m[2] && req.method === 'POST') {
          qr.payments.push({
            id: 'qrpy_' + randomUUID(),
            amount: body.amount ?? qr.amount,
            status: 'SUCCEEDED',
            created: new Date().toISOString(),
          });
          return send(res, 200, { status: 'SUCCEEDED' });
        }
        if (!m[2] && req.method === 'GET')
          return send(res, 200, { data: qr.payments, has_more: false });
      }
      send(res, 404, { error_code: 'DATA_NOT_FOUND' });
    });
  })
  .listen(3999, '127.0.0.1', () => console.log('fake xendit on 3999'));
