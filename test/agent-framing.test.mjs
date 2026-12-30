import assert from 'node:assert/strict';
import { Readable, Writable } from 'node:stream';
import { test } from 'node:test';
import { serveReview } from '../lib/agent-mcp.mjs';

const MiB = 1024 * 1024;
const frame = (id, method = 'ping', text = '') =>
  Buffer.from(JSON.stringify({ jsonrpc: '2.0', id, method, params: { text } }) + '\n');
const pong = id => ({ jsonrpc: '2.0', id, result: {} });

async function exchange(chunks, handler = ({ id }) => pong(id)) {
  const dispatched = [], output = [];
  const sink = new Writable({
    write(chunk, encoding, done) {
      output.push(chunk);
      done();
    },
  });
  await serveReview(request => {
    dispatched.push(request.id);
    return handler(request);
  }, Readable.from(chunks), sink);
  const wire = Buffer.concat(output).toString('utf8');
  assert.ok(wire.endsWith('\n'));
  const replies = wire.slice(0, -1).split('\n').map(line => JSON.parse(line));
  return { dispatched, replies };
}

test('discard one oversized request across chunks and decode the next ping across a UTF-8 boundary', async () => {
  const large = frame('discard', 'review', 'é'.repeat(MiB / 2));
  assert.ok(large.byteLength - 1 > MiB && large.toString('utf8').length < MiB);
  const next = frame('ping-🌱');
  const split = next.indexOf('🌱') + 2;
  const { dispatched, replies } = await exchange([
    large.subarray(0, MiB - 1), large.subarray(MiB - 1, MiB + 1), large.subarray(MiB + 1, MiB + 5),
    Buffer.concat([large.subarray(MiB + 5), next.subarray(0, split)]), next.subarray(split),
  ]);
  assert.deepEqual(dispatched, ['ping-🌱']);
  assert.equal(replies.length, 2);
  assert.equal(replies[0].jsonrpc, '2.0');
  assert.equal(replies[0].id, null);
  assert.equal(replies[0].error.code, -32600);
  assert.deepEqual(replies[1], pong('ping-🌱'));
});

test('accept exactly 1 MiB before the newline and recover from a one-byte overflow in the same chunk', async () => {
  const room = MiB - (frame(1).length - 1);
  const exact = frame(1, 'ping', 'x'.repeat(room));
  const extra = frame(2, 'ping', 'x'.repeat(room + 1));
  const { dispatched, replies } = await exchange([Buffer.concat([exact, extra, frame(3)])]);
  assert.deepEqual(dispatched, [1, 3]);
  assert.equal(replies.length, 3);
  assert.deepEqual(replies[0], pong(1));
  assert.equal(replies[1].id, null);
  assert.equal(replies[1].error.code, -32600);
  assert.deepEqual(replies[2], pong(3));
});

test('an oversized encoded response keeps its request ID and does not interrupt the next ping', async () => {
  // Each separator grows from three bytes to six when escaped for line readers.
  const huge = { jsonrpc: '2.0', id: 'wide', result: { text: '\u2028\u2029'.repeat(180_000) } };
  assert.ok(Buffer.byteLength(JSON.stringify(huge)) < 2 * MiB);
  const { dispatched, replies } = await exchange([Buffer.concat([frame('wide', 'review'), frame(7)])],
    ({ id }) => id === huge.id ? huge : pong(id));
  assert.deepEqual(dispatched, ['wide', 7]);
  assert.equal(replies.length, 2);
  assert.equal(replies[0].jsonrpc, '2.0');
  assert.equal(replies[0].id, 'wide');
  assert.equal(replies[0].error.code, -32603);
  assert.ok(!Object.hasOwn(replies[0], 'result'));
  assert.deepEqual(replies[1], pong(7));
});
