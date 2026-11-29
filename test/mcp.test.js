'use strict';
const { test } = require('node:test');
const assert = require('node:assert');
const { createMcpServer } = require('../src/mcp');

const echo = {
  definition: { name: 'echo', description: 'Echoes', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } },
  handler: ({ text }) => {
    if (text === 'fail') throw new Error('asked to fail');
    return `echo: ${text}`;
  },
};
const server = createMcpServer({ name: 'test-server', version: '1.2.3', instructions: 'Use echo.', tools: [echo] });

test('answers initialize with the requested protocol version, the tools capability and the instructions', () => {
  const response = server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'c', version: '0' } } });
  assert.deepStrictEqual(response, {
    jsonrpc: '2.0',
    id: 1,
    result: {
      protocolVersion: '2025-06-18',
      capabilities: { tools: {} },
      serverInfo: { name: 'test-server', version: '1.2.3' },
      instructions: 'Use echo.',
    },
  });
});

test('offers its own latest protocol version for a version it does not support', () => {
  const offered = ['1999-01-01', '2025-03-26'].map((protocolVersion) => (
    server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion } }).result.protocolVersion));
  assert.deepStrictEqual(offered, ['2025-06-18', '2025-06-18']);
});

test('answers a message that is not a request object with Invalid Request', () => {
  assert.deepStrictEqual([null, [], 'text'].map((message) => server.handle(message).error.code), [-32600, -32600, -32600]);
});

test('answers no notification', () => {
  assert.strictEqual(server.handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null);
});

test('answers ping with an empty result', () => {
  assert.deepStrictEqual(server.handle({ jsonrpc: '2.0', id: 'p', method: 'ping' }), { jsonrpc: '2.0', id: 'p', result: {} });
});

test('lists the tool definitions', () => {
  assert.deepStrictEqual(server.handle({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).result, { tools: [echo.definition] });
});

test('returns the text a tool answers as its content', () => {
  const response = server.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'echo', arguments: { text: 'hi' } } });
  assert.deepStrictEqual(response.result, { content: [{ type: 'text', text: 'echo: hi' }] });
});

test('returns a failing tool as an error result carrying its message', () => {
  const response = server.handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'echo', arguments: { text: 'fail' } } });
  assert.deepStrictEqual(response.result, { content: [{ type: 'text', text: 'asked to fail' }], isError: true });
});

test('rejects an unknown tool and an unknown method with their JSON-RPC errors', () => {
  const tool = server.handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'nope', arguments: {} } });
  const method = server.handle({ jsonrpc: '2.0', id: 6, method: 'resources/list' });
  assert.deepStrictEqual([tool.error.code, method.error.code], [-32602, -32601]);
});

test('rejects a method named after an inherited property as unknown', () => {
  const codes = ['toString', 'constructor', '__proto__'].map((method) => server.handle({ jsonrpc: '2.0', id: 7, method }).error?.code);
  assert.deepStrictEqual(codes, [-32601, -32601, -32601]);
});

const os = require('node:os');
const path = require('node:path');
const { PassThrough } = require('node:stream');
const { pathToFileURL } = require('node:url');
const { serveStdio } = require('../src/mcp');

const sessionTool = {
  definition: { name: 'session', description: 'Shows the session', inputSchema: { type: 'object', properties: {} } },
  handler: async (_args, session) => JSON.stringify({ roots: await session.roots(), meta: session.meta }),
};
const initialize = (capabilities) => ({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities } });
const initialized = { jsonrpc: '2.0', method: 'notifications/initialized' };
const callSession = (meta) => ({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'session', arguments: {}, ...(meta && { _meta: meta }) } });
const sessionOf = async (response) => JSON.parse((await response).result.content[0].text);

function connected(capabilities) {
  const sent = [];
  const peer = createMcpServer({ name: 's', version: '0', tools: [sessionTool] });
  peer.onSend((message) => sent.push(message));
  peer.handle(initialize(capabilities));
  peer.handle(initialized);
  return { peer, sent };
}

