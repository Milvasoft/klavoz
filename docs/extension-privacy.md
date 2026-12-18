# Privacy policy of the Klavoz Chrome extension

Last updated: December 18, 2026. Publisher: Milvasoft. Contact: [open an issue](https://github.com/Milvasoft/klavoz/issues).

The Klavoz extension lets the owner of a web app try Klavoz tours on that app. It connects to a Klavoz server that **you**
run or choose. Milvasoft does not run that server and does not receive any data from the extension: there is no analytics,
no tracking and no advertising in it.

## What is sent, where and when

Data leaves your browser only when you use a feature that needs the server: a tour, the chat, the connection test or the
server stats. It goes only to the server address you enter in the Connect tab.

- **During an AI tour:** the names and roles of the visible controls, whether a field is filled or empty, headings, short
  messages and dialog texts, the page's path and title, the goal you typed, the steps so far, and the hint of a recorded
  goal when you start its AI tour.
- **In the chat:** the messages typed in it, and the page's path and title.
- **Keys:** the public key with requests to your server; the admin key only when you load the server stats.

The Klavoz server passes the tour and chat data to the AI model provider that its owner set up. What that provider does with
it is covered by the provider's own terms.

## What is not sent

- The values of form fields. The extension only notes whether a field is filled or empty.
- Screenshots, page source, cookies and the query string of the address.

E-mail addresses, long numbers, ids and long tokens in page text are replaced before sending. Other text is not: the name of
a person or company on a button, link, heading or message is sent as it is. Do not run tours on screens whose visible text
must not reach your server or its model provider.

## What is stored in your browser

- Settings (server address, public key, mode, language) and the list of sites you enabled, in Chrome's synced storage. Chrome
  syncs them between your own browsers when sync is on.
- The admin key, the tags and the recorded goals, in local storage on this device only.
- The log of tours, until you close the tab, clear it or close the browser.

Removing the extension deletes what it stored on the device. You can delete tags, goals and logs in the side panel at any
time.

## Site access

The extension runs only on sites where you click **Enable on this site** and accept Chrome's question. **Disable** stops it
there. You can take the access back at any time in Chrome's extension settings.

## Limited use

Data is used only to show the tours and answers you ask for. It is not sold, not used for advertising or credit decisions,
and not shared with anyone except the server you set up and the model provider that server uses. The use of information
received from Chrome APIs follows the Chrome Web Store User Data Policy, including its Limited Use requirements.
