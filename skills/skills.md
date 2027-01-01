# Sage skills for agents

Install the `sage` skill, then connect Sage's MCP server. Talk to Sage only through that server: its other addresses need a browser sign-in.

```sh
mkdir -p ~/.claude/skills/sage
curl -fsS https://sage.tk.gg/api/v1/skills/sage/SKILL.md -o ~/.claude/skills/sage/SKILL.md
claude mcp add --transport http sage https://sage.tk.gg/mcp   # then /mcp to sign in
```

Other agents: save the same file as `sage/SKILL.md` in their skills folder (`~/.agents/skills`, `~/.codex/skills`), and add `https://sage.tk.gg/mcp` as a remote MCP server.

To build tools for Sage, also install [sage-create-tool](https://sage.tk.gg/api/v1/skills/sage-create-tool/SKILL.md) as `sage-create-tool/SKILL.md` in the same skills folder. It includes a working chat plugin with a Settings form and explains when to use a personal connection or a local listener.
