import { HostedTerms } from '../ui/HostedTerms';
import { useEffect, useMemo, useState, useRef, type ReactNode } from 'react';
import { Chevron, Collapse } from '../ui/Disclosure';
import { Knowledge, Connections } from './Features';
import { Vine } from './Vine';
import { AgentProject } from './AgentProject';
import type { SampleAction } from './sample';
import { Story } from './Story';
import { Notebook } from './Notebook';
import { Write } from './Write';
import { Organise } from './Organise';
import { Ahead } from './Ahead';
import { Little } from './Little';
import { Arriving } from './Arriving';
import { Closing } from './Closing';
import { watchScroll } from './scroll';
import { groups, repository } from './site/catalogue';
import { footer, mark, menu } from './site/chrome';
import './home.css';
import './features.css';
import './project.css';
import './demos.css';
import './site/site.css';

const icon = (name: string) => <i className={'ti ti-' + name} aria-hidden="true" />;

const brand = { __html: mark + 'Sage' };

// Clear over the story, solid once there's text to read behind it. The menus are the static pages' own.
function Header({ hosted, children }: { hosted: boolean; children: ReactNode }) {
  const bar = useRef<HTMLElement>(null);
  const [solid, setSolid] = useState(false);
  useEffect(() => {
    const header = bar.current!;
    const story = header.parentElement!.querySelector<HTMLElement>('.hm-story')!;
    return watchScroll(story, viewport => {
      const { top, bottom, height } = story.getBoundingClientRect();
      const pinned = height > viewport.height * 1.5 && bottom > viewport.bottom - header.offsetHeight;
      setSolid(top < viewport.top - 8 && !pinned);
    });
  }, []);
  return <header ref={bar} data-solid={solid || undefined}>
    <a className="hm-brand" href="#top" dangerouslySetInnerHTML={brand} />
    <nav className="st-nav" aria-label="Sage" dangerouslySetInnerHTML={useMemo(() => ({ __html: menu(hosted) }), [hosted])} />
    <a className="hm-github" href={repository}>GitHub</a>
    {children}
  </header>;
}

const next = [groups[3], groups[1]].flatMap(({ path, entries }) => entries.map(e => ({ ...e, path })));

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
  /** start a workspace in this browser, with this line in today's journal */
  tryLocal: (markdown?: string) => void;
  busy: boolean;
  error: string | null;
}

export default function Home({ hasWorkspace, signIn, tryLocal, busy, error }: Props) {
  const hosted = typeof __SAGE_HOSTED__ !== 'undefined' && __SAGE_HOSTED__;
  const notebook = useRef<((action: SampleAction) => void)>(null);
  useEffect(() => {
    const title = document.title;
    document.title = 'Sage — A notebook for you and your agents';
    const scroll = () => {
      const id = /^#(compare|install)$/.test(location.hash) ? 'hosting' : location.hash.slice(1);
      document.querySelectorAll<HTMLElement>('.st-pop').forEach(p => p.matches(':popover-open') && p.hidePopover());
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
  const local = !hasWorkspace && <button className="hm-text" disabled={busy} onClick={() => tryLocal()}>Try without an account {icon('arrow-right')}</button>;
  return <div className="hm" data-theme="light" id="top">
    <Header hosted={hosted}>
      {hasWorkspace ? open : <button className="hm-login" disabled={busy} onClick={signIn}>Sign in {icon('arrow-up-right')}</button>}
    </Header>
    {error && <div className="hm-error" role="alert">{error}</div>}
    <main>
      <Story tryIt={() => notebook.current?.('meeting')}>
        <div className="hm-actions">{signup}{local}</div>
        {!hasWorkspace && <HostedTerms signIn />}
        {hosted && <p className="hm-own">Prefer your own server? <a className="hm-link" href="#hosting">Self-host it</a></p>}
      </Story>
      <Notebook ref={notebook} />
      <Write keep={hasWorkspace ? undefined : tryLocal} busy={busy} />
      <Organise />
      <Knowledge />
      <div className="hm-context" id="connections">
        <Connections />
        <AgentProject tryPlan={() => notebook.current?.('plan')} />
      </div>
      <Ahead tryIt={() => notebook.current?.('trip')} />
      <Little />
      <Arriving />
      {hosted && <section className="hm-hosting" id="hosting">
        <div className="hm-block">
          <h2>Where will your notes live?</h2>
          <p>Run the same MIT-licensed app on sage.tk.gg or in your own Cloudflare account. Each installation has separate accounts and data.</p>
          <div className="hm-choice">
            <article>
              {icon('plant-2')}<h3>Hosted by us</h3>
              <p>Sign in with GitHub at <strong>sage.tk.gg</strong> and start syncing. It’s free, with limits on storage and AI use, and your notes are private to your workspace. You don’t need a Cloudflare account.</p>
              <div className="hm-actions">{signup}</div>
              {!hasWorkspace && <HostedTerms signIn />}
            </article>
            <article>
              {icon('lock')}<h3>Self-host on Cloudflare</h3>
              <p>Keep your notes off sage.tk.gg. Private setup limits sign-in to your email by default. You control the domain, access rules, encryption keys, backups and upgrades.</p>
              <a className="hm-secondary" href="/guides/self-host">See how to set it up {icon('arrow-right')}</a>
            </article>
          </div>
          {!hasWorkspace && <div className="hm-local">Just exploring? Keep a workspace in this browser without sync or background agents. {local}</div>}
        </div>
      </section>}
      <section id="guides" className="hm-block">
        <h2>What would you like to do?</h2>
        <nav className="hm-more" aria-label="Guides and use cases">{next.map(({ path, slug, name }) => <a key={slug} href={`/${path}/${slug}`}>{name}</a>)}</nav>
      </section>
      <section id="faq" className="hm-block">
        <h2>Common questions</h2>
        <Answer question="Can I use Sage offline?">Open a workspace online once and let it sync. You can then read and edit the local copy. Changes sync when you reconnect. Download attachments ahead of time from the sync menu. Agents working on the server only see synced changes.</Answer>
        <Answer question="Can an agent change my notes?">Personal background agents read the workspace and keep their answers private. A workspace agent can edit shared pages directly. You can also ask it to leave a comment instead, as the one-to-one at the top of this page does. You can review changes in the history.</Answer>
        <Answer question="Who can read my notes?">A device-only workspace lives in this browser. Clearing its site data removes it, so export a backup first. Synced workspaces are private to members. Everyone invited can read the whole workspace. Sage encrypts notes and attachments in storage. The server can decrypt them for you, your members and authorised agents, so this is not end-to-end encrypted. AI providers can see the content sent to them. Anyone with access to your unlocked browser can read your offline copy.</Answer>
        <Answer question="Can I take my notes with me?">Use Settings → Data to export a workspace. Save important attachments separately. The Sage CLI can also mirror your pages to a folder of Markdown files. Signing in to another installation won’t automatically move your data.</Answer>
        <Answer question="Which models can I use?">Depending on the installation, chat can use Cloudflare Workers AI or your own OpenAI or Anthropic API key. Background runs use the server’s configured model providers and limits.</Answer>
      </section>
      <Closing><div className="hm-actions">{signup}{local}</div>{!hasWorkspace && <HostedTerms signIn />}</Closing>
      <Vine />
    </main>
    <footer className="st-foot" dangerouslySetInnerHTML={useMemo(() => ({ __html: footer(hosted, '#top') }), [hosted])} />
  </div>;
}
