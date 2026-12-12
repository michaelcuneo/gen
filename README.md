# Gen — Image studio

SvelteKit 5 creative image studio on AWS (SST v4), with three GPU-powered image engines hosted on Modal.

## Modes

| Mode | GPU / model | Intended use |
| --- | --- | --- |
| Design | H100 / Qwen-Image-2512 | Graphic composition and typography |
| Photography | L40S / FLUX.2 Klein 4B | Photography and realistic rendering |
| Fast | L40S / FLUX.1 Schnell | Quick concept exploration |
| Reinterpret | H100 / Qwen-Image-Edit-2511 | Edit an existing image from your private gallery |

The UI supports 1:1, 4:3, 3:4, 16:9 and 9:16 canvases, native small/medium/large renders and 4K, 6K and 8K exports, quality presets, JPEG downloads, and an authenticated per-account gallery. Default settings are Design, High quality, 16:9 and 8K export.

**Resolution:** 4K, 6K and 8K are **upscaled export dimensions**, not native generative detail. For these options, a 1536-pixel-long-edge native model render is enlarged with Pillow Lanczos before JPEG encoding. At 16:9 the output dimensions are 3840 × 2160, 5760 × 3248 (16-aligned), and 7680 × 4320. These higher-resolution JPEGs can exceed AWS Lambda/API response limits; S3-first delivery rather than base64 response is recommended before relying on 6K/8K in production.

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

## Invite-only passwordless sign-in (no Cognito)

Gen stores invite-only account records in DynamoDB and uses **six-digit email verification codes** delivered through AWS SES. There are no passwords. Each code is HMAC-hashed at rest, single-use, expires after ten minutes, and allows at most five incorrect attempts. Login request and verification attempts are throttled by email and IP. After verification, Gen issues a signed HttpOnly session cookie.

GPU submissions are limited to **3 per minute** and **30 per UTC day per account** using DynamoDB atomic counters. Job-status requests verify account ownership.

Before starting the dev stage, set a session signing key and an SES-verified sender:

```sh
npx sst secret set SessionKey "$(openssl rand -base64 48)" --stage dev
npx sst secret set MailFrom 'Gen <login@your-verified-domain.example>' --stage dev
```

Replace the example sender with an identity verified in AWS SES in **ap-southeast-2**. If SES is still in sandbox mode, **recipient addresses must also be verified**; request production sending access before inviting unverified addresses.

Start SST, then invite an account by email:

```sh
npx sst shell --stage dev -- node scripts/create-user.mjs you@example.com
```

Users enter their email at `/login`, receive a code from SES, and verify it to access their private studio and gallery. Configure `SessionKey` and `MailFrom` again for `--stage production` before deploying that stage.

There is no public registration, password reset, or administrative invitation dashboard. Keep the sign-in sender domain and SES identity under your control.

## Private image gallery

- `GenGallery` DynamoDB table: ownership records, pending jobs, prompt, model, dimensions, seed and output metadata.
- `GenImages` private S3 bucket: image bytes, in an account-prefixed key.
- `GET /api/gallery`: authenticated list with short-lived image links.
- `/gallery`: responsive signed-in gallery.
- Completed jobs are saved on status polling; reopening the gallery attempts to recover interrupted pending jobs. There is no independent worker reconciliation yet; implement this before promising guaranteed completion persistence when users close the browser entirely.

## Creative memory and reinterpretation

- **Creative memory:** each signed-in account can save up to 1,500 characters of art direction and choose whether to use it. When enabled, the server includes those notes and up to four recent prompts from the same account as context. The current prompt takes priority. This is explicit context reuse, not a trained or continuously learning model.
- **Reinterpret:** open an image from `/gallery`, select **Reinterpret image**, and write instructions for the change. The studio selects the Edit model and uses the private S3 original as its visual reference.
- The server verifies the original generation's owner, signs its exact account-scoped S3 object URL for a short period, and passes that URL to the Modal Edit worker. Unrelated accounts cannot browse or reference another account's images.
- Reinterpretations save their `sourceId` with the new prompt and image record, enabling lineage across generations.
- The Edit model is a separate, substantial H100 download and may have a cold start. Edits are billed as generation jobs and count against the same rate limits.
- **Current limitation:** all three image modes return base64 image data through the SvelteKit endpoint. Large 6K/8K images may exceed Lambda response limits. Test smaller outputs first; direct GPU-to-S3 delivery remains required for robust high-resolution workflows.

### Invite an additional user

After deploying the SST dev resources and configuring SES, invite an account with:

```sh
npx sst shell --stage dev -- node scripts/create-user.mjs person@example.com
```

For the live production site, use `--stage production`. This action must be run with AWS credentials with access to the target stage. Email sign-in codes require a verified SES sender and, if the account is sandboxed, a verified recipient. **Do not commit private email addresses as seed data.**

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
