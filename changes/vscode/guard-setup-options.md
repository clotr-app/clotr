- Setting up Guard again from VS Code now turns personal details off in your assistants' hooks, or goes back from low
  to medium, when your settings say so. The Git hook keeps personal details once it has them. To turn them off there,
  run `clotr-guard setup git --no-personal-details` in the project. When an update moves Guard, Claude Code hooks set
  up with `--unattended` keep that option.
