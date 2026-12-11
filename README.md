# Gen

A minimal image generation studio built with **SvelteKit 5**, hosted on **AWS via SST v4**, with **FLUX.1-schnell** inference running on **Modal GPU**.

## Architecture

Browser → SvelteKit `POST /api/generate` (AWS Lambda, SST) → authenticated Modal FastAPI endpoint → GPU worker → JPEG result.

This starter sends images as base64 and holds them in browser memory. Images are **not persisted**. For production, move generation to a background job, store output in S3 and return short-lived URLs; cold starts can exceed the synchronous CloudFront timeout.

## Prerequisites

- Node.js 22+ and npm
- AWS CLI credentials configured for your account
- SST bootstrapping permissions
- Modal account and CLI (`pip install modal`, `modal setup`)
- Suitable Modal GPU quota and access to the model weights

## Configure Modal

Generate a long random bearer token:

```sh
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

Create a Modal secret using the value:

```sh
modal secret create gen-api GEN_MODAL_TOKEN=YOUR_RANDOM_TOKEN
modal deploy modal/main.py
```

Modal prints a web endpoint URL. Append `/generate` to the API endpoint as necessary. The worker loads FLUX.1-schnell on demand; first requests can take longer.

## Configure SST

```sh
npm install
npx sst secret set ModalUrl 'https://YOUR-MODAL-ENDPOINT/generate' --stage dev
npx sst secret set ModalToken 'YOUR_RANDOM_TOKEN' --stage dev
npx sst deploy --stage dev
```

For production, set the same two secrets under `--stage production` and then deploy that stage.

## Local development

With SST linked resources:

```sh
npx sst dev --stage dev
```

In another terminal:

```sh
npm run dev
```

## Notes

- **Not publicly safe yet:** the AWS generation route does not implement user authentication or rate limiting. Protect it before publishing an unrestricted endpoint; each request costs GPU time.
- Modal's token is never sent to the browser. Store it as an SST secret and as a Modal secret.
- AWS deployment is configured for `ap-southeast-2` (Sydney).
- Modal is a separate deployment, not an AWS SST resource.
- The synchronous MVP sets the AWS-side timeout to 55 seconds; Modal cold starts may exceed that.
- This starter has not been deployed against your AWS and Modal accounts.
- Verify current model licensing and GPU availability before commercial use.
