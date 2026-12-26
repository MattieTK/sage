import { useRef, useState } from 'react';

function Command({ command }: { command: string }) {
  const code = useRef<HTMLElement>(null);
  const [feedback, setFeedback] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      setFeedback('Copied');
    } catch {
      // Clipboard access may be unavailable when testing on a plain HTTP origin.
      if (code.current) window.getSelection()?.selectAllChildren(code.current);
      setFeedback('Copy manually');
    }
  }
  return <div className="hm-command">
    <span aria-hidden="true">$</span><code ref={code}>{command}</code>
    <button aria-label={'Copy ' + command} onClick={copy} onBlur={() => setFeedback('')}>
      <span role="status">{feedback}</span>
      <i aria-hidden="true" className={'ti ti-' + (feedback === 'Copied' ? 'check' : 'copy')} />
    </button>
  </div>;
}

export function Install() {
  const [preview, setPreview] = useState(false);
  return <section id="install" aria-labelledby="install-title">
    <div className="hm-install-copy">
      <h3 id="install-title">Your own Sage, <em>private by default.</em></h3>
      <p>Sage is open source under the MIT licence. Get the code <a href="https://github.com/MattieTK/sage" target="_blank" rel="noreferrer">on GitHub</a>, then bring a domain in your Cloudflare account and a Cloudflare One team. The installer walks you through sign-in and checks who can get in.</p>
      <p>Review the resources and possible charges before anything is created. Sage sets up storage, backs up your keys and asks again before deploying.</p>
      <p><strong>Already have a workspace?</strong> The <a href="https://www.npmjs.com/package/@mattietk/sage" target="_blank" rel="noreferrer">npm preview</a> connects to an existing Sage site. It doesn’t include the Cloudflare installer.</p>
    </div>
    <div className="hm-terminal">
      <h4>1. Install the CLI from source</h4>
      <p>With Git, Node.js 24+ and npm, clone Sage and install its full command globally.</p>
      <Command command="git clone https://github.com/MattieTK/sage.git && cd sage" />
      <Command command="npm run cli:install" />
      <h4>2. Set up your private site</h4>
      <div className="hm-modes" role="group" aria-label="Choose a setup command">
        <button aria-pressed={!preview} onClick={() => setPreview(false)}>Guided setup</button>
        <button aria-pressed={preview} onClick={() => setPreview(true)}>Preview only</button>
      </div>
      <Command key={String(preview)} command={preview ? 'sage setup --plan' : 'sage setup'} />
      <p aria-live="polite">{preview ? 'See the default plan offline. This won’t contact Cloudflare or create resources.' : 'Run this in your terminal. Choose private access and confirm your email address.'}</p>
    </div>
    <div className="hm-privacy">
      <i aria-hidden="true" className="ti ti-shield-lock" />
      <p><strong>What stays private?</strong> Notes and attachments are encrypted at rest. Your own server decrypts them for sync and authorised agents, so you need to trust its administrators. Workers AI is off by default. If you use AI, the provider receives the content sent to it.</p>
    </div>
  </section>;
}
