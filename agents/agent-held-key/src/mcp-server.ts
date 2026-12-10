/**
 * An MCP server with one tool, `list_invoices`, that runs only for a caller holding a KYA-OS delegation for the
 * `read:invoices` scope from a trusted organisation, and only when the caller proves on that call that it holds the
 * key the delegation names (`holderBinding: 'enforce'`).
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { NodeCryptoProvider, RuntimeFetchProvider, toMcpToolCallback, withKyaOs } from '@kya-os/mcp';
import { createRevocationChecker, createSafeFetch, createStatusListProofVerifier } from '@kya-os/mcp/card';
import { cheqdResolver, createDidCheqdResolver } from '@kya-os/mcp/cheqd';
import { z } from 'zod';

export const SCOPE = 'read:invoices';
export const TOOL = 'list_invoices';
export const DEFAULT_RESOLVER_URL = 'https://resolver.cheqd.net/1.0/identifiers/';

/** What a KYA-OS status list resolver answers: `true` when the delegation is revoked. */
export interface StatusListResolver {
	checkStatus(status: never, context?: never): Promise<boolean>;
}

export interface InvoiceServerOptions {
	/** The organisation DIDs whose delegations this server accepts. */
	trustedIssuers: string[];
	/** A DID resolver endpoint for did:cheqd. */
	resolverUrl?: string;
	/** Replaces the Bitstring status list check (the offline test uses this). */
	statusListResolver?: StatusListResolver;
}

/**
 * Reads the Bitstring status lists cheqd Studio publishes for delegations, and checks each list's `eddsa-jcs-2022`
 * proof with the issuer's DID. The library's `CheqdStatusListResolver` reads StatusList2021 lists only, so it is not
 * used here.
 */
export function bitstringStatusResolver(resolverUrl: string): StatusListResolver {
	const didResolver = createDidCheqdResolver(new RuntimeFetchProvider(), { resolverUrl });
	const check = createRevocationChecker({
		fetch: createSafeFetch(),
		verifyStatusList: createStatusListProofVerifier({ didResolver }),
	});
	return {
		checkStatus: async (status, context) => {
			const answer = await check(status, context);
			if (!answer.revoked) return false;
			// The checker also answers `revoked` for a list it could not read or trust. Only a set bit is a revocation:
			// anything else throws, which the gate refuses as an unresolvable status
			if (answer.code === 'delegation_revoked') return true;
			throw new Error(`status list not usable: ${answer.reason}`);
		},
	};
}

export async function createInvoiceServer(options: InvoiceServerOptions) {
	const resolverUrl = options.resolverUrl ?? DEFAULT_RESOLVER_URL;
	const server = new McpServer({ name: 'invoices', version: '1.0.0' });
	const kyaos = await withKyaOs(server, {
		crypto: new NodeCryptoProvider(),
		delegation: {
			didResolvers: { cheqd: cheqdResolver({ resolverUrl }) },
			statusListResolver: (options.statusListResolver ?? bitstringStatusResolver(resolverUrl)) as never,
			trustedRootIssuers: options.trustedIssuers,
			// The default, `off`, accepts the delegation from anyone who has a copy
			holderBinding: 'enforce',
			// cheqd Studio issues root delegations only. Refuse anything an agent has delegated on
			maxChainLength: 1,
		},
	});
	const listInvoices = kyaos.wrapWithDelegation(
		TOOL,
		{ scopeId: SCOPE, consentUrl: 'https://example.com/ask-for-access' },
		async (args: Record<string, unknown>) => ({
			content: [{ type: 'text' as const, text: JSON.stringify({ customer: args.customer, invoices: ['INV-001'] }) }],
		}),
	);
	server.registerTool(
		TOOL,
		{
			description: 'Lists invoices. Needs a KYA-OS delegation for read:invoices, presented by its holder.',
			// The KYA-OS control arguments are declared, or the SDK drops them before the gate sees them
			inputSchema: {
				customer: z.string(),
				_kyaos_delegation: z.unknown().optional(),
				_kyaos_proof: z.unknown().optional(),
			},
		},
		toMcpToolCallback(listInvoices as never) as never,
	);
	return { server, did: kyaos.identity.did };
}
