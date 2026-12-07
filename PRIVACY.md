# Privacy policy

_Capture Kit Chrome extension. Last updated 7 December 2026._

**Capture Kit does not collect, sell or share any data.** It has no server, no
account, no analytics and no telemetry. The one thing it ever sends is a
capture you choose to send with **Send to receipts**, to an app you set up
yourself (below). Until you set that up, nothing leaves your computer.

## What it handles, and where it goes

When you take a capture, Capture Kit reads the current tab's pixels, the
page's address and title, and the console messages and failed network requests
it recorded on that page. From those it makes a screenshot (or a clip sheet)
and a text report, and writes them to:

- the folder you chose in Settings, or your Downloads folder if you chose none;
- your clipboard, so you can paste them.

That is the only place they go unless you press **Send to receipts**.

## Send to receipts (off unless you set it up)

If you paste an app address and a receipts key in Settings, the result tab
shows **Send to receipts**. Pressing it sends that one capture's image, the
page's title and the site's address (only `https://site`, never the rest of
the link) to the app you named. The report, console messages and network
requests are never sent. Nothing is sent automatically. The key is kept in
Chrome's local extension storage on this computer only and is not synced.
"Forget" in Settings removes it.

To point console errors at your original source files, Capture Kit may fetch
the source maps of the page you are capturing, from the same site that served
the page's scripts. That request goes to the site you are already on and is
not sent anywhere else.

## Stored on your computer

- Your settings, in Chrome's extension storage (synced by Chrome to your other
  devices if you have Chrome sync turned on, like any extension's settings).
- The receipts address and key, if you set them, in local extension storage
  (not synced).
- The output folder you chose, stored locally so captures can keep writing
  there.
- The last report, kept until the browser closes so "Copy last report" works.

## Secrets in reports

Common secret formats that show up in console messages or request URLs (API
keys, access tokens, auth headers) are replaced with `[REDACTED]` in the report
text before it is saved. Screenshots show whatever was on screen, so check them
before sharing.

## Contact

Questions or issues: open an issue at
https://github.com/adamsemien/capture-kit/issues.
