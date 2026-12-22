# Bringing Klavoz to an existing app

Tagging an existing screen changes attributes only. Do not restyle, rename or restructure the app along the way, except for a control that
Klavoz cannot read (see "Markup it can read" in the skill); list those and fix them as their own change.

## 1. Connect Klavoz, if it is not there

Look for `klavoz` or `@klavoz/*` in the dependencies, or a script tag with `klavoz.iife.js`. If there is none:

- **Server.** It holds the model key; the browser never does. Run `npx @klavoz/server`, or mount
  `createKlavozServer(...)` in the app's own backend when that is Node. Ask the user where it should run if the project
  does not answer it. Keys come from the environment; never write one in a file.
- **React.** Wrap the app in `<KlavozProvider server="...">`, then `<KlavozChat variant="floating" />`, or
  `<ShowMeButton>` next to a chat the app already has.
- **Anything else.** One tag: `<script src=".../klavoz.iife.js" data-server="..." data-launcher></script>`.
- **The app's own AI chat.** Give its model the `show_me` tool from `@klavoz/protocol` and call
  `klavoz.startTour({ goal })` when it is used.

Write two or three sentences about the app as `app.description` in `klavoz.config.json`: what it is for, its main parts,
its special words.

## No map yet? Scan the app

For an app with no tags and no map, start from a draft: run the app locally with test data and
`npx @klavoz/scan --url http://localhost:5173` (add `--login-script ./login.mjs` when it needs a sign-in). It opens the
pages, tabs and menus in a headless Chrome or Edge, never clicks what looks destructive, and writes `klavoz.map.json` with
routes and `open` chains filled in and a suggested name, marked `"suggested": true`, for every control without a
`data-tour`. Treat it as the list to work through in step 2: add each suggested tag to the code (or rename it first),
write every `does` that says TODO, drop `suggested`, and add what the scan cannot see (pages behind roles, dialogs opened
by plain buttons, `needs`). Then run the check.

Add `--src src` and it writes the suggested tags into the code itself. It prints the diff and, without a terminal to ask
in, writes only with `--apply`: look at the diff first, on a clean working tree. It then lists what it could not place
and the tags that did not reach the page, usually because a shared component does not hand `data-tour` on; do those by
hand. Leave `--describe` (a model writes each `does`) to the user, since it needs their key and sends code to that model:
you have the code in front of you, so write them yourself.

## 2. Tag and map, from the outside in

Start from the router and the layout, not from a search for buttons.

1. **Navigation:** every sidebar, top bar and user menu item. Often one shared component: add a `tour` prop there.
2. **Each page:** its tabs and its main actions, usually at the top right of the page.
3. **Dialogs and menus:** the control that opens it, then the actions inside.
4. **Forms:** scope, fields, save button, requirements, `goalReached()`. Begin with the forms people ask support about.

Write the map entry together with each tag, while its route and opener are in front of you. Large app: one area at a
time, running the check after each.

Shared components (`Button`, `Tab`, `MenuItem`) must let `data-tour` through to the DOM element. Fix it in the component,
once.

## 3. Try it

Ask questions from a page where the answer is not visible, in the users' own words and language: "How do I download my
data?" from the start page. Each step should point at the next control of the `open` chain.

When it goes wrong:

| What you see | Look at |
|---|---|
| Goes to the wrong page, or says it does not exist | The `does` text: are the user's words in it? Then `route` and `open`. |
| Reaches the page, then stops | The tag is missing, on a wrapper, or the control is disabled or hidden. |
| Points at Save too early | `setRequirements` is missing or does not follow the validation. |
| Does not end after saving | `goalReached()` is not called after the save. |
| Points behind an open dialog | The dialog has no `aria-modal="true"`. |
