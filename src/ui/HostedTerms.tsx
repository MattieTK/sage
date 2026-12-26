// Public self-hosted installations have their own operators and policies.
export function HostedTerms({ signIn = false }: { signIn?: boolean }) {
  if (typeof __SAGE_HOSTED__ === 'undefined' || !__SAGE_HOSTED__) return null;
  const terms = <a href="/terms" target="_blank" rel="noopener">Terms of Service</a>;
  const privacy = <a href="/privacy" target="_blank" rel="noopener">Privacy Policy</a>;
  return <div className="hosted-terms muted small">
    {signIn ? <>By signing in you agree to the {terms}. Read the {privacy}.</> : <>{terms} · {privacy}</>}
  </div>;
}
