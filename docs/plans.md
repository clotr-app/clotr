# What's next for Clotr

This is what I plan to work on through October 2027, and what Clotr won't turn into. The order can change, and things
can slip, since one student builds all of it. A release comes when its fixes are done and
reviewed, as [VERSIONING.md](project/VERSIONING.md) describes, and each one's notes go in [CHANGELOG.md](../CHANGELOG.md).

## What I'm working on

New work goes to Clotr Guard first, the part that checks what your coding assistant gets to see.
The browser extension keeps getting fixes and new AI chat sites next to it. The VS Code and JetBrains plugins are still
there, and they follow Guard instead of getting features of their own.

A lot of the work goes to the reports people send. A missed detail or a false alarm gets a test that fails first, then
the fix, and when an AI chat site changes its page and Clotr stops seeing the message box, fixing that comes before
anything new.

Clotr only runs on AI chat sites I've checked, so new ones get added when people ask for them and I can test them.

On detection, Clotr has caught UK, Canadian and Australian addresses and numbers since 1.3.0. Ireland's PPS number and
New Zealand's IRD and NHI numbers have joined them. Reading details written in Portuguese and then French comes after
the Guard work.

Clotr already runs in Chrome, Edge, Brave and Firefox. I'm not working on other browsers or phones right now, and Clotr
for Windows isn't offered anymore.

For workplaces, the policy file in [team-rollout.md](team-rollout.md) already lets an office set Clotr up for everyone.
I want to make that easier to do for a small office without an IT department.

## What Clotr won't do

- Send what you type anywhere. There's no server and no account, and a test looks for network code in every change.
- Run an AI model to decide what's private. The checks stay readable patterns in `extension/engine/`.
- Run on every website by default. Outside the built-in AI sites, it only runs where you add a site yourself or turn
  on "Everywhere I type", which starts off.
- Carry ads, or sell or share data about the people using it.
