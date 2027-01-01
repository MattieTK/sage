// Only vetted issuers may initiate a browser redirect. Custom server URLs
// never participate in discovery or receive an existing OAuth credential.
import { auth, type OAuthClientProvider, type OAuthDiscoveryState, type StoredOAuthClientInformation, type StoredOAuthTokens } from 'mcp-events-client';
import { ConnectionError } from './remote-mcp';

export const services = {
  linear: { name: 'Linear', url: 'https://mcp.linear.app/mcp', scope: 'read' },
  notion: { name: 'Notion', url: 'https://mcp.notion.com/mcp', scope: 'default' },
};
export type Service = keyof typeof services;
export type Session = {
  service: Service; callback: string; discovery?: OAuthDiscoveryState;
  client?: StoredOAuthClientInformation; verifier?: string; tokens?: StoredOAuthTokens;
};

export async function authorizeService(session: Session, state: string, code?: string, iss?: string) {
  const { url, scope } = services[session.service];
  const origin = new URL(url).origin;
  let redirect: string | undefined;
  const failure = () => new ConnectionError('Could not authorize this service. Reconnect it in Settings.');
  const provider: OAuthClientProvider = {
    sdkLogger: {},
    redirectUrl: session.callback,
    clientMetadata: {
      client_name: 'Sage', redirect_uris: [session.callback], token_endpoint_auth_method: 'none',
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], scope,
    },
    state: () => state,
    clientInformation: () => session.client,
    saveClientInformation(client) { session.client = client; },
    saveDiscoveryState(discovery) { session.discovery = discovery; },
    discoveryState: () => session.discovery,
    saveCodeVerifier(verifier) { session.verifier = verifier; },
    codeVerifier() { if (!session.verifier) throw failure(); return session.verifier; },
    tokens: () => session.tokens,
    saveTokens(tokens) { session.tokens = tokens; },
    redirectToAuthorization(target) {
      if (target.origin !== origin || target.searchParams.get('state') !== state || target.searchParams.get('code_challenge_method') !== 'S256')
        throw failure();
      redirect = target.href;
    },
  };
  const result = await auth(provider, {
    serverUrl: url, authorizationCode: code, iss, scope,
    fetchFn: (input, init) => {
      const req = new Request(input, init);
      if (new URL(req.url).origin !== origin) throw failure();
      return fetch(req, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
    },
  });
  if (result === 'REDIRECT' && redirect && !code && state) return { redirect };
  if (result !== 'AUTHORIZED' || !session.tokens?.access_token) throw failure();
  delete session.verifier;
  const { access_token: token, expires_in, refresh_token: refresh } = session.tokens;
  return { credentials: { token, refresh, expires: expires_in ? Date.now() + expires_in * 1000 : undefined, session } };
}
