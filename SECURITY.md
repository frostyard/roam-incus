# Security policy

roam-incus runs commands in Incus instances with the rights of the user that runs Pi Roam's server. Access to Incus is
as good as root on its host. In managed mode the plugin limits itself; it does not limit that user
([the spec](docs/specs/managed-mode.md#what-it-chooses-not-to-do-and-what-it-cant)).

## Supported versions

The plugin is pre-release. Only the latest version on `main` gets fixes.

## Reporting a vulnerability

Report it privately, through GitHub's private vulnerability reporting for this repository:
<https://github.com/frostyard/roam-incus/security> ("Report a vulnerability"). Do not open a public issue, and never
post credentials, host names or an instance's configuration.

## What to include

- the plugin's version, and those of Pi Roam and Incus
- personal or managed mode
- the impact, and the steps to reproduce it with made-up names

## Scope

Of most interest: managed mode reaching another project, another instance or root; an agent without Work on a machine
reaching it; and Incus configuration or credentials in an error message.
