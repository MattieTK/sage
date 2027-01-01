// Build-time constants shared by the Worker and browser. An existing installation's
// storage identity is immutable, including the context used to wrap encryption keys.
declare const __SAGE_NAMESPACE__: string;
declare const __SAGE_TOKEN_PREFIX__: string;
export const storageNamespace = typeof __SAGE_NAMESPACE__ === 'string' ? __SAGE_NAMESPACE__ : 'sage';
const previousPrefix = typeof __SAGE_TOKEN_PREFIX__ === 'string' ? __SAGE_TOKEN_PREFIX__ : '';

export function isPersonalToken(token: string) {
  return token.startsWith('sage_') || (!!previousPrefix && token.startsWith(previousPrefix));
}
