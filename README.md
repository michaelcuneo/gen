# Gen — Image studio

SvelteKit 5 creative image studio on AWS (SST v4), with three GPU-powered image engines hosted on Modal.

## Modes

| Mode | GPU / model | Intended use |
| --- | --- | --- |
| Design | H100 / Qwen-Image-2512 | Graphic composition and typography |
| Photography | L40S / FLUX.2 Klein 4B | Photography and realistic rendering |
| Fast | L40S / FLUX.1 Schnell | Quick concept exploration |

The UI supports 1:1, 4:3, 3:4, 16:9 and 9:16 canvases, three resolutions (approximately 0.4/0.8/1.3 MP), quality presets, JPEG downloads, and an authenticated per-account gallery.

**Quality:** Design presets use 16, 28 and 40 inference steps. Photography and Fast use 2, 3 and 4 steps, respectively. Distilled models are intentionally fast, so these settings may have a subtler visible effect than resolution.

## Architecture

Browser → AWS SvelteKit `POST /api/generate` → Modal `POST /submit` → GPU job.

Browser polls AWS `GET /api/generate/:id` → Modal `GET /status/:id` until complete. GPU workers publish stage and real denoising-step counts into a shared Modal Dict (`gen-progress`), which status polling reads. Rendering percentages reflect completed diffusion steps only, not model download or startup; those stages remain indeterminate.

This removes the old 55-second wait on GPU inference. Completed JPEGs are written to a **private S3 bucket** and prompts, metadata, job ownership and gallery indexes are stored in **DynamoDB**. The authenticated gallery serves short-lived presigned S3 read URLs. A stopped browser poll does **not** cancel a GPU job; the gallery will attempt recovery of pending completed jobs when reopened.

## Requirements

- Node.js 22+ and npm
- AWS credentials with SST bootstrap/deployment permissions
- Modal CLI and a configured workspace/environment (for example, `Trading`)
- GPU quota; H100 access for Design
- Hugging Face access to gated models, notably FLUX.1 Schnell, using a read token

## Modal setup

Create or update these secrets within the same Modal environment:

```sh
modal secret create gen-api GEN_MODAL_TOKEN=YOUR_API_TOKEN --env Trading
modal secret create gen-huggingface HF_TOKEN=YOUR_HUGGINGFACE_READ_TOKEN --env Trading
```

If either secret already exists, update it in the Modal dashboard rather than creating a duplicate. Never commit or paste tokens.

Deploy the API and workers:

```sh
git pull
MODAL_IMAGE_BUILDER_VERSION=2025.06 modal deploy modal/main.py --env Trading
```

The deployment provides an endpoint similar to:

```text
https://YOUR-MODAL-ENDPOINT.modal.run
```

The app exposes `POST /submit`, `GET /status/{job_id}`, and legacy `POST /generate`.

**First run:** Design and Photography download additional model weights, and cold GPU workers must load them before generating. More expensive quality settings can take longer and incur additional Modal costs.

## Invite-only accounts and quotas (no Cognito)

Gen uses its own account table in DynamoDB, scrypt-hashed passwords, signed HttpOnly session cookies, origin checks on mutating requests, and DynamoDB atomic request counters. Sign-in is invite-only, with no public registration.

GPU submissions are limited to **3 per minute** and **30 per UTC day per account**. Login attempts are capped separately by email and IP (within 15 minutes). All generation job status calls verify job ownership. Gallery records are partitioned by the account identifier.

Configure a strong session signing secret before starting either stage:

```sh
npx sst secret set SessionKey "$(openssl rand -base64 48)" --stage dev
```

Once the SST infrastructure has been created, issue an account:

```sh
npx sst shell --stage dev -- node scripts/create-user.mjs you@example.com
```

The script prints a random initial password **once**; store it privately and do not paste it into GitHub, logs or chat. Run the same command against `--stage production` to invite users in production, after configuring the production session key. The current MVP has no self-service password reset or administrative invitation dashboard.

## Private image gallery

- `GenGallery` DynamoDB table: ownership records, pending jobs, prompt, model, dimensions, seed and output metadata.
- `GenImages` private S3 bucket: image bytes, in an account-prefixed key.
- `GET /api/gallery`: authenticated list with short-lived image links.
- `/gallery`: responsive signed-in gallery.
- Completed jobs are saved on status polling; reopening the gallery attempts to recover interrupted pending jobs. There is no independent worker reconciliation yet; implement this before promising guaranteed completion persistence when users close the browser entirely.

## AWS / SST setup

The `ModalUrl` SST secret accepts either the bare Modal base URL or the old `/generate` URL. The server strips the suffix and uses `/submit` and `/status` internally.

```sh
npm install
npx sst secret set ModalUrl 'https://YOUR-MODAL-ENDPOINT.modal.run' --stage dev
npx sst secret set ModalToken 'YOUR_API_TOKEN' --stage dev
npx sst dev --stage dev
```

SST starts the SvelteKit local development server automatically. The production domain is `gen.michaelcuneo.com.au` with DNS provisioned via Route 53.

To deploy production, set the same secrets with `--stage production`, then:

```sh
npx sst deploy --stage production
```

## Important limitations

- Account authentication and basic rate limits are now required before launching GPU jobs. For a broader public launch, add AWS WAF, account management, audit logging and operational alerts.
- Images and generation metadata are stored in S3 and DynamoDB. However, completed work is persisted by polling/recovery rather than a dedicated always-on reconciliation worker.
- Modal progress polling shows queued/preparing/rendering/finalizing phases and actual denoising steps. Model downloads and GPU startup do not have reliable percentage progress. Modal Dict job keys naturally expire after inactivity.
- Inference steps and maximum dimensions are currently intentionally constrained.
- First-party authentication, gallery persistence, and the new GPU modes are not yet integration-tested in the live AWS/Modal environment. Check runtime logs after deploying, especially on first Design/Photography use.
- Verify model licences and usage conditions before commercial deployment.
