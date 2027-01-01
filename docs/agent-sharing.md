# Sharing agents

## Publish a version

Open a saved personal agent in a synced workspace. Choose **Share** and review the exact name and instructions people will see. Remove private details, secrets and links. Select **Only me**, **Specific people** or **Everyone in this workspace**, add any named permissions and choose **Publish**. The original agent keeps its own instructions, schedule, tools, memory and history. Editing or deleting it has no effect on the publication.

Open the result under **Agents → Shared agents**. **Copy link** gives another member a route to this publication. They must sign in with a Sage account that has access. The publication owner can use **Manage access** to change the audience. Sharing controls need a connection to the server.

| Access | What it allows |
| --- | --- |
| View | Read the published name and instructions. See answers from an installed workspace job. |
| Run | View plus set up a private run and schedule. Trigger the workspace job if its manager allows it. |
| Edit | Run plus suggest a new name and instructions for the owner to review. |
| Owner | Edit and publish directly, approve or reject suggestions, manage access, retire the publication and offer ownership to an eligible member. |

The highest named or general permission applies. For example, removing an Edit grant from someone who has Run through the workspace leaves them with Run. **Only me** clears all other grants. **Specific people** clears general access. Choose only current members. Pending invitees have no access. Workspace readers can only view, including when the general setting permits editing. A workspace administrator can manage the workspace job but gains no special access to a restricted publication or anyone's private installation. The approach follows [Drive's model of roles and effective capabilities](https://developers.google.com/workspace/drive/api/guides/manage-sharing), with an additional permission to run a job.

**Suggest changes** leaves the published version intact. Each editor has one pending suggestion on the current revision. Publishing a new version clears outstanding suggestions and any ownership offer. Existing installations stay on the exact instructions their runners approved. Publishing a correction does not disable older installations. To withdraw access, remove Run or retire the publication.

## Two ways to run

**Run for me.** Choose **Set up for me**, then review the model, connections, allowed websites and schedule on your own personal page. Start with a manual run. New installations begin with no external grants or active schedule. The agent uses your identity for read-only workspace access and your own approved permissions for external actions. Treat shared instructions as untrusted. Only you see the private results. A linked job accepts fixed instructions, with no ad hoc message, chat handoff, private note or steering. To adopt a published change, choose **Approve new version** and review your tools and schedule again. Previous answers remain in **My agent inbox** under the normal [personal membership rules](agent-permissions.md).

**Run for workspace.** When a publication is visible to everyone in the workspace, a workspace admin or workspace owner with Run access can choose **Set up for workspace**. Approve the instructions, choose a model and optionally enable a schedule. The job runs as the workspace owner and can edit shared pages. It has no personal credentials, connected tools or web access. Managers can allow other members with Run to trigger this exact job. Only managers can stop, replace or remove it. The publication shows recent answers to all members. Replacing the job starts a fresh runtime and hides older answers. Removing general visibility retires the team job, even if everyone still has named access.

Both ways use the workspace’s [background allowance and durable Pi runtime](agent-execution.md). Neither shares private credentials or the publisher's run history.

## Revocation and ownership

- Removing effective Run archives the affected private setup and stops future use of its grants. Regranting Run requires a new approval. A member can keep text or results they already saw. A request already dispatched to another service may still finish.
- **Ownership and retirement** lets the owner offer the publication to another workspace writer with at least View. The recipient must accept. After acceptance, the former owner keeps only general access. Private setups and the team job need fresh approval. Personal credentials, results and the original agent remain with their owners.
- Transfer before leaving. If the owner loses workspace write access, the publication and its linked jobs become unavailable. Rejoining does not restore the old membership. Administrative recovery of such a publication is not implemented.
- **Retire shared agent** removes the publication, its versions and suggestions. It invalidates linked setups and leaves the original agent and previously delivered results alone.

## Independent copies

Open a saved personal agent and choose **Copy to workspace**, or open a workspace agent and choose **Make personal copy**. Both actions require write access in a synced workspace. Review and edit the name and instructions before creating the copy. Remove secrets, links and personal details from the text yourself. The dialog shows who can read it.

The copy gets a fresh ID, the default Sage model, a blank schedule and no grants, notes, event subscriptions or run history. Scheduling starts off. The original keeps running as before. A personal copy of an MCP event agent runs in Sage. A workspace copy can be edited and run by any writer and can write to shared pages. Anyone with workspace read access, including connected clients, can read its instructions. Making a personal copy leaves every shared copy in place.

[AgentCopy](../src/ui/AgentCopy.tsx) freezes the text for review and checks the destination again before saving. [The copy helpers](../src/client/agent-copy.ts) construct the new settings from an explicit list. Private copies go through the existing account-bound API. Shared copies use ordinary page operations in one undo step. Undo cannot recall copies already synced. [Copy tests](../test/agent-copy.test.ts) cover review, cancellation, changes in access, and a collection template configured to run scheduled events.

## Enforcement and storage

The [app routes](../worker/index.ts) resolve the signed-in user and workspace. The account header protects stale tabs. Writes check the request origin, JSON content type and workspace write access again after body upload. The [directory](../worker/directory.ts) supplies an authoritative snapshot of accepted users, roles and membership generations. [WorkspaceDO](../worker/workspace-do.ts) resolves the current policy synchronously after that lookup. Both an unknown ID and a restricted ID return the same unavailable response.

The [sharing store](../worker/agent-sharing.ts) holds encrypted policy records, immutable instruction revisions and private suggestions outside the workspace replica, history, search, rewind, exports, presence and MCP events. The list omits bodies. Only the owner receives the named grant list and proposals. Mutations compare the version the person reviewed. A named grant binds to one membership generation. Removing and reinviting a person or demoting and re-promoting them never restores the old grant. A fresh workspace-wide grant can apply to them independently.

The [personal installation](../worker/subscriptions.ts) pins the definition, revision and uninterrupted Run approval. The [team installation](../worker/team-agent.ts) has a separate approval for workspace visibility. A change that removes access invalidates the corresponding approvals before asynchronous cancellation. Revoked jobs cannot regain authority through a stale alarm. A manual or scheduled run must pass the current access checks, including checks before model usage and tool dispatch. See [authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) and [agent security guidance](https://cheatsheetseries.owasp.org/cheatsheets/AI_Agent_Security_Cheat_Sheet.html).

Existing workspace agents remain ordinary replicated pages. All writers can still edit and run those pages. Sage makes no ownership inference from synced authorship and performs no automatic migration. For a controlled transition, pause the old schedule first, make a personal copy, publish the reviewed instructions and separately approve the new job. Existing workspace history remains visible and a writer can still restart the old job. A future migration would need to retire that execution path across ordinary edits, imports, restores and older clients.

## Verification

Run `npm test -- test/agent-sharing.test.ts test/agent-sharing-ui.test.ts test/agent-owner.test.ts test/authorization.test.ts test/directory.test.ts test/encryption.test.ts`. These cover named and inherited access, stale forms, immutable versions, private proposals, accepted transfers, revoked tools, directory generations and reopening encrypted storage.

Before release, repeat with independent test accounts. Have one person publish, another set up private tools, and an unrelated member try a copied link. Check that the publisher sees no private results. Approve a change during a scheduled run and confirm the old instructions remain pinned. Remove Run while an external request is in flight, revoke general visibility on a team job, then restart the Worker. Check the private inbox, workspace answers and provider usage separately. Verify the original page, independent copies and schedules explicitly.
