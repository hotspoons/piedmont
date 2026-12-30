# Deploying to Cloudflare

The **Deploy** mode (key `8`) publishes one or more baked worlds as a public website: the game runs
as a Cloudflare **Worker**, and the worlds' data sits in an **R2** bucket. Players need nothing but
a browser, and the page opens in game view.

Several worlds can share one address; the player switches between them in the game. Each deploy
copies only what the chosen worlds use: their bake, their authored documents, their levels and
programs, and the library models and vehicle builds those actually name, not the whole library.

> **Status:** the deploy client is covered by tests against a stand-in for Cloudflare's API. A
> deploy from a piedmont install of its own has not been proved yet; the run's log names the exact
> call Cloudflare refused, if any.

## 1. Prepare the Cloudflare account (once)

| Needed | Where in the dashboard | Notes |
|---|---|---|
| **Workers** | Workers & Pages | the free plan is enough (100,000 requests a day; static assets are free). The paid plan lifts the request cap |
| **R2** | R2 Object Storage → *Purchase R2* | R2 must be added to the account before a bucket can exist. It asks for a payment method, but the free tier (10 GB stored, 10 million reads and 1 million writes a month, free egress) covers a few worlds |
| **a workers.dev subdomain** | Workers & Pages → Overview → *Change* (right column) | set once per account; every Worker then gets `<name>.<subdomain>.workers.dev` |
| **a zone** (optional) | *Add a domain* | only for a custom hostname such as `play.example.com`. The domain's nameservers must point at Cloudflare |

## 2. Make an API token

Dashboard → **My Profile → API Tokens → Create Token → Custom token** (a user token), or **Manage
Account → API Tokens** (an account-owned token). Either works. Give it:

| Scope | Permission | Level | Why |
|---|---|---|---|
| Account | Workers Scripts | Edit | publish the Worker and upload the game |
| Account | Workers R2 Storage | Edit | list and create buckets; write and delete objects |
| Account | Account Settings | Read | list accounts and the workers.dev subdomain |
| Zone | Zone | Read | list zones (custom hostname only) |
| Zone | Workers Routes | Edit | attach the Worker to the hostname (custom hostname only) |
| Zone | DNS | Edit | Cloudflare writes the hostname's DNS record (custom hostname only) |

Account resources: your account. Zone resources: all zones of the account, or the one zone. Copy the
token when it is shown; Cloudflare does not show it again.

**Where the editor keeps it.** Either type it into the Deploy panel, or set `CLOUDFLARE_API_TOKEN`
in the editor's environment:

- A **typed** token is verified, then held only in the editor's memory: never written to disk,
  never returned by the API, never logged. **Forget the token** clears it, and **restarting the
  editor forgets it**; the panel checks before every deploy.
- From the **environment** it survives restarts. On Docker, put it in `deploy/docker/.env`. On
  Kubernetes, create a Secret and name it in the world editor's values:

  ```bash
  kubectl -n <namespace> create secret generic cloudflare --from-literal=CLOUDFLARE_API_TOKEN=<token>
  ```

  ```yaml
  cloudflare:
    secretName: cloudflare
  ```

## 3. Deploy

The first time, top to bottom:

1. **Cloudflare:** paste the token and press **Connect**. The panel reads your accounts, domains and
   buckets. With more than one account, choose it here.
2. **Worlds to put online:** one or several baked worlds. They all share one address.
3. **Address:** the **Site name** (lower case, digits and dashes) gives the free address
   `<name>.<subdomain>.workers.dev`. To use **Your own domain**, choose it and give the **Name in that
   domain** (`play` for `play.example.com`); Cloudflare sets up the DNS record and the certificate.
4. **Where the files are kept** (closed: the defaults are good): the **Bucket**, or a new one; the
   **Folder** in it; **Delete older copies of these worlds**; **Send the map sources too**; and **What is
   in the bucket**.
5. **Check first** lists what would be sent and every warning, and sends nothing. **Deploy** asks once,
   names the address, and starts. The deploy is a run like a bake, with a live log; the log's last line
   is the address.

After that, **the site is at the top of the panel**, with its address. **Update site** publishes the
worlds as they are baked now, **Open** visits it, and the trash button takes it down. An update never
takes the site down: the new copy is uploaded beside the old one, the Worker moves to it, and only then
is the old one deleted. If the upload fails, players keep the old copy.

**Earlier deploys** lists copies that no site uses, and deploys that failed. They take up space in the
bucket until you delete them; **Use its settings again** puts one back in the form.

To change what a deployed game opens on, turn on **A published game opens here** for a level, in Levels, and
redeploy.

## What is uploaded

The game itself (the built app, a few hundred files) is uploaded as the Worker's static assets;
only files Cloudflare does not already have are sent. Into the bucket, under the prefix, go exactly
the paths the game fetches:

- `sites/index.json` (only the chosen worlds) and, per world, its baked tiles (`web/`), its manifest
  and every authored document;
- `levels/…` and `api/levels`, the levels set in those worlds, and `api/programs/…`, their programs
  already compiled to JavaScript;
