---
description: Read again the skills below the launch folder on the next search
disable-model-invocation: true
allowed-tools: Bash(node:*)
---
!`node "${CLAUDE_PLUGIN_ROOT}/scripts/update-skill-routes.js" "${CLAUDE_PLUGIN_DATA}"`

Tell the user the line above in one sentence and do nothing else.
