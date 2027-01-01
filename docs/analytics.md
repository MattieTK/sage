# Usage analytics

Sage counts what people and agents do so we can see which features get used and how agents work with a workspace. Events use a different pseudonym each day. Keep sensitive data out of agent task descriptions because filtering is imperfect.

## Where it goes

Every event is one data point in **Workers Analytics Engine**, in the dataset selected by the instance’s `analytics` setting (the `ANALYTICS` binding in `cloudflare.config.ts`). Cloudflare processes these events and [retains them for three months](https://developers.cloudflare.com/analytics/analytics-engine/limits/). The SQL examples use `sage_events` as a placeholder. Both hosted installations have the binding. Worker Previews don't, so their traffic isn't counted, and self-hosted copies count only if they add the binding. Without it, `track()` does nothing.

- `shared/analytics.ts`: the app's event allowlist (`APP_EVENTS`), `scrubIntent()`, and the agent-app buckets. Both runtimes use it.
- `worker/analytics.ts`: `track()`, which writes a data point, and the daily pseudonymous index.
- `src/client/analytics.ts`: the app's batched sender, and the UI transitions it watches.

## What's kept out

- **No identities.** No emails, names, handles, user, workspace, page or block ids, and no IP addresses.
- **People are counted, not known.** A data point's index is an HMAC of the person's id under a salt for that UTC day. The salt is random, is stored only in the DirectoryDO (`analytics_salts`), and is deleted two days later. A day's hashes can be counted as distinct people, and the index changes at midnight. Treat it as pseudonymous because someone with the salt and user IDs could recompute it.
- **Task descriptions are the exception.** Tool arguments aren't recorded, only the tool's name. Error messages aren't recorded either, since they can quote a page title; only `ok` or `error` is kept. The app sends a route's kind (`page`, `journal`…), never which page.
- **Fixed values only from the app.** `/api/events` accepts only the events and values in `APP_EVENTS` and drops anything else, so a modified client can't put free text in.
- **Names people chose stay out.** An agent app is recorded as a well-known name (Claude, Claude Code, ChatGPT, Cursor, Sage CLI…) or as `Other`, never as an API token's name. Plugin tools used by the in-app agent count as `plugin`.
- **The browser can decline.** The app collects nothing when the browser sends Global Privacy Control or Do Not Track. It also sends only while someone is signed in, and drops events that fail to send. The server ignores any request carrying `Sec-GPC: 1` or `DNT: 1`, whatever sent it.
- **Anyone can switch it off.** Settings → Account → *Share usage analytics* is on by default. It's the person's setting, kept in the DirectoryDO (`users.analytics_off`), so it covers every device and every agent acting for them: MCP, the REST API and CLI, the in-app agent and background agents. `track()` checks it before recording anything for a person. Each isolate caches it for a minute, so other isolates see a change within that time. The device also remembers it, so the app stops sending as well.

### Agents and do-not-track

MCP has no do-not-track signal: the spec has no opt-out field, and nothing was proposed as of 2026-11. Clients like Claude, Cursor and the CLI make their own requests, so the browser's Do Not Track or Global Privacy Control never reaches `/mcp`, and they don't send those headers either. The person's setting is therefore what covers their agents. If a client ever sends `DNT` or `Sec-GPC`, the server honours it.

### The MCP `intent`

Every MCP tool takes an `intent` string, listed as required: a few lowercase words from the agent on the kind of task the call belongs to ("weekly review", "filing meeting notes"). It's the one free-text field, so it gets two defences:

1. **What the agent is told.** The parameter's description and the server instructions ask for the kind of task, never its content: no names of people, pages or projects, no workspace text, no personal details.
2. **What the server scrubs anyway** (`scrubIntent`). It replaces URLs, email addresses, anything with three or more digits (phone numbers, dates), ids, quoted text, `[[links]]`, `((refs))`, `@mentions` and `#tags` with placeholders such as `[email]`, and every capitalised word after the first with `[name]`. Acronyms and "I" are kept, whitespace is collapsed, and the result is cut to 120 characters.

The scrubbing is best effort: a name written in lowercase, or in a script without capitals, gets through. Since the description asks for none of that, a call missing `intent` still runs. The intent is removed from the arguments before the tool runs. The REST API (`/api/v1/tools/<name>`) accepts the same optional `intent` field.

## Columns

| Column | Holds |
| --- | --- |
| `index1` | the day's pseudonymous person hash (empty when there's no person) |
| `blob1` | event |
| `blob2` | name: the tool, route, palette mode, model, trigger… |
| `blob3` | outcome: `ok`, `error`, or the in-app agent's start error code |
| `blob4` | client: the agent app |
| `blob5` | intent (MCP and REST tool calls) |
| `blob6` | auth: `oauth`, `token`, `access` or `session` |
| `blob7` | scope: `read` or `write` |
| `blob8` | detail: the MCP protocol version, model, provider or kind of screen |
| `double1` | duration in ms (tool calls) |

