- The Claude Code plugin now starts Guard from your home folder. npx looks in the folder it starts in first, so an open
  project could run its own copy in Guard's place, or have npm ask another registry for it. That can still happen when
  your home folder is itself the project, and a Guard of the same version installed in your home folder is used.
- If your assistant starts the MCP server with `npx -y clotr-guard mcp`, updating Guard doesn't change that line, and
  an open project can still run its own copy through it. Install Guard with `npm install -g clotr-guard` and put the
  snippet from `clotr-mcp --print-config claude` in its place, with your assistant's name instead of `claude`. The
  README no longer suggests the npx line.
