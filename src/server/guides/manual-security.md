---
title: BotDepot Security
summary: Access and login, the rights of agents, scripts and network access of replies and previews, outbound connections, and stored data.
---

# Security

BotDepot is for one user. Anyone who gets in can do what you can do on every connected machine: there are no roles and no read-only access. Guide `manual-settings` says how to change the settings named here.

## Access

| Listener | Who can reach it |
|---|---|
| `127.0.0.1` (default) | Programs on this machine, other local users included. They still need the token. |
| Network address, HTTPS | Machines on that network. Traffic is encrypted. |
| Network address, plain HTTP | Machines on that network. The token, the login cookie, and all sessions can be read on the way. Use it only inside a VPN or a similar trusted network. |

- **Token:** it is the only key. The login link and the remote attach command contain it, so share neither. The server does not limit login tries: keep the generated token, or use at least 16 characters.
- **Logged-in browser:** it stays logged in for 400 days, and there is no logout. To log out every browser, change the token and restart.
- **Login cookie:** page scripts cannot read it, and it does not contain the token. Browsers send it to every port of the same host name, so another web server there could use it on BotDepot.
- **Other websites:** a site you visit cannot use your login, embed BotDepot, or reach a loopback server through a host name of its own.
- **HTTPS certificate:** BotDepot makes its own, so the browser warns about it. `attach` does not rely on that: it checks the certificate's fingerprint, part of the attach command, before it sends the token.

## Agents

- **Rights:** an agent runs as you, on the machine where it was started. BotDepot does not sandbox it. To limit an agent, run it and BotDepot in a container, a virtual machine, or another user account.
- **Permission prompts:** they come from the agent, and BotDepot shows them. What an agent does without asking never appears. BotDepot allows its own tools for showing content and for team chat without a prompt, and what you list in `permissions.allow`.
- **Prompts are no wall:** an agent that can run commands can also read the token, and with it do anything you can in BotDepot, such as answer prompts or use other sessions.
- **Team chat:** linked agents can prompt each other, so text that misleads one can reach the others. Post and time limits stop endless exchanges.
- **Attached machines:** attaching connects both ways. Users of the server can prompt the agent and read any file your account can read on that machine, and the agent there gets the server's token. Attach only between machines you trust equally.
- **Turning off launching:** it stops browsers from starting agents, but it is no protection: any logged-in browser can turn it on again.

## Replies and files

Agents can be misled by what they read, so BotDepot treats what they write as untrusted.

| Content | Runs scripts | Loads from the network |
|---|---|---|
| Replies and Markdown documents | No, except animations | Images from any site, without a click |
| Animations | Yes, without a click | Scripts, styles, and fonts from jsDelivr, unpkg, and cdnjs |
| HTML files in the file viewer | Yes, when opened | The same |
| Submitted HTML pages, in their own tab | Yes, when opened | Anything over `https:` |

- **Scripts are kept apart:** they run in a sandboxed browser frame or tab that cannot use your login, call BotDepot, or read your files or its pages.
- **Data can still leave:** a remote image tells its site your IP address, and its address can carry data the agent has read. A submitted HTML page can send what it holds to any site. Animations and HTML previews cannot do so in Chrome and other Chromium browsers from version 152; other browsers leave WebRTC open.
- **Looks can deceive:** a page or animation can imitate a login form. Type no secrets into one. A faulty script can also freeze the tab.
- **File links:** they open any file the agent's account can read, also outside the session's directory. Opening one shows it to you only.

## Outbound connections

The server makes none to the internet and sends no usage data. Agents make their own, such as to their model provider. Your browser connects to:

| Site | When |
|---|---|
| `registry.npmjs.org` | You open About, to check for a new version |
| `cdn.jsdelivr.net` | An animation comes into view, to load the animation library |
| jsDelivr, unpkg, cdnjs | An animation or HTML file asks for a library |
| Any site | A reply shows an image from it, or you open a link or a submitted HTML page |

## Stored data

- Settings, the token, the TLS key, and all sessions with their files are stored unencrypted, readable only by your account.
- Sessions stay until you delete them. They can hold secrets the agent saw, and so can an exported session: read it before you share it.
- The browser keeps drafts and view settings, but not the token.
