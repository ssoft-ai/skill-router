'use strict';
const readline = require('node:readline');
const { fileURLToPath } = require('node:url');

const SUPPORTED_PROTOCOLS = ['2024-11-05', '2025-06-18'];
const LATEST_PROTOCOL = SUPPORTED_PROTOCOLS.at(-1);
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const PARSE_ERROR = -32700;

function createMcpServer({ name, version, instructions, tools, capabilities = {} }) {
  const byName = new Map(tools.map((tool) => [tool.definition.name, tool]));
  const pending = new Map();
  let send = () => {};
  let nextRequest = 1;
  let clientHasRoots = false;
  let roots = Promise.resolve([]);

  function request(method) {
    const id = `skill-router-${nextRequest++}`;
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      send({ jsonrpc: '2.0', id, method });
    });
  }

  function askForRoots() {
    if (!clientHasRoots) return;
    roots = request('roots/list').then((result) => pathsOf(result?.roots)).catch(() => []);
  }

  const notifications = {
    'notifications/initialized': askForRoots,
    'notifications/roots/list_changed': askForRoots,
  };

  const methods = {
    initialize: (params) => {
      clientHasRoots = Boolean(params?.capabilities?.roots);
      return {
        protocolVersion: SUPPORTED_PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : LATEST_PROTOCOL,
        capabilities: { tools: {}, ...capabilities },
        serverInfo: { name, version },
        ...(instructions !== undefined && { instructions }),
      };
    },
    ping: () => ({}),
    'tools/list': () => ({ tools: tools.map((tool) => tool.definition) }),
    'tools/call': (params) => {
      const tool = byName.get(params?.name);
      if (!tool) throw rpcError(INVALID_PARAMS, `unknown tool: ${params?.name}`);
      const session = { meta: params._meta ?? {}, roots: () => roots };
      try {
        const answer = tool.handler(params.arguments ?? {}, session);
        return answer instanceof Promise ? answer.then(textResult, errorResult) : textResult(answer);
      } catch (error) {
        return errorResult(error);
      }
    },
  };

  function settle(message) {
    const waiting = pending.get(message.id);
    if (!waiting) return;
    pending.delete(message.id);
    if (message.error) waiting.reject(message.error);
    else waiting.resolve(message.result);
  }

  function handle(message) {
    if (message === null || typeof message !== 'object' || Array.isArray(message)) {
      return errorResponse(null, rpcError(INVALID_REQUEST, 'invalid request'));
    }
    if (message.method === undefined && message.id !== undefined) return settle(message) ?? null;
    if (message.id === undefined) {
      if (Object.hasOwn(notifications, message.method)) notifications[message.method]();
      return null;
    }
    const method = Object.hasOwn(methods, message.method) ? methods[message.method] : undefined;
    if (!method) return errorResponse(message.id, rpcError(METHOD_NOT_FOUND, `unknown method: ${message.method}`));
    try {
      const result = method(message.params);
      return result instanceof Promise
        ? result.then((settled) => ({ jsonrpc: '2.0', id: message.id, result: settled }), (error) => errorResponse(message.id, error))
        : { jsonrpc: '2.0', id: message.id, result };
    } catch (error) {
      return errorResponse(message.id, error);
    }
  }

  return { handle, onSend: (fn) => { send = fn; } };
}

function pathsOf(listed) {
  return (Array.isArray(listed) ? listed : []).flatMap((entry) => {
    try {
      return [fileURLToPath(entry?.uri)];
    } catch {
      return [];
    }
  });
}

const textResult = (text) => ({ content: [{ type: 'text', text }] });
const errorResult = (error) => ({ content: [{ type: 'text', text: error.message }], isError: true });

function rpcError(code, message) {
  return Object.assign(new Error(message), { code });
}

function errorResponse(id, error) {
  return { jsonrpc: '2.0', id, error: { code: error.code ?? -32603, message: error.message } };
}

function serveStdio(server, input = process.stdin, output = process.stdout) {
  const write = (message) => { if (message) output.write(`${JSON.stringify(message)}\n`); };
  server.onSend(write);
  const lines = readline.createInterface({ input, crlfDelay: Infinity });
  lines.on('line', (line) => {
    if (line.trim() === '') return;
    let response;
    try {
      response = server.handle(JSON.parse(line));
    } catch {
      response = errorResponse(null, rpcError(PARSE_ERROR, 'parse error'));
    }
    if (response instanceof Promise) response.then(write);
    else write(response);
  });
}

module.exports = { createMcpServer, serveStdio };
