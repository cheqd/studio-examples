/**
 * The proof that registers the agent's key: a compact JWS over the challenge's claims, signed by the key, with the
 * public key in its header. cheqd Studio refuses any other header member, so the header has `alg`, `typ` and `jwk`
 * only.
 */
import { SignJWT, importJWK } from 'jose';
import type { AgentKey } from './agent-key.js';

export const KEY_PROOF_TYPE = 'studio-agent-key-proof+jwt';

/** What `POST /agents/{agentId}/own-keys/challenge` answers. */
export interface KeyChallenge {
	type: 'Ed25519' | 'P-256';
	typ: string;
	alg: 'EdDSA' | 'ES256';
	/** `aud`, `acct`, `sub`, `purpose`, `nonce` and `iat`. Sign them exactly as given. */
	claims: Record<string, unknown>;
	expiresAt: string;
}

export async function signKeyProof(challenge: KeyChallenge, key: AgentKey): Promise<string> {
	if (challenge.type !== 'Ed25519' || challenge.alg !== 'EdDSA')
		throw new Error(`This example holds an Ed25519 key, and the challenge is for ${challenge.type}`);
	if (challenge.typ !== KEY_PROOF_TYPE) throw new Error(`Unexpected proof type ${challenge.typ}`);
	return new SignJWT(challenge.claims)
		.setProtectedHeader({ alg: challenge.alg, typ: challenge.typ, jwk: key.publicJwk })
		.sign(await importJWK(key.privateJwk, challenge.alg));
}
