import { HostedTerms } from '../ui/HostedTerms';
import { useEffect, useState, useRef, type ReactNode } from 'react';
import { Chevron, Collapse } from '../ui/Disclosure';
import { MOD } from '../ui/util';
import { Knowledge, Connections } from './Features';
import { Vine } from './Vine';
import { AgentProject } from './AgentProject';
import { Story } from './Story';
import { Install } from './Install';
import { Notebook } from './Notebook';
import './home.css';
import './features.css';
import './project.css';
import './install.css';

const icon = (name: string) => <i className={'ti ti-' + name} aria-hidden="true" />;

function Brand() {
  return <a className="hm-brand" href="#top"><svg aria-hidden="true" viewBox="0 0 36 42" fill="currentColor">
    <path d="M7 40Q16 17 28 7M13 27Q10 20 7 17M16 23Q25 19 29 20M20 17L17 9" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    <path d="M22 14Q21 4 34 1Q34 12 22 14M19 17Q11 15 14 3Q22 8 19 17M17 23Q23 13 35 18Q28 27 17 23M12 29Q1 26 2 14Q13 17 12 29M10 33Q17 24 28 28Q22 36 10 33" />
  </svg>Sage</a>;
}

const guides = [
  { title: 'Plan your day', icon: 'sun', intro: 'Start in the journal and give one loose thought a deadline.', steps: [
    <>Press <kbd>{MOD} J</kbd> to open today’s journal. Write “Plan the workshop”.</>,
    <>Press Enter, then Tab. Type <code>[]</code> and a space, then “Book a room”.</>,
    <>Type <code>@friday</code> and pick a date. Open Tasks in the sidebar to find your new to-do.</>,
    <>Tick it there. Go back to the journal to see the same line marked done.</>,
  ] },
  { title: 'Connect your notes', icon: 'link', intro: 'Collect ideas for a project as they come up throughout the week.', steps: [
    <>Type <code>[[Workshop]]</code> in a journal entry. Open the link to create the page.</>,
    <>Add a few lines about the project. Type <code>#ideas</code> beside one worth revisiting.</>,
    <>Go back to the journal and type <code>((</code> to find and reference that exact line.</>,
    <>Edit the original line. The reference in your journal shows the new wording too.</>,
  ] },
  { title: 'Build a reading board', icon: 'books', intro: 'Use the Books collection that comes with the tutorial to try different views of the same notes.', steps: [
    <>Open Books in the sidebar. Choose Table to see the titles and their properties.</>,
    <>Add a book with the + button. Fill in its author and choose a status.</>,
    <>Switch to Board and drag the book to the Reading column. Its status changes with it.</>,
    <>Open the book’s page to add a favourite passage. Use Gallery to browse the collection.</>,
  ] },
  { title: 'Bring your notes over', icon: 'file-import', intro: 'Preview the import before adding anything to a workspace. Keep a copy of the original files.', steps: [
    <>Export a Thymer workspace, or zip your Logseq graph or Obsidian vault, including its attachments.</>,
    <>In Sage, go to Settings → Data → Import from another app. Choose the source and file.</>,
    <>Review the counts and any warnings. Check what will change, then choose Import.</>,
    <>Open a familiar page and check its links, tasks and files. You can import an updated export again without duplicating unchanged pages.</>,
  ] },
  { title: 'Work with an agent', icon: 'robot', intro: 'Give an MCP client a specific workspace and start with a read-only question.', steps: [
    <>Open Settings → Agents &amp; API in the workspace you want the agent to see.</>,
    <>Add <code>{location.origin}/mcp</code> as a remote server in an MCP client.</>,
    <>Sign in, select the workspace and choose read-only access. Check the client and scope before approving.</>,
    <>Ask “Which tasks are overdue this week?” Review the answer against a search for <code>@todo @overdue</code>.</>,
  ] },
];

function Guides() {
  const [index, setIndex] = useState(guides.length - 1);
  const [checked, setChecked] = useState<string[]>([]);
  const guide = guides[index];
  const count = checked.filter(k => k.startsWith(index + '-')).length;
  return <section id="guides" className="hm-block">
    <p className="hm-label">Step-by-step guides</p>
    <h2>What would you like to do?</h2>
    <div className="hm-guides">
      <div>{guides.map((g, i) => <button key={g.title} aria-pressed={index === i} onClick={() => setIndex(i)}>
        {icon(g.icon)}{g.title}{icon('chevron-right')}
      </button>)}</div>
      <article>
        <div className="hm-progress"><progress max={guide.steps.length} value={count} aria-label={guide.title} />{count} / {guide.steps.length}</div>
        <h3>{guide.title}</h3>
        <p>{guide.intro}</p>
        {guide.steps.map((step, i) => {
          const key = index + '-' + i;
          return <label key={key} className="hm-check"><input type="checkbox" checked={checked.includes(key)}
            onChange={e => setChecked(e.target.checked ? [...checked, key] : checked.filter(k => k !== key))} /><span>{step}</span></label>;
        })}
      </article>
    </div>
  </section>;
}

function Answer({ question, children }: { question: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <div className="hm-faq">
    <button aria-expanded={open} onClick={() => setOpen(!open)}>{question}<Chevron open={open} /></button>
    <Collapse open={open}><p>{children}</p></Collapse>
  </div>;
}

interface Props {
  hasWorkspace: boolean;
  signIn: () => void;
  tryLocal: () => void;
  busy: boolean;
  error: string | null;
}

export default function Home({ hasWorkspace, signIn, tryLocal, busy, error }: Props) {
  const hosted = typeof __SAGE_HOSTED__ !== 'undefined' && __SAGE_HOSTED__;
  const notebook = useRef<((action: 'comment' | 'plan') => void)>(null);
  const trySuggestion = () => notebook.current?.('comment');
  useEffect(() => {
    const title = document.title;
    document.title = 'Sage — A notebook for you and your agents';
    const scroll = () => {
      const id = location.hash === '#compare' ? 'hosting' : location.hash.slice(1);
      document.getElementById(id)?.scrollIntoView();
    };
    scroll();
    window.addEventListener('hashchange', scroll);
    return () => { document.title = title; window.removeEventListener('hashchange', scroll); };
  }, []);
  const open = <a className="hm-login" href="/">Open Sage {icon('arrow-right')}</a>;
  const signup = hasWorkspace ? open : <button className="hm-primary" title="Sign in with GitHub" disabled={busy} onClick={signIn}>
    {icon('brand-github')} {busy ? 'Opening…' : hosted ? 'Start on sage.tk.gg' : 'Get started with GitHub'}
  </button>;
  const local = !hasWorkspace && <button className="hm-text" disabled={busy} onClick={tryLocal}>Try without an account {icon('arrow-right')}</button>;
  return <div className="hm" data-theme="light">
    <header id="top"><Brand />
      <nav aria-label="Homepage"><a href="#product">Live demo</a>{hosted && <a href="#hosting">Hosting</a>}<a href="#knowledge">Knowledge</a><a href="#connections">Integrations</a><a href="#guides">Guides</a><a href="#faq">FAQ</a></nav>
      {hasWorkspace ? open : <button className="hm-login" disabled={busy} onClick={signIn}>Sign in {icon('arrow-up-right')}</button>}
    </header>
    {error && <div className="hm-error" role="alert">{error}</div>}
    <main>
      <Story trySuggestion={trySuggestion}>
        <div className="hm-actions">{signup}
          {hosted ? <a className="hm-secondary" href="#hosting">{icon('lock')} Self-host</a> : local}
        </div>
        {!hasWorkspace && <HostedTerms signIn />}
      </Story>
      <Notebook ref={notebook} />
      <Knowledge />
      <div className="hm-context" id="connections">
        <Connections />
        <AgentProject tryPlan={() => notebook.current?.('plan')} />
      </div>
      {hosted && <section className="hm-hosting" id="hosting">
        <div className="hm-block">
          <h2>Where will your notes live?</h2>
          <p>Run the same MIT-licensed app on sage.tk.gg or in your own Cloudflare account. Each installation has separate accounts and data.</p>
          <div className="hm-choice">
            <article>
              {icon('plant-2')}<h3>Hosted by us</h3>
              <p>Sign in with GitHub at <strong>sage.tk.gg</strong> and start syncing. Matt Taylor runs the service, handles updates and sets storage and AI limits. You don’t need a Cloudflare account.</p>
              <div className="hm-actions">{signup}</div>
              {!hasWorkspace && <HostedTerms signIn />}
            </article>
            <article>
              {icon('lock')}<h3>Self-host on Cloudflare</h3>
              <p>Keep your notes off sage.tk.gg. Private setup limits sign-in to your email by default. You control the domain, access rules, encryption keys, backups and upgrades.</p>
              <a className="hm-secondary" href="#install">See how to install from source {icon('arrow-down')}</a>
            </article>
          </div>
          <Install />
          {!hasWorkspace && <div className="hm-local">Just exploring? Keep a workspace in this browser without sync or background agents. {local}</div>}
        </div>
      </section>}
      <Guides />
      <section id="faq" className="hm-block">
        <h2>Common questions</h2>
        <Answer question="Can I use Sage offline?">Open a workspace online once and let it sync. You can then read and edit the local copy. Changes sync when you reconnect. Download attachments ahead of time from the sync menu. Agents working on the server only see synced changes.</Answer>
        <Answer question="Can an agent change my notes?">Personal background agents read the workspace and keep their answers private. A workspace agent can edit shared pages directly. In the workshop example we asked it to leave a suggestion instead. You can review changes in the history.</Answer>
        <Answer question="Who can read my notes?">A device-only workspace lives in this browser. Clearing its site data removes it, so export a backup first. Synced workspaces are private to members. Everyone invited can read the whole workspace. Sage encrypts notes and attachments in storage. The server can decrypt them for you, your members and authorised agents, so this is not end-to-end encrypted. AI providers can see the content sent to them. Anyone with access to your unlocked browser can read your offline copy.</Answer>
        <Answer question="Can I take my notes with me?">Use Settings → Data to export a workspace. Save important attachments separately. The Sage CLI can also mirror your pages to a folder of Markdown files. Signing in to another installation won’t automatically move your data.</Answer>
        <Answer question="Which models can I use?">Depending on the installation, chat can use Cloudflare Workers AI or your own OpenAI or Anthropic API key. Background runs use the server’s configured model providers and limits.</Answer>
      </section>
      <Vine />
    </main>
    <footer><Brand /><HostedTerms /><a href="#top">Back to top {icon('arrow-up')}</a></footer>
  </div>;
}
