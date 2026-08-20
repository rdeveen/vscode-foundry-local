// Covers the three bits that are actually easy to get wrong: SSE framing,
// streamed tool-call reassembly, and vscode -> OpenAI message mapping.
// Run with `npm test`.
import assert from 'node:assert/strict';
import {
	ToolCallAccumulator,
	assertSafeModelId,
	cliCommandLine,
	installHint,
	setCliPath,
	sseData,
	toOpenAiMessages,
} from './foundry.js';

const enc = (s: string) => new TextEncoder().encode(s);
const bytes = (...b: number[]) => Uint8Array.from(b);

async function collect<T>(gen: AsyncIterable<T>): Promise<T[]> {
	const out: T[] = [];
	for await (const v of gen) {
		out.push(v);
	}
	return out;
}

async function main() {
	// SSE payloads split mid-line and mid-multibyte-character across chunks.
	const frames = await collect(
		sseData(
			(async function* () {
				yield enc('data: {"a":1}\n\nda');
				yield bytes(...enc('ta: {"b":"'), 0xc3); // first half of "é"
				yield bytes(0xa9, ...enc('"}\n'));       // second half
				yield enc(': keep-alive\ndata: [DONE]\n');
			})()
		)
	);
	assert.deepEqual(frames, ['{"a":1}', '{"b":"é"}', '[DONE]']);

	// Tool calls arrive as fragments; name and arguments both accumulate.
	const acc = new ToolCallAccumulator();
	acc.push([{ index: 0, id: 'c1', function: { name: 'get_', arguments: '{"q"' } }]);
	acc.push([{ index: 0, function: { name: 'file', arguments: ':"a.ts"}' } }]);
	acc.push([{ index: 1, id: 'c2', function: { name: 'bad', arguments: '{oops' } }]);
	assert.deepEqual(acc.finish(), [
		{ callId: 'c1', name: 'get_file', input: { q: 'a.ts' } },
		{ callId: 'c2', name: 'bad', input: {} }, // malformed args must not throw
	]);

	// Message mapping: roles, concatenated text, tool calls, and tool results.
	const text = (value: string) => ({ value });
	assert.deepEqual(
		toOpenAiMessages([
			{ role: 1, content: [text('hi '), text('there')] },
			{ role: 2, content: [{ callId: 'c1', name: 'get_file', input: { q: 'a.ts' } }] },
			{ role: 1, content: [{ callId: 'c1', content: [text('file body')] }, text('now explain')] },
		]),
		[
			{ role: 'user', content: 'hi there' },
			{
				role: 'assistant',
				content: null,
				tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_file', arguments: '{"q":"a.ts"}' } }],
			},
			{ role: 'tool', tool_call_id: 'c1', content: 'file body' },
			{ role: 'user', content: 'now explain' }, // ordered after the tool result
		]
	);

	// Model ids reach a shell on Windows shim installs and a terminal in the
	// manage command, so the validator is a trust boundary, not a nicety.
	assert.equal(assertSafeModelId('qwen2.5-0.5b-instruct-generic-gpu:4'), 'qwen2.5-0.5b-instruct-generic-gpu:4');
	for (const evil of ['a; rm -rf /', 'a && calc.exe', 'a`whoami`', 'a$(id)', 'a|b', 'a b', 'a"b', "a'b", 'a\nb', '']) {
		assert.throws(() => assertSafeModelId(evil), `should reject ${JSON.stringify(evil)}`);
	}

	// A CLI path containing spaces must survive being echoed into a terminal.
	setCliPath('C:\\Program Files\\Foundry\\foundry.exe');
	const line = cliCommandLine(['model', 'download', 'phi-4-mini']);
	assert.equal(line, '"C:\\\\Program Files\\\\Foundry\\\\foundry.exe" model download phi-4-mini');
	setCliPath(undefined);
	assert.equal(cliCommandLine(['server', 'status']), 'foundry server status');

	// Every platform gets an actionable hint, including whatever CI runs on.
	assert.ok(installHint().length > 20, `no install hint for ${process.platform}`);

	console.log(`selfcheck ok (${process.platform})`);
}

main();
