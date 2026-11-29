# skill-router

An agent that reads [Agent Skills](https://agentskills.io) keeps the installed skills'
descriptions in its context, in every session, so each skill added costs context before any work
starts. Claude Code also shows no skill stored inside another skill's folder.

skill-router is an MCP server that lets the agent search the installed skills by the words of its
task and load only the ones it needs, nested ones included. Under Claude Code its plugin also lists
the skills by name alone, which is where the context is saved; under another client the router
adds the search and the nested skills.

## Installation

Node.js 20 or later; nothing else.

### Claude Code

```sh
claude plugin marketplace add ssoft-ai/marketplace
claude plugin install skill-router@ssoft-ai
```

The plugin loads both tools into every session, reminds the agent on each request to search the
skills before any other tool, and shows in the console which skills were found and loaded.

Its option `skill_names_only`, on by default, lists every skill by its name alone, unless the
project's settings already set `skillListingMaxDescChars` or `skillListingBudgetFraction`. It
writes that key into `<project>/.claude/settings.local.json` while a session of the project runs.

| Case | Effect |
|---|---|
| a session killed before it ends | the key stays until the next session of the project ends, or, once the plugin is uninstalled, until it is removed by hand |
| the router fails to start | skills stay listed by name with nothing to search them; turn the option off in the plugin's options |

### Codex

```sh
codex plugin marketplace add ssoft-ai/marketplace
codex plugin add skill-router@ssoft-ai
```

The router learns the session's folder from the `sandboxCwd` Codex sends with each tool call; the
router has not been checked with a model under Codex.

### Another MCP client

Register a local server started by `node <clone>/server.js <folder>...` over standard input and
output. Started with no folder and outside an agent's plugin, the router switches itself off: it
offers no tools and names the reason on standard error.

## How it works

```mermaid
sequenceDiagram
    participant A as Agent
    participant R as skill-router
    A->>R: initialize
    R-->>A: instructions, ending with the tree of nested skills
    A->>R: search_skills("commit message")
    R-->>A: matching skills, best first
    A->>R: load_skill("commit-rules")
    R-->>A: the skill's instructions and folder, the skills inside it
```

- `search_skills` takes the task in a few English words and returns the matching skills, best
  first, each with its folder and description.
- `load_skill` takes a folder from a search, a load or the tree, and returns the skill's
  instructions, its full folder, and the skills stored inside it; it loads nothing but an
  installed skill.
- The server's instructions end with the tree of skills stored inside other skills' folders, so
  the agent can load a nested skill a search did not find.

The agent's own skill loading keeps working beside the router. The router's own cost is the
descriptions of its two tools, its instructions with the tree, at most 4096 characters under the
plugin by default, and the reminder on each request.

## Search

| A skill | |
|---|---|
| ranks by the words of the query in its name, description and instructions | in that order of weight; a word few skills write weighs more |
| is found by an abbreviation or its full form alike | `PR` and `pull request`, `k8s` and `Kubernetes` |
| written in another language | is found only by the English words it contains; the agent writes English queries |

## Where it looks

The router reads the skill folders of the agent it is installed in, and no other agent's:

| Installed in | Folders |
|---|---|
| Claude Code | `.claude/skills` in the managed settings folder (`C:\Program Files\ClaudeCode`, `/Library/Application Support/ClaudeCode`, `/etc/claude-code`) |
| | `~/.claude/skills` (`$CLAUDE_CONFIG_DIR/skills`), the claude.ai skills of the account included |
| | `.claude/skills` in the launch folder, in every folder above it up to the repository root, and in every folder below it but `node_modules`, folders whose names start with a dot, and links to folders |
| | `.claude/skills` in each folder added to the session, such as with `--add-dir` |
| | the skills of every plugin Claude Code loads |
| Codex | `.codex/skills` in the session folder and every folder above it up to the repository root |
| | `~/.codex/skills` (`$CODEX_HOME/skills`), `~/.agents/skills`, and the `.system` folder of `~/.codex/skills` |
| | the admin folder: `%ProgramData%\OpenAI\Codex\skills` or `/etc/codex/skills` |
| | the skills of every enabled Codex plugin |
| | `.agents/skills` in the repository root and every folder down to the session folder |

Each call reads the folders again, so a new skill is found at once. Under Claude Code the
`.claude/skills` folders below the launch folder are the exception: they are found once per
session, from its start, and again after `/skill-router:update-skill-routes`. Skills sharing a
name are returned together under it, in the order of the table and, within a row, of the
folders the row names; a skill reached through a link stands at the first folder linking to it,
and a copy whose description an earlier copy shares is listed under that one. Claude Code
itself lists one of them, and a skill of an added folder beside it. A folder listed in
`permissions.additionalDirectories` is read for no skill, as Claude Code reads none there.

## Limits

- A skill sharing no word with the query is reached only through the agent's own listing, the
  tree, or a load of the skill holding it.
- Under Claude Code a `.claude/skills` folder made below the launch folder during a session is
  found after `/skill-router:update-skill-routes`, which every running session of the plugin
  heeds. The walk below stops after 200000 entries; the first search or load of a session, and
  the first after the command, waits for it, which takes longer in a large folder such as a home
  folder.
- Under Claude Code the tree in the instructions holds no skill of a `.claude/skills` folder below
  the launch folder: the walk that finds them ends after the instructions are sent.
- Under Codex the tree in the instructions holds the user's, the system's and the plugins' skills
  alone: Codex names the session's folder only in a tool call, after the instructions are sent.
  When Codex sends no `sandboxCwd`, a search returns no project skill and says so.
- Under Codex the router takes the Codex home from `CODEX_HOME`, or `~/.codex`, and switches
  itself off, naming both folders on standard error, when its plugin is installed under another.
- `load_skill` returns a skill's text: it substitutes no `$ARGUMENTS` or `${CLAUDE_SKILL_DIR}`, for
  which the full folder it returns stands, and applies none of the frontmatter settings, such as
  `allowed-tools` or `model`, that Claude Code's own Skill tool applies.

## Settings

| Setting | Effect |
|---|---|
| `skill_names_only` | the Claude Code plugin's option, see [Claude Code](#claude-code) |
| `--agent claude-code` or `--agent codex`, the first arguments to `server.js` | the agent whose folders of [Where it looks](#where-it-looks) are read; each agent's plugin passes it |
| folders given as arguments to `server.js` | replace the folders of [Where it looks](#where-it-looks) |
| `SKILL_ROUTER_INSTRUCTIONS_LIMIT` | the most characters of the instructions; the tree is cut from its deepest levels to fit, and kept whole when unset |
| `SKILL_ROUTER_DATA_DIR` | the folder where `/skill-router:update-skill-routes` leaves its mark; the next search walks below the launch folder again once the mark changes; the Claude Code plugin maps it to its data folder |

## Licence

[MIT](LICENSE.md).
