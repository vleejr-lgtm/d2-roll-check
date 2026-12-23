# Privacy notice (draft)

**Draft for the owner's approval. Not legal advice, not published in the app.** The cloud parts describe a service that
is not deployed. Dated Dec 1 2026.

## The website today

- Your Bungie API key setting, sign-in token (about an hour), tags, notes, builds and cached results stay in your
  browser. The site has no server of its own and no analytics or advertising.
- Your browser asks Bungie.net for your data, GitHub for published roll data and community wishlists, any wishlist
  address you add, and DIM's public share server when you paste a DIM share link and press Read.
- GitHub (which hosts the site) and those services see your network address and requests under their own terms.
- If Bungie never says whether a change to an item happened, the browser keeps a small record (account, character and
  item ids) so it is not sent twice. It stays through sign out and Clear my cached account data until you review it or
  the change shows. Clearing the site's browser data removes it.
- After Bungie accepts a move, equip or lock, the browser remembers that change (item ids and hashes, character ids,
  where it went) for up to 3 minutes, so a late answer does not draw it back, and the time Bungie stamped on the newest
  answer it has read, for up to an hour. It is one account's, is deleted on sign
  out, account switch and Clear my cached account data, and is never synced, exported or sent anywhere.
- Remove it all by signing out, using Settings, Clear my cached account data, and clearing the site's browser data.
  Tags, notes and saved builds stay until you remove them.

This browser also keeps request and action timings, and counts of changes the app refused before sending or could not confirm, for 7 days (numbers under fixed names; no ids, names, error text or inventory). Nothing is uploaded. See `docs/05m-phase0-instrumentation.md`.

## The app server version (proposed)

Everything above about your browser still applies. In addition, if you sign in there:

| We would keep | Why |
|---|---|
| Your Bungie.net id and Destiny membership ids | to know whose data is whose |
| Your Bungie access and refresh tokens, encrypted | to read your account for you without signing in each hour |
| Your sessions: a hash of the cookie, device trust, times | sign-in and the device list |
| Only if you turn sync on: builds, tags, notes, preferences, and saved searches you opt in | to share them between your devices |
| Security events with a keyed hash of your account | to investigate abuse and faults |
| Identifiers of sync operations (and of in-game change attempts, which are switched off) | so that nothing is applied twice |
| Short lived counters, under a hashed network address, a session handle or your account id, for about a day | to limit abuse |

Not kept: your inventory, the game's manifest, files you import, passwords (Bungie handles sign-in), or tracking of
your play.

- **Who can see it:** the operator of the service has database access and could read synced builds and notes. Tokens are
  encrypted with keys held by the server. The owner dashboard shows totals only. No one else is given your data.
  Cloudflare processes it as the hosting provider.
- **How long:** see `docs/data-retention.md`.
- **Your controls:** sync is off until you turn it on; export your cloud data; revoke a device; sign out everywhere;
  disconnect (removes tokens and sessions); delete your cloud data. To withdraw the app at Bungie, use bungie.net,
  Settings, Accounts and Linking.
- **Deletion and backups:** deleting removes the records from the database at once. The provider's point in time
  recovery can still contain them for up to 7 days on the free plan; if the database were restored, the operator must
  delete them again. Security events keep the keyed hash until they expire. Copies on your devices stay until you remove
  them.
- **Incidents:** if your data is exposed, you will be told what is known, through the site and the project page.
- **Contact:** the project's GitHub page. *(Owner decision pending: a private contact channel.)*

## Open points for approval

Whether a legal notice, age statement or regional rights wording is needed; a private contact; who may sign in
(`docs/threat-model.md` T12).
