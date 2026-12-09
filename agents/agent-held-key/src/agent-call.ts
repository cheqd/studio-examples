/** The agent's side of a call: the delegation, and a proof made for this call with the key the delegation names. */
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { NodeCryptoProvider, generateRequestProof } from '@kya-os/mcp';
import { kyaOsIdentity, type AgentKey } from './agent-key.js';

/** The server's DID, which a request proof names as its audience. */
export async function serverDid(client: Client): Promise<string> {
	const answer = await client.callTool({ name: '_kyaos', arguments: { action: 'identity' } });
	const [first] = answer.content as Array<{ type: string; text: string }>;
	return (JSON.parse(first?.text ?? '{}') as { did: string }).did;
}

/**
 * Calls a tool with the delegation. With `signer`, also sends `_kyaos_proof`: a proof over this tool name and these
 * arguments, for this server, with a fresh nonce, signed by `signer`. Answers the tool's text, or the gate's error.
 */
export async function callWithDelegation(
	client: Client,
	call: { tool: string; args: Record<string, unknown>; delegation: string; signer?: AgentKey; audience: string },
): Promise<{ ok: boolean; text: string }> {
	const proof = call.signer
		? await generateRequestProof({
				identity: kyaOsIdentity(call.signer),
				crypto: new NodeCryptoProvider(),
				audience: call.audience,
				toolName: call.tool,
				args: call.args,
			})
		: undefined;
	const answer = await client.callTool({
		name: call.tool,
		arguments: { ...call.args, _kyaos_delegation: call.delegation, ...(proof ? { _kyaos_proof: proof } : {}) },
	});
	const [first] = answer.content as Array<{ type: string; text: string }>;
	return { ok: !answer.isError, text: first?.text ?? '' };
}
