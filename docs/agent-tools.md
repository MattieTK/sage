# Agent tools for a public release

Keep one Sage tool registry across installations. Improve the search and reading tools most runs use. Let people add browser tools through reviewed plugins and personal integrations through Connections. A saved recipe groups approved GitHub reads into a single result for chat or a personal agent. Arbitrary plugin JavaScript must stay out of the Worker that holds everyone's data.

## Try the recent-content search

“Which posts published this week mention Launch?” needs two different tests. First select the posts by their publication date. Then look for the subject in each page's title, properties and outline, including lines written earlier. Use `get_workspace_overview` if the collection or date field is unknown. Given a collection called Posts with a Published date field, one `search` call can perform both tests.

```json
{
  "within_pages": "@Posts.Published=thisweek @sort=Posts.Published:desc",
  "query": "\"Launch\" OR @linkto=\"Launch\" OR #launch",
  "limit": 10,
  "intent": "finding references"
}
```

In the CLI, try `node cli/sage.mjs call search '{"within_pages":"@modified_at=thisweek","query":"Launch"}'`. That finds pages **edited** this week. A workspace may represent publication with its own date or status field. If neither exists, say what was measured. A page edit, a comment and a publication are different events.

- `searchedPages` is the size of the selected set. `total` counts distinct matching pages across that entire set. Each result has an ID, title, collection, modification time, up to four relevant properties, a `matchedPage` flag for a match on the page itself, a `matchingLines` count and up to two recent matching excerpts with line IDs. Check `get_page` before editing or quoting text outside an excerpt.
- The page query controls ordering and archive visibility. Trashed pages stay out. The inner query is evaluated on the page and on each line separately. Words split across different lines don't form a phrase. Comments, attachment contents, private agent histories and external sites are outside this search. Use `list_comments` for discussions. Use `get_backlinks` for all incoming links including archived sources and a sample of unlinked mentions.
- The default is ten matching pages, at most twenty, with a 20,000-character budget for serialized rows. When `nextOffset` is present, repeat the same request with that value in `offset`. Pagination reads the current replica. Edits can move results between calls. A plain `search` without `within_pages` keeps its original flat result shape.

[The fixture](../test/pagesearch.test.ts) exercises a single read-only call over 48 date-selected pages. It returns three matches under 2,000 JSON characters, including a property match, a plain mention near the end of a long line and a page with 55 matching lines. A list followed by one page read per candidate would cost 49 tool calls. That is a comparison of two explicit strategies. No production session, model cost or end-to-end latency was measured. The new path still scans candidate content in the current Store. It does no remote fan-out and creates no extra index.

## Coverage and remaining gaps

The [registry](../shared/tools.ts) has 39 definitions, including 15 marked read-only. A read-only annotation describes the effect on Sage, and by itself gives no permission to contact another service. The [chat allowlist](../src/ai/chat-access.ts), [background tool selection](../worker/background-agent.ts) and [workspace dispatcher](../worker/workspace-do.ts) determine availability. The numbers below describe this revision.

| Surface | Available | Important boundary |
| --- | --- | --- |
| Chat, Read only or Suggest | Ten workspace reads. Suggest adds a restricted `add_comment`. | Browser replica. No plugin or personal service calls. |
| Chat, Edit | Native tools and approved plugin tools. A synced workspace adds connection and web support. | Personal grants apply separately. Chat asks before a write, plugin or web call after listing personal tools. |
| Personal background run | Workspace reads, granted websites and two personal connection tools. | Private output. External writes may be possible if separately authorized. |
| Workspace background run | 36 native tools, including workspace edits. | No connections, browser code execution or web access. |
| Remote MCP, REST and CLI | 13 workspace reads or 36 native tools with write access. Owner-approved `web_fetch` adds one. | One workspace per grant, current role enforced. No personal connections. |

