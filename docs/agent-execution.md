# When an agent keeps working after you close Sage

In a synced workspace where you can write, type a self-contained request in chat and choose **Run in background**. Choose a saved personal agent, review the message and confirm. You can create one from the same dialog and leave scheduling off. For example, ask a personal agent with an approved GitHub connection to list pull requests awaiting your review. You can close the app once Sage confirms the submission. Open the agent's **Private results**, or **Settings → Agents & API → My agent inbox**, to see the answer.

Only the typed message goes from chat. Include page names or dates the agent will need. Remove any attached selection first. The agent uses its own saved instructions, model, approved external tools, private memory and history, including a pending **Next run only** note. An approved tool may change data outside Sage. Choose **Review agent** first if unsure. The workspace pays for model requests. The agent reads synced workspace content and leaves publication of its answer to you.

## Which work continues

| Entry point | Where it executes | If the agent is busy |
| --- | --- | --- |
| Chat → Send | TanStack AI streams a response. The browser executes tools on the local replica, including approved plugins. Keep the app open. | Draft the next question while the current one finishes. |
| Chat → Run in background | The chosen personal agent's existing Pi session | Queue as a separate run. |
| Run now on a personal or workspace agent | That page's Pi session | Queue as a separate run. |
| Personal or workspace installation of a [published job](agent-sharing.md) | Own Pi session with pinned instructions and permissions. A fixed job cannot be steered from chat or the page. | Queue a separate run. |
| Message on an independent agent page | That page's Pi session | Can steer the running job after the current tool round. |
| Scheduled Sage job | The same session as Run now | Queue by scheduled instant. |
| Scheduled or manual MCP event | A separate listener receives an event and decides what to do. | Delivery and execution depend on the listener. See [MCP events](mcp.md#event-agents). |

**Run in background starts a new request.** It cannot move a half-finished chat into the cloud. Automatically resuming a local turn would need access to unsynced edits, browser credentials, installed plugins and confirmation prompts. The explicit handoff lets the person choose the authority and result destination before the first model request. A chat mode such as Read only applies to chat, while the selected personal agent uses its saved permissions. Workspace agents stay outside this picker because their messages and results are visible to members. See [agent permissions](agent-permissions.md).

## The path through the code

1. [ChatHandoff](../src/ui/ChatHandoff.tsx) reads the signed-in person's active agent list. The review fixes the draft, workspace, account and a random request ID. The selected version pins the settings displayed. The client flushes pending edits before submission. Only synced edits are available to the agent, even when the flush times out.
2. The [Worker route](../worker/index.ts) checks the session, account header, workspace write access, approved version, tool availability and message length. The workspace chooses the private runtime. The browser supplies no runtime, principal, grant, model credential, plugin or transcript. Before a personal run requested from chat or the agent page can consume a one-off note, the Worker checks the saved model's provider and the workspace's remaining allowance without spending a request.
3. [BackgroundAgentDO](../worker/background-agent.ts) uses the existing `PiHarness.submit` path for all Sage triggers. A chat handoff uses `whenBusy: 'followUp'` and a `chat:<version>:<request UUID>` operation ID. The workspace [checks the approved version again](../worker/workspace-do.ts) before reserving the one-off note. Scheduled runs have their own `tick:<instant>` keys. Page messages and Run now still generate fresh IDs per request.
4. [Cloudflare's Pi harness](https://developers.cloudflare.com/agents/harnesses/pi/) persists the submission before acknowledging it. The SDK Lifecycle coordinates Pi's recovery wake-ups with the Scheduler on the object's [single alarm](https://developers.cloudflare.com/durable-objects/api/alarms/). Sage passes `onWake` to Pi and stores the transcript, pending work and tool results through the [encrypted SQLite adapter](../worker/agent-encryption.ts). There is no new binding, database migration or separate runner.
5. On each model call the transport reserves a request from the workspace allowance. Tools execute against the workspace with the runtime's own identity. Personal data stays outside the shared replica. The agent page and inbox read the same private history on return.

When a publication loses Run access, the workspace removes the affected runtime from the active index before asking Pi to stop. A failed cancellation stays in SQLite for the workspace alarm to retry. A stale wake has no authority to spend or call tools. Team jobs have their own runtime namespace so a synced page with the same ID cannot change an approved job.

Keep these two execution paths. Adding another scheduler or a Workflow around every Pi turn would introduce another retry boundary for effects that Pi already tracks. For future approvals, use a Pi tool that waits for a signal with a deadline. Bind the approval to the exact action, user, workspace, runtime and grant version. Recheck all five on wake, and expire it on revocation. The [Pi tool contract](https://github.com/earendil-works/pi/blob/main/packages/durable/README.md#tools-that-park) restarts the tool at its entry point. Check for an existing answer before prompting or performing any action.

## Failures to handle

| Failure | Behaviour and remaining work |
| --- | --- |
| Connection drops around submission | The dialog keeps the draft on an error. Retrying there with unchanged settings reuses the request ID. Opening a new dialog creates a new request. Check Private results before doing that. If a one-off note was consumed, the changed version can reject a retry. |
| Alarm fires again or the Worker restarts | The scheduled instant deduplicates alarm retries. Pi reopens checkpoints and can retry interrupted inference. Each provider attempt counts. No guarantee covers an indefinite outage or a broken deployment. |
| Tool is interrupted | Sage declares local reads replay-safe. Writes, connected actions and web requests are unsafe to replay. An external service might already have acted. Check the destination before trying again. Add provider idempotency keys or a reconciliation read for future write integrations. |
| Stop is pressed | Stop applies to the session, including pending requests. It cannot undo completed work. Queue-level cancellation and per-request receipts in the UI are future work. |
| Permissions or model setup change | Stale approvals are rejected. An unavailable instance provider is flagged in the picker. Changes in authority can start a new private runtime, preserving old results in the private inbox. |
| Quota runs out | The initial check reserves no capacity. A scheduled run can consume a one-off note before its first model call fails. Another job can spend the last request before inference, and a run can end midway. Check previous actions before starting over. Add per-run tool and inference limits alongside the instance allowance before allowing arbitrary unattended tools. |

## Release checks

Run `npm run typecheck` and `npm test -- test/chat-handoff.test.ts test/authorization.test.ts test/agent-owner.test.ts test/encryption.test.ts test/schedule.test.ts`. These exercise the dialog, routes, privacy boundaries, one-off notes, scheduling and a repeated submission across a reopened encrypted Pi harness. The storage test uses an empty model registry and synthetic content.

Before releasing, use an isolated test deployment with synthetic content. Submit while another run is busy, close the browser after confirmation, restart the Worker during a model call, then verify one queued request, separate results and charged attempts. Repeat with a revoked tool, a duplicate alarm, a cancelled queue and a deliberately interrupted write. Check the old private archive and an unrelated member's account separately. These are integration checks beyond the local tests.

Sage pins Agents SDK 0.37.0 and Pi Durable 1.10.0. [Cloudflare's 22 December 2026 upgrade notes](https://developers.cloudflare.com/changelog/post/2026-12-22-pi-harness-pi-1-11/) pair Agents 0.38 with Pi 1.11 and change the result of stopping a session. Upgrade separately. Test old sessions and model IDs in the same isolated namespace before and after upgrading, check every encrypted SQL read and write, and plan to fix forward. Never return withdrawn prompts through a shared stop response. Keep tracing of prompt and tool content off.
