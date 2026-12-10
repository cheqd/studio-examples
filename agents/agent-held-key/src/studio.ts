/** The few cheqd Studio API calls this example makes. The API key comes from the environment and is never printed. */
import type { KeyChallenge } from './key-proof.js';

export class StudioError extends Error {
	constructor(
		readonly status: number,
		readonly code: string | undefined,
		message: string,
	) {
		super(message);
	}
}

export interface OwnKey {
	type: 'Ed25519' | 'P-256';
	didKey?: string;
	publicKeyJwk: Record<string, unknown>;
	thumbprint: string;
	provedAt: string;
}

export interface RegisteredKey extends OwnKey {
	/** Only after a `replace`: the old key, and the grants still in force that name it. Nothing is revoked for you. */
	replaced?: { didKey: string; liveGrants: Array<{ grantId: string; grantType: 'delegation' | 'mandate' }> };
}

export function studioClient(baseUrl: string, apiKey: string) {
	const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
		const response = await fetch(new URL(path, baseUrl), {
			method,
			headers: {
				'x-api-key': apiKey,
				accept: 'application/json',
				...(body === undefined ? {} : { 'content-type': 'application/json' }),
			},
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
		const text = await response.text();
		const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
		if (!response.ok)
			throw new StudioError(
				response.status,
				typeof json.code === 'string' ? json.code : undefined,
				typeof json.error === 'string' ? json.error : `HTTP ${response.status}`,
			);
		return json as T;
	};
	const agent = (agentId: string) => `/agents/${encodeURIComponent(agentId)}`;
	return {
		getAgent: (agentId: string) => call<{ agentId: string; did: string }>('GET', agent(agentId)),
		challenge: (agentId: string, purpose: 'register' | 'replace') =>
			call<KeyChallenge>('POST', `${agent(agentId)}/own-keys/challenge`, { type: 'Ed25519', purpose }),
		register: (agentId: string, proof: string) => call<RegisteredKey>('POST', `${agent(agentId)}/own-keys`, { proof }),
		ownKeys: (agentId: string) => call<{ keys: OwnKey[] }>('GET', `${agent(agentId)}/own-keys`),
	};
}
