import * as vscode from 'vscode';
import {
	Model,
	ToolCallAccumulator,
	assertSafeModelId,
	cliAvailable,
	cliCommandLine,
	discoverEndpoint,
	discoverToolkitEndpoint,
	estimateTokens,
	forgetEndpoint,
	installHint,
	listCatalog,
	listModels,
	loadModel,
	setCliPath,
	streamChat,
	toOpenAiMessages,
} from './foundry.js';

const CLI_VENDOR = 'foundry-local';
const TOOLKIT_VENDOR = 'foundry-toolkit';

function config() {
	return vscode.workspace.getConfiguration('foundryLocal');
}

function endpoint(): Promise<string> {
	return discoverEndpoint(config().get<string>('endpoint')?.trim() || undefined);
}

class FoundryLocalProvider implements vscode.LanguageModelChatProvider {
	private readonly changed = new vscode.EventEmitter<void>();
	readonly onDidChangeLanguageModelChatInformation = this.changed.event;

	constructor(
		private readonly resolveEndpoint: () => Promise<string>,
		private readonly canLoadModels: boolean,
		private readonly sourceLabel: string
	) {}

	refresh(): void {
		forgetEndpoint();
		this.changed.fire();
	}

	async provideLanguageModelChatInformation(
		options: { silent: boolean }
	): Promise<vscode.LanguageModelChatInformation[]> {
		let models: Model[];
		try {
			models = await listModels(await this.resolveEndpoint());
		} catch (err) {
			if (!options.silent) {
				vscode.window.showErrorMessage(err instanceof Error ? err.message : String(err));
			}
			return [];
		}

		const maxInputTokens = config().get<number>('maxInputTokens', 8192);
		const maxOutputTokens = config().get<number>('maxOutputTokens', 4096);

		return models.map((m) => ({
			id: m.id,
			name: m.alias ?? m.id,
			family: m.alias ?? m.id,
			version: '1.0.0',
			detail: m.device,
			tooltip: `${m.id} — runs locally via ${this.sourceLabel}`,
			maxInputTokens,
			maxOutputTokens,
			capabilities: { imageInput: false, toolCalling: m.supportsToolCalling ?? false },
		}));
	}

	async provideLanguageModelChatResponse(
		model: vscode.LanguageModelChatInformation,
		messages: readonly vscode.LanguageModelChatRequestMessage[],
		options: vscode.ProvideLanguageModelChatResponseOptions,
		progress: vscode.Progress<vscode.LanguageModelResponsePart>,
		token: vscode.CancellationToken
	): Promise<void> {
		const base = await this.resolveEndpoint();
		const body = {
			model: model.id,
			messages: toOpenAiMessages(messages),
			max_tokens: model.maxOutputTokens,
			...options.modelOptions,
			...(options.tools?.length && {
				tools: options.tools.map((t) => ({
					type: 'function',
					function: { name: t.name, description: t.description, parameters: t.inputSchema ?? {} },
				})),
				tool_choice:
					options.toolMode === vscode.LanguageModelChatToolMode.Required ? 'required' : 'auto',
			}),
		};

		const controller = new AbortController();
		const cancel = token.onCancellationRequested(() => controller.abort());

		// The daemon unloads idle models, and asking a streaming endpoint for a
		// model that isn't resident yields 200 + an empty stream that just dies —
		// no error message ever arrives. So an empty result is the only signal we
		// get. Retrying is safe precisely because nothing reached the user yet;
		// once any chunk has been emitted a retry would duplicate output instead.
		const emitted = { chunks: 0 };
		try {
			try {
				await this.pump(base, body, progress, controller.signal, emitted);
			} catch (err) {
				if (emitted.chunks > 0 || token.isCancellationRequested) {
					throw err;
				}
			}
			if (this.canLoadModels && emitted.chunks === 0 && !token.isCancellationRequested) {
				await vscode.window.withProgress(
					{ location: vscode.ProgressLocation.Notification, title: `Loading ${model.name}…` },
					() => loadModel(model.id)
				);
				await this.pump(base, body, progress, controller.signal, emitted);
			}
		} catch (err) {
			if (token.isCancellationRequested) {
				return;
			}
			forgetEndpoint(); // the daemon may have restarted on a new port
			throw err;
		} finally {
			cancel.dispose();
		}
	}

