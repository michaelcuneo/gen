# Gen — Image studio

SvelteKit 5 creative image studio on AWS (SST v4), with three GPU-powered image engines hosted on Modal.

## Modes

| Mode | GPU / model | Intended use |
| --- | --- | --- |
| Design | H100 / Qwen-Image-2512 | Graphic composition and typography |
| Photography | L40S / FLUX.2 Klein 4B | Photography and realistic rendering |
| Fast | L40S / FLUX.1 Schnell | Quick concept exploration |

The UI supports 1:1, 4:3, 3:4, 16:9 and 9:16 canvases, three resolutions (approximately 0.4/0.8/1.3 MP), quality presets, session-local thumbnails and JPEG downloads.

**Quality:** Design presets use 16, 28 and 40 inference steps. Photography and Fast use 2, 3 and 4 steps, respectively. Distilled models are intentionally fast, so these settings may have a subtler visible effect than resolution.

## Architecture

Browser → AWS SvelteKit `POST /api/generate` → Modal `POST /submit` → GPU job.

Browser polls AWS `GET /api/generate/:id` → Modal `GET /status/:id` until complete. GPU workers publish stage and real denoising-step counts into a shared Modal Dict (`gen-progress`), which status polling reads. Rendering percentages reflect completed diffusion steps only, not model download or startup; those stages remain indeterminate.

This removes the old 55-second wait on GPU inference. Results are transferred as base64 JPEGs and stored in browser memory **only**; refresh clears them. A stopped browser poll does **not** cancel a GPU job.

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

- **Do not expose this publicly before adding authentication and rate limiting.** The current SvelteKit API allows anonymous users to spawn chargeable Modal GPU work.
- There is no S3 image persistence or durable job history yet.
- Modal progress polling shows queued/preparing/rendering/finalizing phases and actual denoising steps. Model downloads and GPU startup do not have reliable percentage progress. Modal Dict job keys naturally expire after inactivity.
- Inference steps and maximum dimensions are currently intentionally constrained.
- Modal GPU models and Python dependencies are not yet integration-tested in this environment. Check runtime logs after deploying, especially on first Design/Photography use.
- Verify model licences and usage conditions before commercial deployment.
