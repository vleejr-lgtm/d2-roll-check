# DRAFT, NOT SENT: question to Bungie about API derived data

Revised Dec 6 2026 after owner review: separates production from staging and no longer says nothing is stored on a server. The bracketed notes are for the owner and must be removed or resolved before anything is sent.

**Not sent. Needs the owner's approval of the text, the channel and the sender identity before anything leaves.** Do not include the owner's name, email or account details unless the owner adds them. Checked against the owner's writing rules (no dashes, no filler words); the owner still edits it.

## Channel options (owner to pick)

- Bungie API support or developer contact, as listed on Bungie's support site.
- The public Bungie API issue tracker, if the owner is comfortable asking in public.

## Draft text

Subject: Question about storing and caching data from the Bungie.net API

Hello,

I run a personal Destiny 2 tool that uses the Bungie.net API through my own registered applications. It is not commercial. I want to check that what it does now, and what I plan, is allowed.

It exists in two environments, and they handle player data differently:
- Production (a static site on GitHub Pages): the browser talks to Bungie directly. Sign-in tokens, tags, notes and saved builds stay in the player's browser storage. The deploy workflow copies only static files, and the one Cloudflare Worker that runs for production answers no web requests (it is a scheduled job that restarts GitHub workflows). The site publishes a small snapshot of weapon roll recommendations that combines community wishlists with item names from Bungie's manifest. [OWNER TO CONFIRM that this matches what is deployed today.]
- Staging (a Cloudflare Worker with a D1 database, not released): a player signs in with Bungie through the server, and the server reads their Bungie profile on their behalf. In the code reviewed there is no cache or storage of those responses: the worker passes them to the player's browser. The server does keep the player's encrypted Bungie tokens and session records. If the player turns sync on, it also keeps their saved builds, tags, notes, two settings and saved searches. It writes security and operation records (keyed by a hash of the account, with hashed network addresses for abuse limits) and a record of whether in-game changes are allowed. It does not store inventory. [OWNER TO VERIFY against the deployed staging worker and database before sending; this describes the repository code, not a live check.]

One optional feature could publish a trimmed copy of Bungie's public plug definitions. It is off, and I want your written permission before turning it on.

My questions:
1. May a server I run store the tokens and sync data described above, and may it pass profile reads through to the player without keeping them, for an authorized user, for that user's own use? Is there a retention limit, and must I delete it when the user disconnects the app?
2. May I cache public data such as manifest definitions and public milestones on my own server or a CDN and serve it to my app's users? Is there a refresh interval I must follow? May I publish a trimmed copy of manifest definitions?
3. May I show results derived from the API to other people, for example a shared link to one user's loadout, or anonymous totals across many users? Which data may not be shared?
4. Does it matter that the project is non commercial but hosted publicly instead of run locally?
5. Do you expect a certain request volume from an app like this, beyond the reasonable request volume wording in the API terms and the account policy? If there is a number, where is it written?
6. Update 9.7.0 is the last live update. Will the API and manifest keep their current format, and how should developers hear about changes?

I read the API Terms and Conditions in your Terms of Use. They allow keeping copies of API data for permitted uses, forbid other distribution and ask for reasonable request volumes. I could not find how they apply to the cases above. A link to the right page would help as much as an answer.

Thank you.

## Notes for the owner

- Updated Dec 7 2026 after the API terms were read (`docs/deep-scan-source-record-2.md` section 6). Still not sent.
- Related Bungie sources already read: [Terms of Use with the API terms](https://www.bungie.net/7/en/Legal/terms), [account policy](https://help.bungie.net/hc/en-us/articles/360049517431), [API and Companion statement](https://help.bungie.net/hc/en-us/articles/49848696022548).
- Until an answer exists, the roadmap treats server side storage and redistribution of API derived data as blocked (Deep Scan DS-5 and DS-6, and 07 extended).
- Answers should be saved as a dated note with the link, never as a legal conclusion drawn by this project.
