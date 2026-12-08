import test from 'node:test';
import assert from 'node:assert/strict';
import { collectCompletion, requestBody } from './native-chat.mjs';

test('preserves tool history, normalizes tool choice and never offers tools when disabled', () => {
  const messages = [{role:'developer', content:'Read.'}, {role:'tool', tool_call_id:'a', content:'42'}];
  const tools = [{type:'function',function:{name:'lookup'}}];
  const body = requestBody({model:'m', messages, tools, tool_choice:{type:'function',function:{name:'lookup'}}});
  assert.deepEqual(body.messages, [{role:'system',content:'Read.'},messages[1]]);
  assert.deepEqual(body.tools, tools);
  assert.equal(body.tool_choice,'lookup');
  assert.equal(body.stream,true);
  assert.equal(requestBody({...body,tool_choice:'none'}).tools,undefined);
});

test('collects interleaved native tool arguments and keeps literal tool text as content', async () => {
  const call = (index,id,name,args) => ({index,id,function:{name,arguments:args}});
  const frames = [
    {delta:{content:':lookup{}',tool_calls:[call(0,'a','lookup','{'),call(1,'b','lookup','{')]}},
    {delta:{tool_calls:[call(1,undefined,undefined,'"id":2}'),call(0,undefined,undefined,'"id":1}')]},finish_reason:'tool_calls'},
  ];
  const sse = frames.map(c=>'data: '+JSON.stringify({choices:[{index:0,...c}]})+'\r\n\r\n').join('')+'data: [DONE]\n\n';
  const result = await collectCompletion(new Response(sse), 'm');
  assert.equal(result.choices[0].finish_reason,'tool_calls');
  const message = result.choices[0].message;
  assert.equal(message.content,':lookup{}');
  assert.deepEqual(message.tool_calls.map(c=>[c.id,c.function.arguments]),[['a','{"id":1}'],['b','{"id":2}']]);
  await assert.rejects(collectCompletion(new Response('data: {"choices":[]}\n\n'),'m'));
});
