# Documentation

| Directory | Question | Contents |
| --- | --- | --- |
| [adr/](adr/) | **Why** did we choose this? | Decisions of this repository; org-wide ones go to [frostyard/core](https://github.com/frostyard/core) |
| [design/](design/) | **How** does it fit together? | Living documents on the current architecture |
| [specs/](specs/) | **What exactly** is the contract? | Precise, testable definitions, changed only with the code |
| [plans/](plans/) | **When, in what order** do we build? | Phased plans |

[org-adrs.md](org-adrs.md) lists the organization's decisions that bind this repository.

## Index

- Decisions: [0001 — Keep the repository free of symlinks](adr/0001-keep-the-repository-free-of-symlinks.md).
- Design: [overview](design/overview.md), how a connection works, who may do what, and the files.
- Specs: [managed mode](specs/managed-mode.md), the policy file, enrollment, every call to Incus, and the known gaps.
- Plans: none yet.
- [Tests](testing.md): what each suite covers, and the tests against a real instance.

## Conventions

- A new document starts from its category's `TEMPLATE.md` and gets a line in the index above.
- A new decision gets the next free number in `adr/`.
