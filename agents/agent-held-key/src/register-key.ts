/**
 * The agent makes its Ed25519 key (once), proves it holds it, and registers the public key with cheqd Studio.
 *
 *   npm run register-key              register the agent's first Ed25519 key
 *   npm run register-key -- --replace replace the registered key with the one in AGENT_KEY_FILE
 */
import { agentKeyFile, requireTestnet, setting, studioApiUrl } from './config.js';
import { loadOrCreateAgentKey } from './agent-key.js';
import { signKeyProof } from './key-proof.js';
import { StudioError, studioClient } from './studio.js';

const purpose = process.argv.includes('--replace') ? 'replace' : 'register';
const agentId = setting('AGENT_ID');
const studio = studioClient(studioApiUrl(), setting('STUDIO_API_KEY'));

try {
	const agent = await studio.getAgent(agentId);
	requireTestnet(agent.did, 'The agent DID');

	const key = await loadOrCreateAgentKey(agentKeyFile());
	console.log(`${key.created ? 'Made' : 'Loaded'} the agent key ${key.didKey} (${agentKeyFile()}, kept here).`);

	// 1. A single-use challenge, valid for 5 minutes
	const challenge = await studio.challenge(agentId, purpose);
	// 2. Signed by the agent's key. Only the public key goes into the proof
	const proof = await signKeyProof(challenge, key);
	// 3. Sent to Studio, which checks the signature and the challenge
	const registered = await studio.register(agentId, proof);

	console.log(`Registered ${registered.type} key ${registered.didKey} for agent ${agentId}.`);
	if (registered.replaced) {
		console.log(`It replaces ${registered.replaced.didKey}. Grants still naming the old key (nothing was revoked):`);
		for (const grant of registered.replaced.liveGrants) console.log(`  ${grant.grantType} ${grant.grantId}`);
		if (registered.replaced.liveGrants.length > 0)
			console.log('Revoke each of these and grant it again, so that it names the new key.');
	}
} catch (error) {
	if (!(error instanceof StudioError)) throw error;
	const hints: Record<string, string> = {
		key_proof_invalid: 'Studio refused the proof. Ask for a new challenge and sign it within 5 minutes.',
		key_in_use: 'This key was registered before. Make a new key (move AGENT_KEY_FILE away) and try again.',
		conflict:
			purpose === 'register'
				? 'The agent already has an Ed25519 key of its own. Run again with --replace to replace it.'
				: 'The agent has no Ed25519 key of its own to replace. Run again without --replace.',
	};
	console.error(`cheqd Studio answered ${error.status}${error.code ? ` ${error.code}` : ''}: ${error.message}`);
	if (error.code && hints[error.code]) console.error(hints[error.code]);
	process.exit(1);
}
