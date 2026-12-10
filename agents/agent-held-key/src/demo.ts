/**
 * Live, read-only: an MCP server that trusts TRUSTED_ISSUER_DID checks the delegation in DELEGATION_FILE against the
 * public cheqd testnet resolver and the organisation's status list. Three calls:
 *
 *   1. the agent, with a proof made by its own key              expected: allowed
 *   2. a copy of the delegation, sent without a proof            expected: refused
 *   3. a copy of the delegation, with a proof by another key     expected: refused
 *
 * It writes nothing to the ledger and needs no API key.
 */
import { readFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { exportJWK, generateKeyPair } from 'jose';
import { agentKeyFile, delegationFile, requireTestnet, setting } from './config.js';
import { fromPrivateJwk, loadAgentKey } from './agent-key.js';
import { TOOL, createInvoiceServer } from './mcp-server.js';
import { callWithDelegation, serverDid } from './agent-call.js';

const trusted = requireTestnet(setting('TRUSTED_ISSUER_DID'), 'TRUSTED_ISSUER_DID');
const delegation = (await readFile(delegationFile(), 'utf8')).trim();
const agent = await loadAgentKey(agentKeyFile());
if (!agent) {
	console.error(`No agent key was found at ${agentKeyFile()}. Run \`npm run register-key\` first.`);
	process.exit(2);
}
const someoneElse = fromPrivateJwk(
	await exportJWK((await generateKeyPair('Ed25519', { extractable: true })).privateKey),
);

const { server } = await createInvoiceServer({ trustedIssuers: [trusted], resolverUrl: process.env.RESOLVER_URL });
const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
await server.connect(serverSide);
const client = new Client({ name: 'agent', version: '1.0.0' });
await client.connect(clientSide);
const audience = await serverDid(client);
const args = { customer: 'c-1' };

const cases = [
	{ label: 'the agent, with its own key', signer: agent, expect: true },
	{ label: 'a copy, without a proof', signer: undefined, expect: false },
	{ label: 'a copy, with another key', signer: someoneElse, expect: false },
];
let failed = 0;
for (const { label, signer, expect } of cases) {
	const answer = await callWithDelegation(client, { tool: TOOL, args, delegation, audience, signer });
	const pass = answer.ok === expect;
	if (!pass) failed++;
	console.log(`${pass ? 'PASS' : 'FAIL'} ${label}: ${answer.ok ? 'allowed' : 'refused'} ${answer.text.slice(0, 200)}`);
}
await client.close();
process.exit(failed === 0 ? 0 : 1);
