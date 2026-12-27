- Running setup again keeps `--personal-details`, `--unattended` and `--min-severity low` and tells you it did. They
  used to be dropped without a word. If your hooks had `--min-severity high`, setup goes back to medium and says so,
  and typing the option again brings it back. Setup for the Git hook keeps `--personal-details` too.
  To drop an option, add `--no-personal-details`, `--no-unattended` or `--min-severity medium`.
- Clotr for JetBrains can't turn these options off yet, because it names one to Guard only when it's on. Run
  `clotr-guard setup claude --no-personal-details` to turn personal details off, or
  `clotr-guard setup claude --min-severity medium` to go back from low, with your assistant's name in place of `claude`.
