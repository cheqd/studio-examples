/**
 * The agent's own Ed25519 key. It is made and kept here, on the machine the agent runs on. Only the public key ever
 * leaves: inside the proof sent to cheqd Studio, and as the agent's did:key.
 */
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { exportJWK, generateKeyPair, type JWK } from 'jose';

export interface AgentKey {
	/** The private key as a JWK. Never send it anywhere. */
	privateJwk: JWK;
	/** The public key only: `kty`, `crv` and `x`. */
	publicJwk: JWK;
	/** The key as a did:key. A KYA-OS delegation from cheqd Studio names this as its subject. */
	didKey: string;
}

/** Loads the key from `path`, or answers `undefined` when there is none. */
export async function loadAgentKey(path: string): Promise<AgentKey | undefined> {
	try {
		return fromPrivateJwk(JSON.parse(await readFile(path, 'utf8')) as JWK);
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
		throw error;
	}
}

/** Loads the key from `path`, or makes one and saves it there, readable by this user only. */
export async function loadOrCreateAgentKey(path: string): Promise<AgentKey & { created: boolean }> {
	const existing = await loadAgentKey(path);
	if (existing) return { ...existing, created: false };
	const { privateKey } = await generateKeyPair('Ed25519', { extractable: true });
	const privateJwk = await exportJWK(privateKey);
	// `wx` fails rather than overwrite a key that appeared meanwhile
	await writeFile(path, `${JSON.stringify(privateJwk)}\n`, { flag: 'wx', mode: 0o600 });
	await chmod(path, 0o600);
	return { ...fromPrivateJwk(privateJwk), created: true };
}

export function fromPrivateJwk(privateJwk: JWK): AgentKey {
	if (privateJwk.kty !== 'OKP' || privateJwk.crv !== 'Ed25519' || !privateJwk.x || !privateJwk.d)
		throw new Error('The agent key must be an Ed25519 private key as a JWK');
	const publicJwk: JWK = { kty: 'OKP', crv: 'Ed25519', x: privateJwk.x };
	return { privateJwk, publicJwk, didKey: ed25519DidKey(privateJwk.x) };
}

/**
 * The identity `@kya-os/mcp` signs request proofs with: the did:key, its key id, and the raw keys in base64 (not
 * base64url).
 */
export function kyaOsIdentity(key: AgentKey) {
	const base64 = (value: string) => Buffer.from(value, 'base64url').toString('base64');
	return {
		did: key.didKey,
		kid: `${key.didKey}#${key.didKey.slice('did:key:'.length)}`,
		privateKey: base64(key.privateJwk.d as string),
		publicKey: base64(key.publicJwk.x as string),
	};
}

/** did:key of an Ed25519 public key: multicodec 0xed01, then base58btc with the `z` prefix. */
export function ed25519DidKey(x: string): string {
	const raw = Buffer.from(x, 'base64url');
	if (raw.length !== 32) throw new Error('An Ed25519 public key is 32 bytes');
	return `did:key:z${base58(Buffer.concat([Buffer.from([0xed, 0x01]), raw]))}`;
}

const ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function base58(bytes: Uint8Array): string {
	let value = BigInt(`0x${Buffer.from(bytes).toString('hex')}`);
	let out = '';
	while (value > 0n) {
		out = ALPHABET[Number(value % 58n)] + out;
		value /= 58n;
	}
	for (const byte of bytes) {
		if (byte !== 0) break;
		out = `1${out}`;
	}
	return out;
}
