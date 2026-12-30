# Security policy

## Supported versions

Only the latest release gets security fixes. The installed version offers new versions by itself; a
portable copy says that there is one and has to be replaced by hand.

## Reporting a vulnerability

Please do not open a public issue for a security problem. Report it privately through GitHub:
[Report a vulnerability](https://github.com/cs-demo-studio/cs-demo-studio/security/advisories/new)
(Security tab of this repository, "Report a vulnerability").

Include what you found, how to reproduce it (for example a crafted demo file), and what an attacker
could do with it. Once a fix is released, the advisory is published with credit to you unless you
ask not to be named.

## Scope

Things that are in scope:

- the local server the program runs on 127.0.0.1 (for example a web page that can reach it);
- parsing of demo files, edits files and game files (crashes are bugs; code execution or file access
  outside the folders the program uses is a vulnerability);
- the files a demo makes the program fetch: the download address is written in the demo, which may come
  from a stranger. Only maps, textures, sky pictures, models, sounds and sprites are fetched, only from
  hosts on the internet and never from your own network, and they only go into the program's own folder;
- the update mechanism: updates come from this repository's Releases, and copies from version 3.2.0 on only
  take one that carries the owner's signature. Older copies do not check;
- the web sites with demos: the built-in ones and the ones a person adds (for example a crafted page or
  zip). A site on the internet must not lead the program to your own PC or network;
- sharing a clip: the answer of the browser that the program waits for on 127.0.0.1, the key for the
  clip site that it keeps (encrypted by Windows), and that this key goes to the clip site only.

## Is the download the real one?

The files have no code signing certificate, so Windows cannot tell you who made them. Only download them
from this repository's Releases page. [Is it safe?](https://github.com/cs-demo-studio/cs-demo-studio/blob/main/docs/SAFETY.md#check-the-file) shows how to check a
file, and [Build it yourself](https://github.com/cs-demo-studio/cs-demo-studio/blob/main/docs/BUILDING.md) how to do without ours.
