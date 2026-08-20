// Launches VS Code with this extension loaded from source and runs
// src/test/index.ts inside it. The harness downloads and caches its own build
// (.vscode-test/) — the installed app's launcher rejects these args.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { runTests } from '@vscode/test-electron';

/**
 * A terminal inside VS Code exports ELECTRON_RUN_AS_NODE=1 and a set of
 * VSCODE_* vars. The child VS Code inherits them and boots as plain Node,
 * which fails with "bad option: --disable-extensions".
 */
function unsetInheritedVsCodeEnv() {
	delete process.env.ELECTRON_RUN_AS_NODE;
	for (const key of Object.keys(process.env)) {
		if (key.startsWith('VSCODE_')) {
			delete process.env[key];
		}
	}
}

async function main() {
	unsetInheritedVsCodeEnv();
	const root = path.resolve(__dirname, '..');
	await runTests({
		extensionDevelopmentPath: root,
		extensionTestsPath: path.resolve(__dirname, './test/index.js'),
		launchArgs: [
			'--disable-extensions', // keep other providers out of selectChatModels
			'--user-data-dir',
			mkdtempSync(path.join(tmpdir(), 'foundry-vsc-')),
		],
	});
}

main().catch((err) => {
	console.error('integration FAILED:', err);
	process.exit(1);
});
