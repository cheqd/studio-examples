/**
 * The organisation issues the agent a KYA-OS delegation for `read:invoices`, valid for one hour, and saves it where the
 * agent can read it. cheqd Studio names the agent's registered Ed25519 key as its subject.
 *
 * Preview: delegations are switched off in cheqd Studio until they are released, and this answers 403
 * `feature_disabled` meanwhile. In the portal, the same grant is made under the agent's authority.
 */
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { delegationFile, requireTestnet, setting, studioApiUrl } from './config.js';
import { SCOPE } from './mcp-server.js';

const agentId = setting('AGENT_ID');
const issuerDid = requireTestnet(setting('TRUSTED_ISSUER_DID'), 'TRUSTED_ISSUER_DID');
const response = await fetch(new URL(`/agents/${encodeURIComponent(agentId)}/authority`, studioApiUrl()), {
	method: 'POST',
	headers: {
		'x-api-key': setting('STUDIO_API_KEY'),
		'content-type': 'application/json',
		// A retry with the same key gets the first answer, and nothing is issued twice
		'idempotency-key': randomUUID(),
	},
	body: JSON.stringify({
		grantType: 'delegation',
		issuerDid,
		scopes: [SCOPE],
		// Keep it short: a server that does not enforce holder binding accepts a copy
		expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
	}),
});
const body = (await response.json()) as {
	grant?: { id: string };
	credential?: { value: string };
	error?: string;
	code?: string;
};
if (!response.ok || !body.credential) {
	console.error(`cheqd Studio answered ${response.status} ${body.code ?? ''}: ${body.error ?? ''}`);
	if (body.code === 'agent_key_required') console.error('Run `npm run register-key` first.');
	if (body.code === 'feature_disabled') console.error('KYA-OS delegations are not switched on in this Studio yet.');
	process.exit(1);
}
await writeFile(delegationFile(), `${body.credential.value}\n`, { mode: 0o600 });
console.log(`Granted delegation ${body.grant?.id}, saved to ${delegationFile()}.`);
