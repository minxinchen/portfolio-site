import test from 'node:test';
import assert from 'node:assert/strict';
import { decoder, frame } from '../scripts/cdp-websocket.mjs';

test('CDP client masks all length encodings and reads split server frames', () => {
  for (const n of [0, 125, 126, 65535, 65536]) {
    const text = 'x'.repeat(n);
    const wire = frame(text);
    assert.equal(wire[0], 0x81);
    const offset = n < 126 ? 2 : n <= 65535 ? 4 : 10;
    assert.equal(wire[1], 128 + (offset === 2 ? n : offset === 4 ? 126 : 127));
    assert.equal(wire.length, offset + 4 + n);
    const data = wire.subarray(offset + 4);
    for (let i = 0; i < n; i++) data[i] ^= wire[offset + i % 4];
    assert.equal(data.toString(), text);

    const header = wire.subarray(0, offset);
    header[1] &= 127;
    const received = [];
    const read = decoder(value => received.push(value), assert.fail);
    for (const byte of header) read(Buffer.of(byte));
    read(data.subarray(0, 10));
    read(data.subarray(10));
    assert.deepEqual(received, [text]);
  }
});

test('CDP decoder handles UTF-8 fragmentation, interleaved ping and coalesced messages', () => {
  const events = [];
  const read = decoder(value => events.push(value), (op, data) => events.push([op, data.toString()]));
  const bytes = Buffer.from('問');
  read(Buffer.of(1, 1, bytes[0], 137, 1, 65, 128, 2, bytes[1], bytes[2], 129, 1, 66));
  assert.deepEqual(events, [[9, 'A'], '問', 'B']);
  assert.throws(() => read(Buffer.of(128, 0)), /opcode/);
});
