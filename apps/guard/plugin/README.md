# Clotr Guard plugin for Claude Code

This plugin adds Clotr Guard's prompt check to Claude Code. Each prompt is checked on your device before it's sent,
and one holding a credential is stopped with its kind. Send it again within two minutes with the
same findings to send it anyway. A new finding pauses it again.

It runs Guard through npx, so it needs Node.js 20 or newer and no global install. The hook names the Guard version it
was built with, and npm downloads that version into its cache the first time. That first download can take longer
than the hook's 15 seconds, and Claude Code lets the prompt through unchecked when a hook takes longer than that, so
warm the cache once:

```text
npx -y clotr-guard@0.1.8 --version
```

The hook starts npx in your home folder. npx looks in the folder it starts in first, so in your project it could run a
copy of Guard the project brought along, or ask the registry the project's `.npmrc` names. Run the line above from
your home folder for the same reason. If your home folder is itself the project, that can still happen. A copy of the
same Guard version installed in your home folder is used in place of a download.

To try it from a clone, start Claude Code with `claude --plugin-dir apps/guard/plugin`.

The plugin has the prompt check only. `clotr-guard setup claude` adds the file-read, Bash and MCP tool-call checks as
well, so use one or the other, since both together check each prompt twice. The full Guard docs are in
[apps/guard](https://github.com/clotr-app/clotr/tree/main/apps/guard#readme).