| Job | Ship and document | Improve next |
| --- | --- | --- |
| Find, read and cite | Overview, search, list pages and collections, page, journal, backlinks, recent changes and slides | Add subtree reads, stable cursors and a compact backlink mode. Large `get_page` responses include the whole outline, open comments and default backlinks. Background output is cut at 24,000 characters. A partial read must never authorize a whole-page rewrite. |
| Write and review | Page and block edits, tasks, schedule, comments, suggestions, archive, trash, tags and artifacts | Keep the revision check for replacements. Add revision-aware previews for bulk operations. Keep `set_property` for compatibility but teach `update_page` for multiple fields. |
| Structure and administration | Create collections, add fields and views | Missing schema edits, version reads, attachment retrieval and file usage deserve separate designs. Keep account, grant, secret and billing changes in the UI. |
| Extend and integrate | Plugin inspection and disabled saves, anonymous website reads, personal MCP discovery and invocation, event export | A separate permission for plugin authoring would let ordinary writers avoid distributing code. Make outbound schema discovery selective. Sixteen approved tools can already return more schema than a background turn can read. |

There are two expensive loops. Repeated page reads cost tool round trips and may require model follow-ups. Repeated external calls also recheck remote discovery and, for GitHub, repository identity. Keep those checks. Prefer one bounded provider list operation and fetch details only for unresolved items. `get_recent_changes` is useful for authorship, with a server scan capped at 2,000 grouped records. The browser fallback uses page timestamps and the last editor. Neither supplies a complete publication log.