	private async pump(
		base: string,
		body: object,
		progress: vscode.Progress<vscode.LanguageModelResponsePart>,
		signal: AbortSignal,
		emitted: { chunks: number }
	): Promise<void> {
		const tools = new ToolCallAccumulator();
		for await (const chunk of streamChat(base, body, signal)) {
			emitted.chunks++;
			const delta = chunk.choices?.[0]?.delta;
			if (delta?.content) {
				progress.report(new vscode.LanguageModelTextPart(delta.content));
			}
			tools.push(delta?.tool_calls);
		}
		for (const call of tools.finish()) {
			progress.report(new vscode.LanguageModelToolCallPart(call.callId, call.name, call.input));
		}
	}

	async provideTokenCount(
		_model: vscode.LanguageModelChatInformation,
		text: string | vscode.LanguageModelChatRequestMessage
	): Promise<number> {
		if (typeof text === 'string') {
			return estimateTokens(text);
		}
		return estimateTokens(
			toOpenAiMessages([text])
				.map((m) => m.content ?? '')
				.join('')
		);
	}
}

/** Download a catalog model, then let VS Code re-read the model list. */
async function manage(provider: FoundryLocalProvider): Promise<void> {
	if (!(await cliAvailable())) {
		vscode.window.showErrorMessage(
			`The \`foundry\` CLI is required to download models. ${installHint()} ` +
				'If it is installed elsewhere, set `foundryLocal.cliPath`.'
		);
		return;
	}

	const catalog = await vscode.window.withProgress(
		{ location: vscode.ProgressLocation.Notification, title: 'Loading Foundry Local catalog…' },
		() => listCatalog()
	);

	const pick = await vscode.window.showQuickPick(
		catalog.map((m) => ({
			label: m.alias ?? m.id,
			description: [
				m.cached ? '$(check) downloaded' : m.fileSizeMb && `${(m.fileSizeMb / 1024).toFixed(1)} GB`,
				m.device,
				m.supportsToolCalling ? 'tools' : undefined,
			]
				.filter(Boolean)
				.join('  ·  '),
			detail: m.id,
			id: m.id,
		})),
		{ title: 'Foundry Local models', placeHolder: 'Pick a model to download' }
	);
	if (!pick) {
		return;
	}

	// `foundry model download` renders its own progress bar, so just show it.
	// Works the same in cmd, PowerShell and any POSIX shell.
	const term = vscode.window.createTerminal('Foundry Local');
	term.show();
	term.sendText(cliCommandLine(['model', 'download', assertSafeModelId(pick.id)]));

	if (
		(await vscode.window.showInformationMessage(
			`Downloading ${pick.label} in the terminal.`,
			'Refresh models'
		))
	) {
		provider.refresh();
	}
}

export function activate(context: vscode.ExtensionContext): void {
	const cliProvider = new FoundryLocalProvider(endpoint, true, 'Foundry Local CLI');
	const toolkitProvider = new FoundryLocalProvider(discoverToolkitEndpoint, false, 'Foundry Toolkit');
	setCliPath(config().get<string>('cliPath'));

	context.subscriptions.push(
		vscode.lm.registerLanguageModelChatProvider(CLI_VENDOR, cliProvider),
		vscode.lm.registerLanguageModelChatProvider(TOOLKIT_VENDOR, toolkitProvider),
		vscode.commands.registerCommand('foundryLocal.manage', () => manage(cliProvider)),
		vscode.workspace.onDidChangeConfiguration((e) => {
			if (e.affectsConfiguration('foundryLocal')) {
				setCliPath(config().get<string>('cliPath'));
				cliProvider.refresh();
				toolkitProvider.refresh();
			}
		})
	);
}