const folder = (...names) => path.join(os.tmpdir(), ...names);
const rootsAnswer = (id, ...folders) => ({ jsonrpc: '2.0', id, result: { roots: folders.map((f) => ({ uri: pathToFileURL(f).href.replace('~', '%7E') })) } });

test('asks the client for its roots after initialization and hands them to a tool', async () => {
  const { peer, sent } = connected({ roots: { listChanged: true } });
  assert.strictEqual(sent[0].method, 'roots/list');
  peer.handle(rootsAnswer(sent[0].id, folder('a~1', 'b')));
  assert.deepStrictEqual((await sessionOf(peer.handle(callSession()))).roots, [folder('a~1', 'b')]);
});

test('sends no roots request to a client without the roots capability', async () => {
  const { peer, sent } = connected({});
  assert.deepStrictEqual([sent, (await sessionOf(peer.handle(callSession()))).roots], [[], []]);
});

test('answers a tool call that arrives before the roots answer once it comes', async () => {
  const { peer, sent } = connected({ roots: {} });
  const pending = peer.handle(callSession());
  peer.handle(rootsAnswer(sent[0].id, folder('early')));
  assert.deepStrictEqual((await sessionOf(pending)).roots, [folder('early')]);
});

test('asks for the roots again when the client says they changed', async () => {
  const { peer, sent } = connected({ roots: { listChanged: true } });
  peer.handle(rootsAnswer(sent[0].id, folder('first')));
  peer.handle({ jsonrpc: '2.0', method: 'notifications/roots/list_changed' });
  peer.handle(rootsAnswer(sent[1].id, folder('second')));
  assert.deepStrictEqual((await sessionOf(peer.handle(callSession()))).roots, [folder('second')]);
});

test('treats a roots request the client refuses as no roots', async () => {
  const { peer, sent } = connected({ roots: {} });
  peer.handle({ jsonrpc: '2.0', id: sent[0].id, error: { code: -32601, message: 'no' } });
  assert.deepStrictEqual((await sessionOf(peer.handle(callSession()))).roots, []);
});

test('passes the call metadata to the tool', async () => {
  const { peer } = connected({});
  assert.deepStrictEqual((await sessionOf(peer.handle(callSession({ foo: 1 })))).meta, { foo: 1 });
});

test('advertises the capabilities it is given beside its tools', () => {
  const peer = createMcpServer({ name: 's', version: '0', tools: [], capabilities: { experimental: { x: {} } } });
  assert.deepStrictEqual(peer.handle(initialize({})).result.capabilities, { tools: {}, experimental: { x: {} } });
});

test('writes the requests it sends and the answers it settles later on its output', async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  const lines = [];
  output.on('data', (chunk) => lines.push(...String(chunk).split('\n').filter(Boolean).map((line) => JSON.parse(line))));
  serveStdio(createMcpServer({ name: 's', version: '0', tools: [sessionTool] }), input, output);
  input.write(`${JSON.stringify(initialize({ roots: {} }))}\n${JSON.stringify(initialized)}\n${JSON.stringify(callSession())}\n`);
  await new Promise((resolve) => setImmediate(resolve));
  const request = lines.find((line) => line.method === 'roots/list');
  input.write(`${JSON.stringify(rootsAnswer(request.id, folder('io')))}\n`);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const answer = lines.find((line) => line.id === 9);
  assert.deepStrictEqual(JSON.parse(answer.result.content[0].text).roots, [folder('io')]);
});

test('takes a malformed roots answer as no roots and keeps serving', async () => {
  for (const result of [{ roots: [null] }, null, { roots: 'x' }]) {
    const { peer, sent } = connected({ roots: {} });
    peer.handle({ jsonrpc: '2.0', id: sent[0].id, result });
    assert.deepStrictEqual((await sessionOf(peer.handle(callSession()))).roots, []);
  }
});
