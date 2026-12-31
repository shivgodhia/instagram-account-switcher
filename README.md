# Account Switcher for Instagram

A Chrome extension that shows your Instagram accounts and switches between them in one click, then reloads the page you're on.

<img src="docs/light.png" width="304" alt="Three accounts, the current one ringed and ticked"> <img src="docs/dark.png" width="304" alt="The same list in dark mode">

## Install

1. Download or clone this repo.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and choose the `extension` folder.
4. Pin it from the puzzle-piece menu. The button shows the photo of whichever account is active.

## Use

- **Click an account** to switch. Keys `1` to `9` and the arrow keys work too.
- **Open it from the keyboard** with `Alt+Shift+I` (`Option+Shift+I` on a Mac).
- **Add account** opens Instagram's login page. Log in there once and the account joins the list.
- **Remove** an account with the × that appears when you hover over it.

Other open Instagram tabs reload when you switch, so none is left showing the wrong account. A direct message thread opens the inbox instead, because the thread belongs to the account you left.

Logging out on Instagram ends that login for good. To move between accounts, use the switcher rather than logging out.

## Privacy and security

Instagram keeps you logged in with cookies. The extension saves those cookies for each account and puts the right set back when you switch. It never sees your password.

- Saved logins stay in Chrome's local extension storage on your computer. The extension only talks to Instagram and its image servers.
- That storage is **not encrypted**. Anyone who can read your Chrome profile folder could use the saved logins, so don't install this on a shared computer.
- To cut off a saved login, log out of that session in Instagram under Accounts Center, Password and security, Where you're logged in.

## Development

There is no build step. The tests drive a real Chrome, using a temporary profile and a fake Instagram server. They need `openssl` and `rsvg-convert`.

```sh
npm install
npm test
```

Not affiliated with Instagram or Meta. MIT licensed.
