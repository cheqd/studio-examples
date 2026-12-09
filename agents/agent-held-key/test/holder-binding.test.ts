/**
 * Offline: no cheqd Studio, no ledger, no network. The organisation is a did:key made here, and it signs a delegation in
 * the shape cheqd Studio issues (a KYA-OS DelegationCredential as a VC-JWT naming the agent's did:key). The MCP server
 * is the real one from src/mcp-server.ts, reached over an in-memory MCP transport; only the status list read is
 * replaced, by a list held in memory.
 */
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { SignJWT, decodeProtectedHeader, exportJWK, generateKeyPair, importJWK, jwtVerify, type JWK } from 'jose';
import { fromPrivateJwk, loadOrCreateAgentKey, type AgentKey } from '../src/agent-key.js';
import { KEY_PROOF_TYPE, signKeyProof } from '../src/key-proof.js';
import { SCOPE, TOOL, createInvoiceServer } from '../src/mcp-server.js';
import { callWithDelegation, serverDid } from '../src/agent-call.js';

const newKey = async (): Promise<AgentKey> =>
	fromPrivateJwk(await exportJWK((await generateKeyPair('Ed25519', { extractable: true })).privateKey));

/** A delegation in the shape cheqd Studio issues, signed by `issuer` for `subject`, with a status list entry. */
async function delegation(issuer: AgentKey, subject: string, statusIndex: number, scopes = [SCOPE]) {
	const now = Math.floor(Date.now() / 1000);
	const id = randomUUID();
	const list = 'https://resolver.example/status-list';
	const vc = {
		'@context': [
			'https://www.w3.org/2018/credentials/v1',
			'https://schema.kya-os.org/v1/protocol/delegation/context/v1.0.0',
		],
		id: `urn:uuid:${id}`,
		type: ['VerifiableCredential', 'DelegationCredential'],
		issuer: issuer.didKey,
		issuanceDate: new Date(now * 1000).toISOString(),
		expirationDate: new Date((now + 3600) * 1000).toISOString(),
		credentialSubject: {
			id: subject,
			delegation: {
				id,
				issuerDid: issuer.didKey,
				subjectDid: subject,
				constraints: { scopes, notAfter: now + 3600 },
				status: 'active',
				metadata: { agentDid: 'did:cheqd:testnet:00000000-0000-0000-0000-000000000000' },
			},
		},
		credentialStatus: {
			id: `${list}#${statusIndex}`,
			type: 'BitstringStatusListEntry',
			statusPurpose: 'revocation',
			statusListIndex: String(statusIndex),
			statusListCredential: list,
		},
	};
	return new SignJWT({ vc, jti: vc.id })
		.setProtectedHeader({ alg: 'EdDSA', typ: 'JWT', kid: `${issuer.didKey}#${issuer.didKey.slice(8)}` })
		.setIssuer(issuer.didKey)
		.setSubject(subject)
		.setNotBefore(now)
		.setExpirationTime(now + 3600)
		.sign(await importJWK(issuer.privateJwk, 'EdDSA'));
}

describe('the agent registers its own key', () => {
	let directory = '';
	before(async () => {
		directory = await mkdtemp(join(tmpdir(), 'agent-key-'));
	});
	after(async () => rm(directory, { recursive: true, force: true }));

	it('makes the key once, keeps it readable by this user only, and loads the same key again', async () => {
		const path = join(directory, 'agent-key.json');
		const made = await loadOrCreateAgentKey(path);
		assert.equal(made.created, true);
		assert.equal((await stat(path)).mode & 0o777, 0o600);
		const loaded = await loadOrCreateAgentKey(path);
		assert.deepEqual([loaded.created, loaded.didKey], [false, made.didKey]);
		assert.match(made.didKey, /^did:key:z6Mk/);
	});

	it('signs the challenge claims exactly, with alg, typ and the public key only in the header', async () => {
		const key = await newKey();
		const claims = { aud: 'https://studio.example', acct: 'a', sub: 'b', purpose: 'register', nonce: 'n', iat: 1 };
		const proof = await signKeyProof(
			{ type: 'Ed25519', typ: KEY_PROOF_TYPE, alg: 'EdDSA', claims, expiresAt: new Date().toISOString() },
			key,
		);
		const header = decodeProtectedHeader(proof);
		assert.deepEqual(Object.keys(header).sort(), ['alg', 'jwk', 'typ']);
		assert.deepEqual(header.jwk, key.publicJwk);
		assert.equal('d' in (header.jwk as JWK), false);
		const { payload } = await jwtVerify(proof, await importJWK(header.jwk as JWK, 'EdDSA'), {
			typ: KEY_PROOF_TYPE,
			currentDate: new Date(1000),
		});
		assert.deepEqual(payload, claims);
	});
});

describe('an MCP server with holderBinding "enforce"', () => {
	const revoked = new Set<number>();
	let organisation: AgentKey;
	let agent: AgentKey;
	let client: Client;
	let audience = '';
	const call = (jwt: string, signer?: AgentKey, args: Record<string, unknown> = { customer: 'c-1' }) =>
		callWithDelegation(client, { tool: TOOL, args, delegation: jwt, audience, ...(signer ? { signer } : {}) });

	before(async () => {
		organisation = await newKey();
		agent = await newKey();
		const { server } = await createInvoiceServer({
			trustedIssuers: [organisation.didKey],
			statusListResolver: {
				checkStatus: async (status: never) =>
					revoked.has(Number((status as { statusListIndex: string }).statusListIndex)),
			},
		});
		const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
		await server.connect(serverSide);
		client = new Client({ name: 'agent', version: '1.0.0' });
		await client.connect(clientSide);
		audience = await serverDid(client);
	});
	after(async () => client?.close());

	it('runs the tool for the agent that holds the key the delegation names', async () => {
		const jwt = await delegation(organisation, agent.didKey, 1);
		const answer = await call(jwt, agent);
		assert.equal(answer.ok, true, answer.text);
		assert.match(answer.text, /INV-001/);
	});

	it('refuses a copy of the delegation presented without the key', async () => {
		const jwt = await delegation(organisation, agent.didKey, 2);
		const answer = await call(jwt);
		assert.equal(answer.ok, false);
		assert.match(answer.text, /holder_binding_failed/);
	});

	it('refuses a copy presented with a proof by another key', async () => {
		const jwt = await delegation(organisation, agent.didKey, 3);
		const answer = await call(jwt, await newKey());
		assert.equal(answer.ok, false);
		assert.match(answer.text, /holder_binding_failed/);
	});

	it('refuses a delegation from an organisation it does not trust', async () => {
		const jwt = await delegation(await newKey(), agent.didKey, 4);
		const answer = await call(jwt, agent);
		assert.equal(answer.ok, false);
		assert.doesNotMatch(answer.text, /INV-001/);
	});

	it('refuses a delegation for another scope', async () => {
		const jwt = await delegation(organisation, agent.didKey, 5, ['write:invoices']);
		const answer = await call(jwt, agent);
		assert.equal(answer.ok, false);
		assert.doesNotMatch(answer.text, /INV-001/);
	});

	it('refuses the agent once the delegation is revoked', async () => {
		const jwt = await delegation(organisation, agent.didKey, 6);
		assert.equal((await call(jwt, agent)).ok, true);
		revoked.add(6);
		const answer = await call(jwt, agent);
		assert.equal(answer.ok, false);
		assert.doesNotMatch(answer.text, /INV-001/);
	});
});