For evaluation, run the same synthetic tasks with identical data, model and reasoning settings. Include an absent topic, an archived hit, stale revisions, a duplicated page title and permission revocation mid-run. Compare correct citations and omissions first, then tool calls, model requests, input/output tokens, duration, retries and truncated results. Retain only aggregate counters in production following [analytics](analytics.md). Current analytics cannot reconstruct an individual run. This follows [Anthropic's guidance on evaluating and consolidating tools](https://www.anthropic.com/research/writing-tools-for-agents).

## What someone can install today

Ask Edit chat to call `get_plugin_sdk_docs` with `topic: "agent_tools"`. External clients can also install [the authoring skill](../skills/sage-create-tool/SKILL.md) from `/api/v1/skills/sage-create-tool/SKILL.md` alongside [the index](../skills/skills.md). It includes a runnable plugin with a generated Settings form. [Plugin tests](../test/plugins.test.ts) load that exact example, change a setting, invoke the tool and unload it. Built-in names are reserved and a second plugin claiming the same normalized name gets a warning.

1. **Local tools.** A plugin registers tools with `this.agent.registerTool` and settings with `this.settings.define`. The author can save code through MCP. Each person reviews the version under **Settings → Plugins**. A browser plugin can see that person's browser data, runs only with the app open and is available to Edit chat. Even user-scoped settings sync to other members. A plugin's device-only secret uses local storage. Use Connections for credentials needed unattended.
2. **Morning GitHub review.** Connect GitHub in **Settings → Connections**, create a personal agent, select one to ten repositories, grant `list_pull_requests` and optionally `pull_request_read`. Request a compact list of open PRs with URLs and a separate note for any repository that could not be checked. Test with **Run now**, then enable the morning schedule. The private inbox lets the person publish reviewed text. [Connections](../worker/connections.ts) verifies repository names and numeric IDs at approval and invocation.
3. **GitLab and custom services.** Deployed Sage accepts a trusted, public HTTPS Streamable HTTP MCP URL and optional bearer token. It has no dedicated GitLab OAuth flow or project checks. [GitLab's MCP documentation](https://docs.gitlab.com/user/model_context_protocol/mcp_server/#authentication) describes OAuth and fine-grained tokens with MCP Execute plus resource permissions. Evaluate `/api/v4/mcp` on a test project before offering a preset. Confirm token transport, discovery size and project restrictions, then add a reviewed adapter for OAuth, read-only headers and project identity. A custom server's hints are untrusted. No GitLab interoperability test has run here.
4. **Local tooling.** [MCP events](mcp.md#event-agents) deliver a shared instruction snapshot to a listener. A locally configured command can invoke any service the person authorizes. Start with a read-only Sage token, keep the command outside the payload and deduplicate event IDs. A successful poll says nothing about completion.

## Saved recipes for unattended reads

Connect GitHub in **Settings → Connections**. Open a saved personal agent, expand **Tools** and choose **Add recipe**. In Edit chat use **Settings → Connections → In-app chat**. Each starts with independent permissions. The default definition below lists open pull requests. To reuse a definition, choose **View or paste a recipe**. Check its operation and returned fields, choose a connection, enter one to five repositories as `owner/repo`, and select the result limit. Review and save the agent or chat tools. No direct tool checkbox is required. For example, give a personal agent the instruction “Use review_open_prs to summarize open pull requests. Group them by repository, link to each PR and mention any failures.” Try **Run now** before enabling a schedule.

```json
{
  "version": 1,
  "name": "review_open_prs",
  "provider": "github",
  "operation": "list_pull_requests",
  "settings": [
    { "key": "repositories", "type": "approvedRepositories", "maxItems": 5 },
    { "key": "limit", "type": "integer", "min": 1, "max": 20, "default": 10 }
  ],
  "select": ["number", "title", "html_url"]
}
```

The [create-tool skill](../skills/sage-create-tool/SKILL.md) explains the format. An agent can propose JSON. Only a signed-in user can save an installation. The form accepts up to four named recipes, each using either `list_pull_requests` or `list_releases` on the built-in read-only GitHub connection. The fixed argument sets follow the [GitHub MCP server reference](https://github.com/github/github-mcp-server#tools). A custom server claiming the same operation cannot be substituted.

- **Approval.** [The validator](../shared/recipes.ts) allows only the settings and scalar fields defined for that operation. [The workspace](../worker/workspace-do.ts) binds the user's connection, discovered tool version and numeric repository identities to the private subscription. The full normalized definition and settings participate in runtime identity. Editing them starts a fresh private history. The previous results stay in the subscriber's inbox. Copies and shared definitions have no recipe bindings.
- **Execution.** `list_connected_tools` advertises installed recipes first under `sage.recipes`. Use `call_connected_tool` with the recipe name and `arguments_json: "{}"`. The model cannot supply additional arguments, credentials, URLs or code. A recipe grants no direct call to the underlying tool. Separately approved direct tools retain their own scopes. [The executor](../worker/recipes.ts) makes one read per repository, rechecking authority before each dispatch and before returning results. Existing MCP discovery, repository identity and workspace web request limits apply to every underlying tool call.
- **Limits.** There are up to five sequential reads, each with the normal [MCP transport limits](../worker/remote-mcp.ts). New dispatches stop after 30 seconds. A call in flight can finish later. The first page returns at most 20 items per repository with a 3,200-character budget for serialized rows per source. `limited` tells the agent when results may be incomplete. Results are untrusted. A failed read, incompatible response, or truncated JSON source is reported separately. Revocation of the installation discards the entire batch.
- **Verification.** [Recipe tests](../test/recipes.test.ts) exercise the skill example, bounds and validation. [Workspace tests](../test/agent-owner.test.ts) cover restart, isolation, stale identities, direct-call denial and changing the installation during a read. These are synthetic checks. Verify both operations on a test GitHub repository before rollout.

## Next extensions

Add a reviewed provider adapter for each new service, keeping authentication and resource checks in Connections. Give each adapter a closed set of operations, typed settings, explicit call limits and per-source errors. Keep untrusted server hints outside permission decisions. See the [MCP tools specification](https://modelcontextprotocol.io/specification/2026-07-28/server/tools) and [security guidance](https://modelcontextprotocol.io/docs/2026-07-28/tutorials/security/security_best_practices).

For agent-to-agent delivery, add recipient-approved subscriptions with an explicit source, allowed fields and destination. Carry a correlation ID, event ID, expiry and bounded hop count. Persist deduplication and run submission together. Keep the recipient's own grants and budget. Block cycles and private-to-shared forwarding without review. Test repeated delivery after eviction and a two-agent loop. An interrupted external write needs a status check or human decision.
