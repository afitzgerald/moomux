# Security

## Reporting a vulnerability

Report it privately through GitHub: open the repository's **Security** tab and choose
**Report a vulnerability**. Please do not open a public issue for a security problem.

Include the version or commit, the platform (Mac, iPhone, Android, Windows or Linux), the steps
to reproduce, and what an attacker gains.

## What matters most here

Moomux controls coding-agent sessions and types into their terminals, so these areas are in
scope:

- **Pairing.** A `moomux://connect` link or QR code must not connect to an address the user did
  not confirm. Links accept only tailnet addresses, `*.ts.net` names and loopback. Report any
  link that skips the prompt or reaches another address.
- **Rendered content.** The app renders Markdown, Mermaid diagrams and terminal output from
  sessions, which an agent or a repository can write. Report script execution, a way out of
  the rendering frame, or a way to read local data from that content.
- **Links and files.** Report a terminal link or a rendered link that opens a local program or
  file the user did not choose.
- **Session control.** Report a way for a web page, another app or another user on the network
  to send input to a session through Moomux.

## Supported versions

Only the latest release and `main` receive fixes.