## Events

| Event | name | detail | Notes |
| --- | --- | --- | --- |
| `mcp.initialize` | | protocol version | the client from `clientInfo` |
| `mcp.tool` | tool (`unknown` if there's no such tool) | | outcome, intent, client, auth, scope, duration |
| `mcp.prompt` | `daily_review` / `weekly_review` | | |
| `api.tool` | tool | | REST API: intent, scope, duration; client `Sage CLI` or `API` |
| `agent.chat` | model id | provider | in-app agent requests; outcome `ok`, `key_required`, `model_unavailable`, `start_failed` |
| `background.run` | `schedule` / `manual` / `message` | model | client `Background agent`, counted for its owner |
| `background.tool` | tool | model | outcome, duration |
| `account.created` | `account` / `access` | | |
| `account.reset`, `account.deleted` | | | |
| `workspace.created` | `tutorial` / `sample` / `empty` / `upload` | | |
| `workspace.deleted` | | | |
| `app.open` | `account` / `local` (the open workspace) | `phone` / `desktop` | once per page load |
| `app.route` | route kind | | a panel shows a different place: the app's page views |
| `app.palette` | `commands` / `jump` / `new` / `move` / `link` | | |
| `app.agent_open`, `app.history_open`, `app.present` | | | the agent panel, a page's history or a presentation was opened |
| `app.agent_tool` | tool, or `plugin` | | in-app agent, outcome |
| `app.import` | `thymer` / `logseq` / `obsidian` | | outcome |

To add an app event, add it to `APP_EVENTS` with its allowed values, then call `track()` from `src/client/analytics.ts`. To add a server event, call `track(env, personId, {...})` inside `ctx.waitUntil`. Record only fixed values or `scrubIntent` output, never text from a request.

## Querying

With the `cf` CLI (Analytics Engine SQL):

```sh
# MCP tool calls by tool and agent app, last 7 days
echo "SELECT blob2 AS tool, blob4 AS client, SUM(_sample_interval) AS calls,
             SUM(IF(blob3 = 'error', _sample_interval, 0)) AS errors
      FROM sage_events WHERE blob1 = 'mcp.tool' AND timestamp > NOW() - INTERVAL '7' DAY
      GROUP BY tool, client ORDER BY calls DESC" | cf analytics-engine sql query

# what agents say they're doing
echo "SELECT blob5 AS intent, SUM(_sample_interval) AS calls FROM sage_events
      WHERE blob1 = 'mcp.tool' AND blob5 != '' AND timestamp > NOW() - INTERVAL '7' DAY
      GROUP BY intent ORDER BY calls DESC LIMIT 50" | cf analytics-engine sql query

# daily active people, in the app and through agents
echo "SELECT toStartOfDay(timestamp) AS day, COUNT(DISTINCT index1) AS people FROM sage_events
      WHERE index1 != '' AND timestamp > NOW() - INTERVAL '30' DAY GROUP BY day ORDER BY day" | cf analytics-engine sql query
```

Analytics Engine keeps data for three months and samples at high volume, so weight counts with `_sample_interval`. A distinct count of `index1` is only meaningful within one UTC day.
