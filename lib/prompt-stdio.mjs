// 연결마다 세션과 루트를 고정한다. 사용자 프롬프트와 문서 본문은 입력으로 받지 않는다.
import path from 'node:path';
import { createInterface } from 'node:readline';
import { host,nativeAvailable } from './native.mjs';

export async function servePrompt(name, backup) {
  const tool = {
    name: 'siloroot_turn',
    description: 'Codex hook only. Do not call.',
    inputSchema: {
      type: 'object',
      properties: { cwd: { type: 'string' }, session_id: { type: 'string' }, turn_id: { type: 'string' } },
      required: ['cwd', 'session_id', 'turn_id'], additionalProperties: false,
    },
  };
  let bound;
  function authorized(input, threadId, safeSession) {
    if (!safeSession(threadId) || threadId !== input?.session_id || !safeSession(input.turn_id)) return false;
    if (typeof input.cwd !== 'string' || !path.isAbsolute(input.cwd) || input.cwd.includes('\0')) return false;
    const root = path.resolve(input.cwd);
    bound ??= { threadId, root };
    return bound.threadId === threadId && bound.root === root;
  }

  function write(message) {
    return new Promise((resolve, reject) => {
      process.stdout.write(JSON.stringify(message) + '\n', error => error ? reject(error) : resolve());
    });
  }

  async function respond({ method, id, params }) {
    if (id == null) return;
    const result = value => write({ jsonrpc: '2.0', id, result: value });
    const fail = (code, message) => write({ jsonrpc: '2.0', id, error: { code, message } });
    const native=nativeAvailable();
    if(native) {
      const arg=params?.arguments;
      const string=v=>typeof v==='string'?v:undefined;
      const binding=string(arg?.cwd) && path.isAbsolute(arg.cwd) && string(arg.session_id)
        ? {root:path.resolve(arg.cwd),session:arg.session_id} : undefined;
      const route=host('rpc',{server:'prompt',method:string(method)??'',tool:string(params?.name),
        thread:string(params?._meta?.threadId),turn:string(arg?.turn_id),binding,
        bound:bound && {root:bound.root,session:bound.threadId}});
      if(route==='denied') return fail(-32602,'Invalid session or workspace');
      if(route==='turn') bound??={root:binding.root,threadId:binding.session};
      method=route==='turn'?'tools/call':route;
    }
    if (method === 'initialize') {
      return result({
        protocolVersion: params.protocolVersion, capabilities: { tools: {} },
        serverInfo: { name, version: '1.0.0' },
      });
    }
    if (method === 'ping') return result({});
    if (method === 'tools/list') return result({ tools: [tool] });
    if (method !== 'tools/call') return fail(-32601, 'Method not found');
    const input = params?.arguments;
    // 초기 연결과 도구 목록에는 파일·규칙 모듈이 필요 없다.
    const [{ safeSession }, { handleTrail }] = await Promise.all([
      import('./prompt-guard.mjs'), import('./trail-handler.mjs'),
    ]);
    if (params?.name !== tool.name || (!native && !authorized(input, params?._meta?.threadId, safeSession))) {
      return fail(-32602, 'Invalid session or workspace');
    }
    let sent = false;
    const publish = async value => {
      sent = true;
      await result({ content: [{ type: 'text', text: JSON.stringify(value) }] });
    };
    try {
      await handleTrail(input, { root: bound.root, backup, reset: true, compact: true, publish });
      if (!sent) await publish({});
    } catch {
      if (!sent) await fail(-32603, 'SiloRoot hook failed');
    }
  }

  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    try { await respond(JSON.parse(line)); }
    catch { await write({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Invalid request' } }); }
  }
}
