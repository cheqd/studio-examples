/** Settings from the environment (or `.env`). Testnet only: the example refuses anything else. */
export const DEFAULT_STUDIO_API_URL = 'https://studio-api.cheqd.net';

export function setting(name: string, fallback?: string): string {
	const value = process.env[name]?.trim() || fallback;
	if (!value) {
		console.error(`Set ${name} (see .env.example).`);
		process.exit(2);
	}
	return value;
}

export function studioApiUrl(): string {
	const url = new URL(setting('STUDIO_API_URL', DEFAULT_STUDIO_API_URL));
	if (url.protocol !== 'https:' && url.hostname !== 'localhost') {
		console.error('STUDIO_API_URL must use https.');
		process.exit(2);
	}
	return url.toString();
}

/** Refuses a DID that is not on cheqd testnet. */
export function requireTestnet(did: string, what: string): string {
	if (!did.startsWith('did:cheqd:testnet:')) {
		console.error(`${what} must be a did:cheqd:testnet DID. This example runs on testnet only (got ${did}).`);
		process.exit(2);
	}
	return did;
}

export const agentKeyFile = () => setting('AGENT_KEY_FILE', 'agent-key.json');
export const delegationFile = () => setting('DELEGATION_FILE', 'delegation.jwt');
