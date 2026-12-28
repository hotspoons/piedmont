# Running piedmont

Piedmont is a web app plus a few services. You need them running somewhere before you can bake a
world:

| Piece | What it does | Needed for |
|---|---|---|
| **world editor** | serves the editor (`/world.html`), the game (`/`) and the API; runs bakes and deploys | everything |
| **bake runner** | runs the Python baker as containers (Docker), Jobs (Kubernetes) or local processes | baking worlds |
| **Overpass** | your own OpenStreetMap query server, so bakes do not depend on the public mirrors | optional; bakes fall back to the public mirrors |
| **asset service** | the asset catalog and the queue that drives image and mesh generation | the Assets mode |
| **AI models** (FLUX.2, TRELLIS.2) | image generation and image-to-3D | AI asset generation only; reached by URL |

There are two supported ways to run it: one Docker host, or a Kubernetes cluster with Helm.

## Option A: one Docker host

The Docker install runs the whole backend inside one container (the "core") that has its own
Docker daemon. The core starts the services and runs each bake as a container of its own. All data
lives in one host directory.

> **Status:** the Docker stack is built and statically validated (compose files, Dockerfile,
> entrypoint, and the runner's test suite), but has not yet been run end to end on a real host.
> If something fails on first start, the operator reference below has the details to debug it.

**You need** Docker Engine 25+ (or Docker Desktop) with Compose 2.24+, about 100 GB of free disk
for a small install, and outbound HTTPS (the bake downloads public data).

```bash
git clone https://github.com/hotspoons/piedmont.git
cd piedmont/deploy/docker
cp .env.example .env          # edit if needed, see below
docker compose up -d          # pulls the core image, which pulls and starts everything else
docker compose logs -f core   # follow start-up
```

Then open the setup link, once, to make the first administrator ([Signing in](#signing-in)):

```bash
docker compose logs core | grep setup
```

After that the editor is at **http://localhost:8780/world.html**. **Settings → Services** says what works; bakes
should say *Run in Docker on this machine*.

**On first start** the bundled Overpass server imports its OpenStreetMap extract (Maryland by
default), which takes 20 to 40 minutes. Bakes run in the meantime; they use the public Overpass
mirrors until it is ready.

### Settings worth knowing (`deploy/docker/.env`)

| Setting | Default | What it is |
|---|---|---|
| `PIEDMONT_HOST_DIR` | `./data` | the one directory that holds everything: worlds, bakes, the OSM database, the asset catalog. Back this up |
| `PIEDMONT_HOST_PORT` | `8780` | the port the editor listens on |
| `PIEDMONT_EDITOR_ADMIN_PASSWORD` | empty | makes the first administrator, instead of the setup link |
| `PIEDMONT_EDITOR_MIN_PASSWORD` | `12` | how long a password has to be; `1` takes any, for an editor only you can reach |
| `GHCR_USER`, `GHCR_TOKEN` | empty | credentials, if the `ghcr.io/hotspoons/*` images are private |
| `PIEDMONT_PROFILES` | empty | extra services: `overpass-na` or `overpass-eu` (a whole continent: terabytes and a day to import), `minio` (an S3 bucket on the box) |
| `PIEDMONT_SERVICES` | empty (all) | start only some services, e.g. `worldeditor assetsvc` to skip the local Overpass |
| `OVERPASS_*` | Maryland | which Geofabrik extract the bundled Overpass imports |
| `PIEDMONT_EDITOR_DOCKER_MAX_PARALLEL` | `1` | bake containers at once; a large block can use over 100 GB of memory |
| `PIEDMONT_IMAGE_MODEL_URL`, `PIEDMONT_MESH_MODEL_URL` | empty | where the AI models are ([Generating assets](assets-ai.md)) |
| `CLOUDFLARE_API_TOKEN` | empty | the token the Deploy mode uses ([Deploying to Cloudflare](cloudflare.md)) |

Every setting is listed and explained in `.env.example`. After changing `.env`, run
`docker compose up -d` again.

**GPUs** are only needed for splat training. To pass the host's GPUs into the stack:

```bash
docker compose -f docker-compose.yml -f docker-compose.gpu.yml up -d
```

The AI models have their own compose file, `deploy/docker/ai/docker-compose.yml`, so they can run
on a different machine; see [Generating assets](assets-ai.md).

The operator reference, [docs/deploy/docker.md](../deploy/docker.md), covers the volume layout,
GPUs, upgrades, backup and restore, and how the core maps Kubernetes Jobs onto containers.

## Option B: Kubernetes with Helm

The charts are in `deploy/helm/`:

| Chart | What it installs |
|---|---|
| `worldeditor` | the world editor (it serves the game too), its volume, and a namespaced role that lets it start bake Jobs |
| `assetsvc` | the asset service and its catalog volume |
| `overpass` | one Overpass instance per extract (`values-na.yaml` and `values-eu.yaml` for whole continents) |
| `recon` | TRELLIS.2 image-to-3D, on a GPU node |
| `bake` | a one-off bake Job (normally the world editor starts its own) |

A cluster's install is a directory of values files, `deploy/<cluster>/`, applied with one command
from a checkout:

```bash
just deploy-check <cluster>   # render and validate against the cluster; changes nothing
just deploy <cluster>         # install or upgrade every release listed in deploy/<cluster>/cluster.yaml
```

Things to know before the first install:

- The world editor needs a **ReadWriteMany** volume: bake Jobs write the world while the editor
  serves it.
- The charts are off by default (`enabled: false`) and their example hostnames are the reference
  deployment's. Set `enabled`, your own ingress host and your Overpass URL in your values files.
- Nobody can use the editor until there is a first administrator: a Secret, or the link in the pod's log
  ([Signing in](#signing-in)).
- Credentials are never in values files. Create Secrets and name them: `publish.secretName` for an
  S3/R2 bucket, `cloudflare.secretName` for the Cloudflare token.

The operator reference, [docs/deploy/kubernetes.md](../deploy/kubernetes.md), walks through a values
directory, the secrets, the ingress and the image tags.

## Signing in

Nobody reads or changes anything in the editor without signing in with a user name and a password.

### The first time

There is no default password. A new install has no users, and there are three ways to make the first
administrator. Take the one that suits how you run it:

1. **The setup link.** When the editor starts and has no users, its log shows an address ending in
   `/login.html#setup=…`. Open it and choose a user name and a password. It works once, and until the
   editor is restarted; a restart shows a new one. If you reach the editor by another address than the log
   says, keep the part after `/login.html` and change the front. On Docker:
   `docker compose logs core | grep setup`.
2. **A command, on the machine that runs the editor.** It asks for the password:

   ```bash
   node services/worldeditor/usercli.mjs add <name> --admin --data <the data directory>
   ```

3. **From the environment.** `PIEDMONT_EDITOR_ADMIN_PASSWORD` (and `PIEDMONT_EDITOR_ADMIN_USER`, `admin` if
   you leave it out) makes the first administrator when the editor starts with no users. It is ignored ever
   after, so it cannot undo a password you change later.

A password has at least 12 characters, or as many as `PIEDMONT_EDITOR_MIN_PASSWORD` says. A few words in a row are fine.

### Users

An administrator adds people in **Settings → Users**: the editor makes a password and shows it once. They
change it in **Settings → Account**. There are two roles:

| | |
|---|---|
| **User** | makes, bakes and changes worlds, places, levels, programs, assets and captures |
| **Administrator** | also changes settings, publishes and deploys, imports archives and map data, uses Git and Blender, trains scenes, and adds and removes people |

There are no private worlds yet: everybody who is signed in sees and changes the same ones. A program is
code, and it runs in the browser of whoever opens it, administrators included. **Make users only of
people you trust.**

The same from the command line, with the editor running or stopped:
`usercli.mjs list`, `password <name>`, `role <name> admin`, `disable <name>`, `enable <name>`,
`remove <name>`. This is also the way back in when an administrator forgets the password: whoever can write
the data directory can set a new one.

You stay signed in for 12 hours after you last used the editor, and for 30 days at most. A new password, a
new role, or being switched off signs that person out everywhere at once. After five wrong passwords the
wait doubles each time, up to five minutes.

### What can be read without signing in

Nothing, until you say so. **Settings → Services → Open to everybody** (or `PIEDMONT_EDITOR_PUBLIC_WORLDS`)
names the worlds anybody may play, separated by commas; `*` is every baked world. The game's page
(`/index.html#<world>`) then works for them without a login. It gives away exactly what a
[Cloudflare deploy](cloudflare.md) of those worlds would: their bake, authored documents and levels, built programs
(not the source), and the models and materials they use. A game that is deployed to Cloudflare is public
there and does not depend on this.

Besides that a stranger gets the sign-in page, the program files of the app itself, and `/api/health`, which
says only that the editor is alive.

### Behind a proxy, and TLS

A password travels as it is typed, so **use HTTPS on any network you do not own**. The editor does not do TLS
itself: put a proxy in front that sends `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-For`. The
session cookie is then marked Secure. Set `PIEDMONT_EDITOR_TRUST_PROXY=1` (the number of proxies) so that
wrong passwords are counted by the real address and not the proxy's.

### Scripts and agents

An agent uses the MCP token as before ([MCP](mcp.md)), and the same token opens the HTTP API for a script:

```bash
curl -H "Authorization: Bearer $TOKEN" localhost:8780/api/worlds
```

It may do what an administrator may, except what holds a password or a key: users, credentials, and the
token itself.

### The asset service

It has no users. It answers whoever sends its key, which is the editor. Give both the same key
(`ASSETSVC_KEY` there, `PIEDMONT_EDITOR_ASSETSVC_KEY` here). With none given it makes one at its first start and
keeps it in `<its data>/service-key`; an editor on the same machine reads it from there with
`PIEDMONT_EDITOR_ASSETSVC_KEY_FILE`. The Docker stack does this by itself.

### Upgrading an install that had no login

1. Make your user first, with the old version still running: the command in 2 above, from the new checkout.
2. Give the editor the asset service's key (Docker: nothing to do. Kubernetes: the Secret in
   [kubernetes.md](../deploy/kubernetes.md#secrets)).
3. Restart the asset service, then the editor. Open it and sign in.

Worlds, settings and the MCP token stay as they are, so agents keep working. Your own scripts that call the API
need the header above. If you skip step 1 you are not locked out: the log has the setup link.

### Alone on your own machine

`PIEDMONT_EDITOR_AUTH=off` switches signing in off for a developer. The editor refuses to start with it on any
address but loopback, so it needs `--host 127.0.0.1` too, and then answers only at `localhost` and to no
proxy. `just worldeditor-svc-open` is both. The asset service has the same switch, `ASSETSVC_AUTH=off`.

## After it is running

| URL | What |
|---|---|
| `/world.html` | the world editor |
| `/login.html` | signing in |
| `/index.html#<world>` | play a baked world |
| `/editor.html#<world>` | the place editor on its own page (the same tool as the world editor's Place mode) |
| `/api/agent/mcp` | the MCP endpoint for AI agents ([guide](mcp.md)) |

Most service URLs (asset service, Overpass, place search, bake image, Docker runner limits) can
also be changed in the editor under **Settings → Services**, which overrides the environment and
takes effect without a restart. Each value says where it came from.

**Moving worlds between installs:** the world picker's menu can export a world (its definition and
levels) as a `.piedmont.json` bundle and import one. A baked world can be downloaded as an archive
from **World → Bake** and imported on the other install from **World → Define** (*Import a baked
world…*), so it does not have to be baked again.

Developing piedmont rather than running it? See [DEVELOPING.md](../../DEVELOPING.md).
