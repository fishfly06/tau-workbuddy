import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeAnswer, toolPrefix, createAnswerStream, catalogFromHelp, createBridgeServer, startBridge } from './bridge.mjs';

test('uses CLI order, deduplicates ids and matches capacities by exact ID', () => {
  const help = '--model <model>   Currently supported: (new-free,\n  new-paid, new-free, unknown)';
  const rows = catalogFromHelp(help, [
    {id:'retired'}, {id:'new-paid', name:'Same', maxInputTokens:1000, maxOutputTokens:50},
    {id:'new-free', name:'Same', maxInputTokens:2000, maxOutputTokens:20}
  ]);
  assert.deepEqual(rows.map(r => r.id), ['new-free','new-paid','unknown']);
  assert.equal(rows[0].context_length, 2000);
  assert.equal(rows[1].max_output_tokens, 50);
  assert.equal(rows[2].context_length, undefined);
  assert.throws(() => catalogFromHelp('unrecognized help', []));
});

test('returns ordinary text without interpreting JSON examples as tool calls', () => {
  assert.deepEqual(decodeAnswer('{"name":"read"}', []), { content: '{"name":"read"}' });
});

test('fills missing model limits from the CLI catalog without exposing models outside CLI help', () => {
  const rows = catalogFromHelp('--model <model> Currently supported: (mine, cli-only)', [
    {id:'mine', name:'Desktop name', maxInputTokens:1000},
    null,
  ], [
    {id:'mine', name:'CLI name', maxInputTokens:2000, maxOutputTokens:50},
    {id:'cli-only', name:'CLI only', maxInputTokens:3000, maxOutputTokens:100},
    {id:'retired', maxInputTokens:4000, maxOutputTokens:200},
  ]);
  assert.deepEqual(rows.map(({id, name, context_length, max_output_tokens}) =>
    [id, name, context_length, max_output_tokens]), [
    ['mine', 'Desktop name', 1000, 50],
    ['cli-only', 'CLI only', 3000, 100],
  ]);
});

test('only returns calls for tools declared by Tau', () => {
  const answer = toolPrefix + JSON.stringify({name:'lookup', arguments:{id:7}});
  const tools = [{type:'function', function:{name:'lookup'}}];
  const call = decodeAnswer(answer, tools).tool_calls[0];
  assert.equal(call.function.arguments, '{"id":7}');
  assert.equal(call.function.name, 'lookup');
  assert.throws(() => decodeAnswer(answer, []));
});

test('preserves the introduction and returns a tool call immediately after it', () => {
  const tools = [{type:'function', function:{name:'lookup'}}];
  const command = 'TAU_TOOL_CALL {"name":"lookup","arguments":{"id":7}}';
  for (const introduction of ['我先定位资料。', 'I will find the source.\n']) {
    const answer = introduction + command;
    const message = decodeAnswer(answer, tools);
    assert.equal(message.content, introduction);
    assert.deepEqual(message.tool_calls.map(call => call.function), [
      {name:'lookup', arguments:'{"id":7}'},
    ]);
    assert.throws(() => decodeAnswer(answer, []));
  }
});

test('keeps quoted, fenced and non-terminal tool examples as text', () => {
  const tools = [{type:'function', function:{name:'lookup'}}];
  const command = 'TAU_TOOL_CALL {"name":"lookup","arguments":{"id":7}}';
  for (const answer of [
    'TAU_TOOL_CALLBACK is ordinary text.',
    `示例：\`${command}\``,
    `示例：\n\`\`\`text\n${command}`,
    `示例：\n${command}\n这是一条例子。`,
  ]) assert.deepEqual(decodeAnswer(answer, tools), {content:answer});
});

test('GLM search with no space before the JSON survives character-by-character streaming', () => {
  const content = '我先在资料里定位这段话的出处。';
  const command = 'TAU_TOOL_CALL{"name":"vibe_learning_query","arguments":{"operation":"search"}}';
  const chunks = [];
  const stream = createAnswerStream(text => chunks.push(text));
  for (const char of content + command) stream.push(char);
  assert.equal(chunks.join(''), content);
  const message = stream.finish(content + command, [{type:'function', function:{name:'vibe_learning_query'}}]);
  assert.equal(message.content, content);
  assert.deepEqual(message.tool_calls.map(call => call.function), [
    {name:'vibe_learning_query', arguments:'{"operation":"search"}'},
  ]);
  assert.equal(chunks.join(''), content);
  assert.throws(() => decodeAnswer(content + command, []), /Invalid tool/);
});

test('streams prose promptly and withholds a split tool marker until the CLI result', () => {
  const tools = [{type:'function', function:{name:'lookup'}}];
  const command = 'TAU_TOOL_CALL {"name":"lookup","arguments":{"id":7}}';
  for (let split = 0; split <= command.length; split++) {
    const chunks = [];
    const stream = createAnswerStream(text => chunks.push(text));
    stream.push('先查资料。' + command.slice(0, split));
    assert.equal(chunks.join(''), '先查资料。');
    stream.push(command.slice(split));
    const message = stream.finish('先查资料。' + command, tools);
    assert.equal(chunks.join(''), '先查资料。');
    assert.equal(message.tool_calls[0].function.name, 'lookup');
  }
  const chunks = [];
  const stream = createAnswerStream(text => chunks.push(text));
  stream.push('正文。TAU_');
  stream.push('示例');
  assert.equal(chunks.join(''), '正文。TAU_示例');
  stream.finish('正文。TAU_示例完毕', tools);
  assert.equal(chunks.join(''), '正文。TAU_示例完毕');
});

test('rejects short bridge keys before opening a local service', () => {
  assert.throws(() => createBridgeServer('short'), /Missing local bridge key/);
});

test('starts on loopback and rejects requests without the configured key', async () => {
  const bridge = await startBridge('a'.repeat(64), 0);
  try {
    const response = await fetch(`http://127.0.0.1:${bridge.port}/v1/models`);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), {error:{message:'Invalid bridge key'}});
    const invalid = await fetch(`http://127.0.0.1:${bridge.port}/v1/chat/completions`, {
      method:'POST', headers:{authorization:'Bearer ' + 'a'.repeat(64)}, body:'null'
    });
    assert.equal(invalid.status, 400);
    await assert.rejects(startBridge('a'.repeat(64), bridge.port), { code:'EADDRINUSE' });
  } finally {
    await bridge.close();
  }
});
