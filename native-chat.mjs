import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { getAccount, gateway } from './workbuddy-auth.mjs';

export function requestBody(input) {
  const messages = input.messages.map(m => m.role === 'developer' ? {...m, role:'system'} : m);
  const body = {...input, messages, stream:true};
  const choice = body.tool_choice;
  if (choice === 'none' || choice?.type === 'none') {
    delete body.tools;
    delete body.functions;
    delete body.tool_choice;
  } else if (choice && typeof choice === 'object') {
    body.tool_choice = choice.type === 'function' ? choice.function?.name : choice.type;
  }
  return body;
}

export async function requestChat(input, signal) {
  const body = JSON.stringify(requestBody(input));
  let account = await getAccount();
  const send = () => fetch(gateway + '/v2/chat/completions', {
    method:'POST', redirect:'error', signal, body,
    headers:{Authorization:'Bearer ' + account.accessToken, 'Content-Type':'application/json',
      Accept:'text/event-stream', 'X-Product':'SaaS', 'X-Domain':account.domain,
      ...(account.uid ? {'X-User-Id':account.uid} : {'X-No-User-Id':'1'}),
      ...(account.enterpriseId ? {'X-Enterprise-Id':account.enterpriseId} : {'X-No-Enterprise-Id':'1'})},
  });
  let response = await send();
  if (response.status === 401 && account.refreshToken) {
    await response.body?.cancel();
    account = await getAccount(account.accessToken);
    response = await send();
  }
  if (!response.ok || !response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
    const status = response.status;
    const details = await response.json().catch(() => null);
    const code = details?.code ?? details?.error?.code;
    const suffix = typeof code === 'number' ? '，业务码 ' + code : '';
    throw Error(status === 401 ? 'WorkBuddy 授权已失效，请在插件设置中重新登录。' :
      'WorkBuddy 未返回聊天流（HTTP ' + status + suffix + '）。');
  }
  return response;
}

export async function collectCompletion(response, model) {
  const result = {id:'chatcmpl-' + randomUUID(), object:'chat.completion', created:Math.floor(Date.now()/1000), model, choices:[]};
  const choices = new Map();
  const source = Readable.fromWeb(response.body);
  const lines = createInterface({input:source, crlfDelay:Infinity});
  try {
    for await (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') break;
      if (!data) continue;
      const frame = JSON.parse(data);
      if (frame.error) throw Error('WorkBuddy 聊天流返回错误。');
      for (const k of ['id','created','model','usage']) if (frame[k] != null) result[k] = frame[k];
      for (const part of frame.choices ?? []) {
        let choice = choices.get(part.index);
        if (!choice) {
          choice = {index:part.index, message:{role:'assistant',content:null}, finish_reason:null};
          choices.set(part.index, choice);
        }
        const delta = part.delta ?? {};
        for (const key of ['content','reasoning_content','refusal']) {
          if (typeof delta[key] === 'string') choice.message[key] = (choice.message[key] ?? '') + delta[key];
        }
        for (const fragment of delta.tool_calls ?? []) {
          const calls = choice.message.tool_calls ??= [];
          const index = fragment.index;
          if (!Number.isSafeInteger(index) || index < 0 || index > 1024) throw Error('WorkBuddy 工具调用序号无效。');
          const call = calls[index] ??= {id:'',type:'function',function:{name:'',arguments:''}};
          if (fragment.id) call.id = fragment.id;
          if (fragment.function?.name) call.function.name += fragment.function.name;
          if (fragment.function?.arguments) call.function.arguments += fragment.function.arguments;
        }
        if (part.finish_reason) choice.finish_reason = part.finish_reason;
      }
    }
  } finally { lines.close(); source.destroy(); }
  result.choices = [...choices.values()].sort((a,b) => a.index - b.index);
  if (!result.choices.length || result.choices.some(c => !c.finish_reason)) throw Error('WorkBuddy 聊天流提前结束。');
  return result;
}
