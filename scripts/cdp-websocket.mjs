import { request } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { TextDecoder } from 'node:util';

// Chrome's loopback endpoint uses uncompressed text messages. Clients must mask every frame.
export function frame(payload, opcode = 1) {
  const data = Buffer.from(payload);
  const n = data.length;
  const offset = n < 126 ? 2 : n <= 65535 ? 4 : 10;
  const header = Buffer.alloc(offset);
  header[0] = 0x80 | opcode;
  header[1] = 0x80 | (offset === 2 ? n : offset === 4 ? 126 : 127);
  if (offset === 4) header.writeUInt16BE(n, 2);
  if (offset === 10) header.writeBigUInt64BE(BigInt(n), 2);
  const mask = randomBytes(4);
  for (let i = 0; i < n; i++) data[i] ^= mask[i % 4];
  return Buffer.concat([header, mask, data]);
}

export function decoder(message, control) {
  let buffer = Buffer.alloc(0);
  let fragments;
  let size = 0;
  const limit = 32 * 1024 * 1024;
  return chunk => {
    buffer = Buffer.concat([buffer, chunk]);
    while (buffer.length >= 2) {
      const fin = buffer[0] & 128;
      const op = buffer[0] & 15;
      let n = buffer[1];
      if ((buffer[0] & 112) || n >= 128) throw Error('Invalid server frame');
      const offset = n === 127 ? 10 : n === 126 ? 4 : 2;
      if (buffer.length < offset) return;
      if (offset === 4) n = buffer.readUInt16BE(2);
      if (offset === 10) n = Number(buffer.readBigUInt64BE(2));
      if (n > limit) throw Error('Oversized frame');
      if (buffer.length < offset + n) return;
      const data = buffer.subarray(offset, offset + n);
      buffer = buffer.subarray(offset + n);
      if (op >= 8) {
        if (!fin || n > 125 || op > 10) throw Error('Invalid control frame');
        control(op, data);
        if (op === 8) return;
        continue;
      }
      if (op !== (fragments ? 0 : 1)) throw Error('Unexpected WebSocket opcode ' + op);
      if ((size += n) > limit) throw Error('Oversized message');
      (fragments ??= []).push(data);
      if (fin) {
        message(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(fragments)));
        fragments = undefined;
        size = 0;
      }
    }
  };
}

export function connect(endpoint, onEvent) {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString('base64');
    const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    const req = request(endpoint.replace(/^ws:/, 'http:'), { headers: {
      Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': 13, 'Sec-WebSocket-Key': key,
    }});
    req.on('error', reject);
    req.setTimeout(5000, () => req.destroy(Error('CDP handshake timeout')));
    req.on('response', res => {
      res.resume();
      reject(Error('CDP upgrade HTTP ' + res.statusCode));
    });
    req.on('upgrade', (res, socket, head) => {
      socket.setTimeout(0);
      if (res.statusCode !== 101 || res.headers['sec-websocket-accept'] !== accept
          || res.headers.upgrade?.toLowerCase() !== 'websocket') {
        socket.destroy();
        return reject(Error('Invalid CDP upgrade'));
      }
      let id = 0;
      const pending = new Map();
      function finish(key, error, result) {
        const call = pending.get(key);
        if (!call) return;
        clearTimeout(call.timer);
        pending.delete(key);
        if (error) call.reject(error);
        else call.resolve(result);
      }
      function fail(error) {
        socket.destroy();
        for (const key of pending.keys()) finish(key, error);
      }
      const decode = decoder(text => {
        const msg = JSON.parse(text);
        if (msg.id) finish(msg.id, msg.error && Error(msg.error.message), msg.result);
        else onEvent(msg);
      }, (op, data) => {
        if (op === 9) socket.write(frame(data, 10));
        if (op === 8) socket.end(frame(data, 8));
      });
      function receive(chunk) {
        try { decode(chunk); } catch (error) { fail(error); }
      }
      socket.on('error', fail).on('close', () => fail(Error('CDP closed'))).on('data', receive);
      receive(head);
      resolve({
        close: () => socket.destroy(),
        send(method, params = {}, sessionId) {
          return new Promise((resolve, reject) => {
            if (socket.destroyed) return reject(Error('CDP disconnected'));
            const key = ++id;
            const timer = setTimeout(() => finish(key, Error(method + ' timeout')), 15000);
            pending.set(key, { resolve, reject, timer });
            socket.write(frame(JSON.stringify({ id: key, method, params, sessionId })));
          });
        },
      });
    });
    req.end();
  });
}