- the catalog entries, finished models and vehicle, traffic and other builds the worlds use, found
  by following every id in those documents, plus any custom sounds those builds name.

Not uploaded: the lidar, the source rasters (unless you turn on *Send the map sources too*), and every
model nothing in the worlds names. Objects over 32 MiB go up in parts through R2's S3 endpoint
using credentials derived from the same token, so there is nothing extra to configure.

The bucket needs no public access and no custom domain: the Worker reads it through a binding.
The deployed game is read-only; edits happen in the world editor and are redeployed.

## Keeping reads free

R2 bills reads after 10 million a month. The Worker caches every object it reads in Cloudflare's
edge cache (tiles for a year, documents for a minute), so a tile is read from the bucket roughly
once per data centre. Two optional dashboard switches, for a custom hostname:

1. **Caching → Tiered Cache → Smart Tiered Cache** (free): data centres fetch from a regional
   tier instead of each going to R2.
2. **Caching → Cache Reserve** (paid): keeps cached objects for a month however rarely they are
   hit; worth it only for a world many people play a little.

## Limits to know

| What | Limit |
|---|---|
| Worker static assets | 20,000 files, 25 MiB each |
| Worker script | 3 MiB compressed on the free plan (the deploy's Worker is a few KB) |
| Requests | 100,000 a day on the free Workers plan, counting every tile |
| Bucket name | 3 to 63 characters: lower-case letters, digits and dashes |

## The Rust game

The Rust version's page goes online from the command line, from a commit:

```bash
export CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... PIEDMONT_HOST=play.example.com
LOOK=1 sh rust/tools/online.sh <commit> data/sites/<map>   # everything but the sending; needs no token
sh rust/tools/online.sh <commit> data/sites/<map>          # the same, and then it goes up
sh rust/tools/online.sh --check                            # what is online, and the versions before it
sh rust/tools/online.sh --back [version]                   # the version before, or that one, again
```

It builds that commit in a tree of its own, trims the maps to what the engine reads, tries the page in a
browser, sends only the files Cloudflare does not have, and then reads some of what is live and compares
it. If a step fails before the last one, nothing online has changed. If the last look fails, the new version
is online and the message says how to go back.

Two longer tries of the finished folder, `rust/dist/online/site`, need no token either:

```bash
FULL=1 node rust/tools/online-check.mjs rust/dist/online/site /tmp/pictures   # also a second visit, a phone's size, a browser without WebGPU
FAIL=5 node rust/tools/online-check.mjs rust/dist/online/site /tmp/pictures   # every fifth request fails
```

`FAIL=5` lets every fifth request fail, by turns with no answer, "busy" and half a file, and passes only if every
file of the map that the game still wants came whole in the end. The page asks up to seven times for each file, over 16 seconds.

A map that is trimmed already goes up as it is. If it lacks `greenness.json` or `nightsky.json`, the year of green and the
night sky measured over that place, the tool says so; `MEASURED=data/sites` takes them from the baked map of the same place.

**What players need.** A browser with WebGPU: an up-to-date Chrome, Edge or Safari. Any other is told so in a plain
sentence. The box with frames per second and memory is hidden; the key above Tab shows it, and so does `?numbers`
at the end of the address.

**Visits are free.** Cloudflare counts what a Worker's *script* answers: 100,000 requests a day on the free
plan, for all Workers of the account together. What is answered from a Worker's *static files* is free and
not counted. So the page and its maps are all static files, and the script is left with addresses that do not exist.

**A map that is too big for that.** A version of a Worker may have 20,000 files on the free plan, of 25 MiB
each. `PIEDMONT_R2=<map>` (several by comma, or `all`) puts a map's files into an R2 bucket instead. The
script then answers for them, so each file counts the first time a player gets it; a first start asks for
some 300. For a big map with many players it is better to give the bucket a
[domain name of its own](https://developers.cloudflare.com/r2/buckets/public-buckets/#custom-domains) behind
Cloudflare's cache, with no Worker in between. The tool does not set that up yet.

**Going back** takes seconds, because Cloudflare keeps the last 100 versions with their files. It refuses to go back
to a version whose bucket was deleted, so keep a bucket as long as you may want such a version.
`PIEDMONT_PRUNE=1` deletes the bucket's files that the new version does not name, and versions before it lose them.

## Over the API

```
GET    /api/deploy/status                 whether a token is present, and from where; baked worlds
POST   /api/deploy/token      {token}     hold a token in memory (verified first); DELETE forgets it
GET    /api/deploy/cloudflare[?account=]  accounts, zones, buckets, workers.dev subdomain
POST   /api/deploy/bucket     {account, name}
POST   /api/deploy/plan       {worlds}    the dry run
POST   /api/deploy/start      {worlds, account, bucket, prefix?, worker: {name, workersDev?, hostname?, zoneId?}, prune?, dryRun?}
GET    /api/deploy/history                every deploy started from this editor
GET    /api/deploy/revisions?account=&bucket=   the deploys recorded in a bucket
```

The MCP tools `deploy_status`, `deploy_plan`, `deploy_start`, `deploy_history`, `deploy_delete` and
`deploy_cloudflare` do the same for an agent.
