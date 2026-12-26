# Agent pages and permissions

Open **Agents** beside Journal and Tasks. The collection is built in and cannot be trashed or hidden. In a synced workspace, choose **New personal agent** or **New workspace agent**. For personal agents, choose **Save agent** (⌘S or Ctrl+S) to commit the page and its permissions. Find saved pages in **Agents**, in the expanded sidebar list, or under **Settings → Agents & API**.

Each page owns its instructions, model, schedule and history. A personal page appears with a lock in the owner’s Agents list. A workspace page is part of the shared replica from the first edit. Visibility is fixed because making an already synced page private cannot recall copies on other devices.

Use [Copy to workspace or Make personal copy](agent-sharing.md) to review and reuse instructions with fresh permissions and history. [Run in background](agent-execution.md) hands a typed chat draft to a saved personal agent. That agent uses its own grants.

Choose **Share** to [publish a reviewed version](agent-sharing.md). Restricted publications and suggestions have their own access checks outside the replica. View, Run and Edit apply to the publication. The owner publishes changes and manages access. A link never grants permission.

## Who runs the job

| Action | Effective identity | Access and destination |
| --- | --- | --- |
| Chat in Sage | Signed-in person | Chat grants for this workspace. Chat prompts before a workspace write, web request or plugin call after personal tools have been listed. |
| Run, message or schedule a personal agent | Page owner | Their private conversation, tools and history. Workspace access is read-only. |
| Personal installation of a published agent | Subscriber | Approved revision, subscriber’s own connections and private results. No messages, chat handoffs or extra notes. |
| Managed workspace job | Workspace owner | Admin-approved revision, workspace edits and shared answers. An admin can let Run recipients trigger that job. No personal tools or web. |
| Run or schedule a traditional workspace agent page | Workspace agent acting for the workspace owner | Can write shared pages. Messages and activity are shared. No connected tools or web requests. |
| Handle a local MCP event | Local listener | The local program chooses its permissions. Sage sends no connection credentials or private results. |

The workspace pays for background model requests. Changing the workspace owner or editing a shared page never transfers personal credentials.

## Storage and upgrades

The server keeps each personal page in the encrypted payload of its existing `personal_agents` record. It is outside the workspace replica, search index, exports, presence and MCP tools. The Sage outliner uses an isolated in-memory workspace and saves the instructions as Markdown. Workspace-only actions such as uploads, shared comments and plugin commands are unavailable in private instructions. Its title, instructions and transient edits never become shared page or block operations. The index contains account, target, membership generation and runtime identifiers.

An existing personal subscription becomes an independent page using the last approved instructions, model, settings, permissions and history. An older shared page may have the same ID. Deleting or editing it has no effect on the private page. Existing workspace agents keep their schedules but lose web access. Legacy site grants cannot expand to all personal agents. Previously configured personal agents that requested sites pause until the owner allows those sites under **Personal agents**, or the user removes them.

## External access

1. Connect once per account in **Settings → Connections**. The directory seals credentials and refresh state with the deployment’s content key. Disconnecting removes the local credential. Reconnecting creates a new connection.
2. Choose individual tools or [saved recipes](agent-tools.md) on the personal page. A recipe can perform the approved reads without direct access to the underlying tool. Potential writes require additional confirmation and can then run unattended. Use trusted services and least-privilege credentials. A server controls its own read-only hints.
3. GitHub uses the read-only endpoint. Select one to ten repositories. Sage checks names and numeric IDs at approval and before calls. Only single-repository tools are offered. Limit access at the provider too.
4. The workspace owner can allow websites under **Settings → Agents & API → Web access → Personal agents**. Each person chooses a subset on their page. Changing tools, websites, model or reasoning starts a fresh runtime. Editing the name, instructions, schedule or personal notes keeps the conversation.

## During a run

The signed-in account or a server-owned alarm selects the personal agent. The account header on private API requests protects stale tabs when cookies change. A client cannot choose a different principal. The workspace resolves the page owner from the private runtime ID before reading a journal or invoking tools. The directory checks membership, generation, credential and tool versions. The connection client checks the live schema and rechecks permissions before dispatch and before returning results. A request already sent to a provider may still complete.

Each personal agent has its own Durable Object, pi history and alarm. Scheduled submissions use the scheduled instant as an idempotency key within that runtime. **Next run only** is reserved for one submission, restored on rejection and consumed on acceptance. Steering an active run leaves the note pending. A consumed note can remain in the private conversation history. Private memory is supplied on each new run.

Private agents can read workspace content and use explicitly granted external services. An allowed website or connected tool receives its own request arguments. The selected model receives the context and tool results. Treat shared instructions and external data as untrusted. Avoid combining sensitive accounts with unnecessary outbound tools.

## Results and revocation

**My agent inbox** in **Settings → Agents & API** shows recent runs for current and previous setups. The owner can inspect the private log or choose **Publish to…**, edit the proposed text, select a page or today’s journal and confirm. Only that text is copied. A journal belongs to the shared replica, even when addressed to one person.

**Remove personal agent** stops scheduling and removes the page and grants while retaining previous run history. Removing a member or making them a reader invalidates their personal agents and initiates cleanup of their private history. A new membership generation prevents access from returning on rejoin. Disconnecting a provider or removing a required website blocks dependent runs. Review and save the remaining permissions to resume.
