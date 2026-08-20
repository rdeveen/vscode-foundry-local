// Runs inside a real VS Code extension host. Proves the provider is actually
// registered with `vscode.lm` and that a request round-trips through it —
// livecheck.ts only exercises the HTTP layer.
import assert from 'node:assert/strict';
import * as vscode from 'vscode';

export async function run(): Promise<void> {
	const models = await vscode.lm.selectChatModels({ vendor: 'foundry-local' });
	console.log(
		`selectChatModels -> ${models.length}:`,
		models.map((m) => `${m.id} (${m.family}, max ${m.maxInputTokens})`).join(', ')
	);
	assert.ok(models.length > 0, 'provider registered no models — is the Foundry Local daemon running?');

	const model = models[0];
	assert.equal(model.vendor, 'foundry-local');
	assert.ok(model.maxInputTokens > 0);

	const counted = await model.countTokens('hello world');
	console.log('countTokens("hello world") ->', counted);
	assert.ok(counted > 0);

	const cts = new vscode.CancellationTokenSource();
	const response = await model.sendRequest(
		[vscode.LanguageModelChatMessage.User('Reply with exactly: PONG')],
		{ justification: 'integration test' },
		cts.token
	);

	let text = '';
	for await (const chunk of response.text) {
		text += chunk;
	}
	console.log('sendRequest ->', JSON.stringify(text));
	assert.ok(text.trim().length > 0, 'model streamed no text through vscode.lm');

	console.log('integration ok');
}
