"""Gen / Modal GPU workers. Modal deployment: modal deploy modal/main.py --env Trading"""
import base64
import io
import os
import secrets
import modal

app = modal.App("gen-flux")
cache = modal.Volume.from_name("gen-hf-cache", create_if_missing=True)
progress_store = modal.Dict.from_name("gen-progress", create_if_missing=True)
runtime = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("git")
    .pip_install(
        "torch", "torchvision", "git+https://github.com/huggingface/diffusers.git",
        "transformers", "accelerate", "safetensors",
        "fastapi", "pydantic", "pillow", "sentencepiece"
    )
    .env({"HF_HOME": "/cache/huggingface"})
)

PRESETS = {
    "fast": {"draft": 2, "standard": 3, "high": 4},
    "photography": {"draft": 2, "standard": 3, "high": 4},
    "design": {"draft": 16, "standard": 28, "high": 40}
}
SIZES = {
    "square": (1, 1),
    "landscape": (4, 3),
    "portrait": (3, 4),
    "wide": (16, 9),
    "tall": (9, 16)
}
# "4k" and higher are output sizes, upscaled after native diffusion.
# Long-edge terminology means 16:9 exactly matches UHD: 3840x2160 etc.
RESOLUTIONS = {"small": 640, "medium": 896, "large": 1152,
               "4k": 3840, "6k": 5760, "8k": 7680}
UPSCALED = {"4k", "6k", "8k"}
NATIVE_LONG_EDGE = 1536

def dimensions(aspect: str, resolution: str):
    """Return native diffusion size and final image size. Both are 16-aligned."""
    import math
    ratio = SIZES[aspect][0] / SIZES[aspect][1]
    if resolution in UPSCALED:
        target_long = RESOLUTIONS[resolution]
        native_long = NATIVE_LONG_EDGE
        if ratio >= 1:
            output = (target_long, round(target_long / ratio / 16) * 16)
            native = (native_long, round(native_long / ratio / 16) * 16)
        else:
            output = (round(target_long * ratio / 16) * 16, target_long)
            native = (round(native_long * ratio / 16) * 16, native_long)
        return native, output
    area = RESOLUTIONS[resolution] ** 2
    width = max(256, round(math.sqrt(area * ratio) / 16) * 16)
    height = max(256, round(math.sqrt(area / ratio) / 16) * 16)
    return (width, height), (width, height)

def finalize_image(picture, output_size, progress_key):
    if picture.size != output_size:
        from PIL import Image
        report_progress(progress_key, "upscaling", "Upscaling to export resolution")
        picture = picture.resize(output_size, resample=Image.Resampling.LANCZOS)
    return picture

def report_progress(key: str | None, stage: str, message: str, step: int = 0, total: int = 0):
    """Shared, real worker status. Percent is meaningful only during denoising."""
    if not key:
        return
    progress_store.put(key, {
        "stage": stage,
        "message": message,
        "step": step,
        "total": total,
        "percent": round(step / total * 100) if total else None,
    })

def step_callback(key: str | None, total: int):
    def callback(pipeline, index, timestep, kwargs):
        step = index + 1
        report_progress(key, "rendering", f"Rendering step {step} of {total}", step, total)
        return kwargs
    return callback

def encode(picture, seed: int, model: str, width: int, height: int, native_size):
    buffer = io.BytesIO()
    picture.save(buffer, format="JPEG", quality=89, optimize=True)
    return {
        "image": base64.b64encode(buffer.getvalue()).decode("ascii"),
        "mime": "image/jpeg",
        "seed": seed, "model": model,
        "width": width, "height": height,
        "nativeWidth": native_size[0], "nativeHeight": native_size[1],
        "upscaled": native_size != (width, height)
    }

@app.cls(
    image=runtime, gpu="L40S", volumes={"/cache": cache},
    secrets=[modal.Secret.from_name("gen-huggingface")],
    timeout=600, scaledown_window=180
)
class FastGenerator:
    @modal.enter()
    def load(self):
        import torch
        from diffusers import FluxPipeline
        self.pipe = FluxPipeline.from_pretrained(
            "black-forest-labs/FLUX.1-schnell", dtype=torch.bfloat16
        ).to("cuda")
        print("GEN FAST: ready", flush=True)

    @modal.method()
    def generate(self, prompt: str, aspect: str, resolution: str, quality: str, progress_key: str | None = None):
        import torch
        native_size, output_size = dimensions(aspect, resolution)
        width, height = native_size
        seed = secrets.randbelow(2**31)
        steps = PRESETS["fast"][quality]
        report_progress(progress_key, "preparing", "Preparing prompt and GPU pipeline")
        result = self.pipe(
            prompt=prompt, width=width, height=height,
            num_inference_steps=steps, guidance_scale=0.0,
            generator=torch.Generator(device="cuda").manual_seed(seed),
            callback_on_step_end=step_callback(progress_key, steps)
        ).images[0]
        result = finalize_image(result, output_size, progress_key)
        report_progress(progress_key, "finalizing", "Encoding finished image")
        return encode(result, seed, "FLUX.1 Schnell", output_size[0], output_size[1], native_size)

@app.cls(
    image=runtime, gpu="L40S", volumes={"/cache": cache},
    secrets=[modal.Secret.from_name("gen-huggingface")],
    timeout=600, scaledown_window=180
)
class PhotographyGenerator:
    @modal.enter()
    def load(self):
        import torch
        from diffusers import Flux2KleinPipeline
        self.pipe = Flux2KleinPipeline.from_pretrained(
            "black-forest-labs/FLUX.2-klein-4B", dtype=torch.bfloat16
        ).to("cuda")
        print("GEN PHOTOGRAPHY: ready", flush=True)

    @modal.method()
    def generate(self, prompt: str, aspect: str, resolution: str, quality: str, progress_key: str | None = None):
        import torch
        native_size, output_size = dimensions(aspect, resolution)
        width, height = native_size
        seed = secrets.randbelow(2**31)
        steps = PRESETS["photography"][quality]
        report_progress(progress_key, "preparing", "Preparing prompt and GPU pipeline")
        final_prompt = (
            "Photorealistic image with natural lighting, coherent materials, "
            "lifelike texture and professional photographic composition. " + prompt
        )
        result = self.pipe(
            prompt=final_prompt, width=width, height=height,
            num_inference_steps=steps, guidance_scale=1.0,
            generator=torch.Generator(device="cuda").manual_seed(seed),
            callback_on_step_end=step_callback(progress_key, steps)
        ).images[0]
        result = finalize_image(result, output_size, progress_key)
        report_progress(progress_key, "finalizing", "Encoding finished image")
        return encode(result, seed, "FLUX.2 Klein 4B", output_size[0], output_size[1], native_size)

@app.cls(
    image=runtime, gpu="H100", volumes={"/cache": cache},
    secrets=[modal.Secret.from_name("gen-huggingface")],
    timeout=900, scaledown_window=180
)
class DesignGenerator:
    @modal.enter()
    def load(self):
        import torch
        from diffusers import QwenImagePipeline
        self.pipe = QwenImagePipeline.from_pretrained(
            "Qwen/Qwen-Image-2512", dtype=torch.bfloat16
        )
        self.pipe.enable_model_cpu_offload()
        print("GEN DESIGN: ready", flush=True)

    @modal.method()
    def generate(self, prompt: str, aspect: str, resolution: str, quality: str, progress_key: str | None = None):
        import torch
        native_size, output_size = dimensions(aspect, resolution)
        width, height = native_size
        seed = secrets.randbelow(2**31)
        steps = PRESETS["design"][quality]
        report_progress(progress_key, "preparing", "Preparing prompt and GPU pipeline")
        result = self.pipe(
            prompt=prompt, width=width, height=height,
            num_inference_steps=steps, true_cfg_scale=4.0,
            generator=torch.Generator(device="cuda").manual_seed(seed),
            callback_on_step_end=step_callback(progress_key, steps)
        ).images[0]
        result = finalize_image(result, output_size, progress_key)
        report_progress(progress_key, "finalizing", "Encoding finished image")
        return encode(result, seed, "Qwen-Image-2512", output_size[0], output_size[1], native_size)

@app.cls(
    image=runtime, gpu="H100", volumes={"/cache": cache},
    secrets=[modal.Secret.from_name("gen-huggingface")],
    timeout=900, scaledown_window=180
)
class EditGenerator:
    @modal.enter()
    def load(self):
        import torch
        from diffusers import QwenImageEditPlusPipeline
        self.pipe = QwenImageEditPlusPipeline.from_pretrained(
            "Qwen/Qwen-Image-Edit-2511", dtype=torch.bfloat16
        )
        self.pipe.enable_model_cpu_offload()
        print("GEN EDIT: ready", flush=True)

    @modal.method()
    def generate(self, prompt: str, aspect: str, resolution: str, quality: str,
                 source_url: str, progress_key: str | None = None):
        import torch
        from PIL import Image
        from io import BytesIO
        from urllib.request import urlopen
        native_size, output_size = dimensions(aspect, resolution)
        steps = PRESETS["design"][quality]
        report_progress(progress_key, "preparing", "Loading original image and edit model")
        # URL is created by the authenticated AWS app from its own private S3 key.
        with urlopen(source_url, timeout=20) as response:
            data = response.read(15_000_001)
        if len(data) > 15_000_000:
            raise ValueError("Reference image too large")
        original = Image.open(BytesIO(data)).convert("RGB")
        original.thumbnail((1536, 1536), Image.Resampling.LANCZOS)
        seed = secrets.randbelow(2**31)
        result = self.pipe(
            image=[original], prompt=prompt,
            num_inference_steps=steps, guidance_scale=1.0,
            true_cfg_scale=4.0, negative_prompt=" ",
            generator=torch.Generator(device="cpu").manual_seed(seed),
            callback_on_step_end=step_callback(progress_key, steps)
        ).images[0]
        # Qwen edit may choose its own aspect; fit output to user-requested export.
        from PIL import ImageOps
        result = ImageOps.fit(result, native_size, method=Image.Resampling.LANCZOS)
        result = finalize_image(result, output_size, progress_key)
        report_progress(progress_key, "finalizing", "Encoding reinterpreted image")
        return encode(result, seed, "Qwen-Image-Edit-2511",
                      output_size[0], output_size[1], native_size)

@app.function(
    image=runtime,
    secrets=[modal.Secret.from_name("gen-api")],
    timeout=120
)
@modal.asgi_app()
def api():
    from fastapi import FastAPI, Header, HTTPException
    from pydantic import BaseModel, Field

    service = FastAPI(title="Gen image inference")
    generators = {
        "fast": FastGenerator(),
        "photography": PhotographyGenerator(),
        "design": DesignGenerator(),
        "edit": EditGenerator()
    }

    class GenerateRequest(BaseModel):
        prompt: str = Field(min_length=1, max_length=16000)
        mode: str = "design"
        aspect: str = "wide"
        resolution: str = "8k"
        quality: str = "high"
        source_url: str | None = None

    def authenticate(authorization: str | None):
        if not secrets.compare_digest(
            authorization or "", "Bearer " + os.environ["GEN_MODAL_TOKEN"]
        ):
            raise HTTPException(status_code=401, detail="Unauthorized")

    @service.post("/submit")
    async def submit(body: GenerateRequest, authorization: str | None = Header(default=None)):
        authenticate(authorization)
        if body.mode not in generators or body.aspect not in SIZES or body.resolution not in RESOLUTIONS or body.quality not in PRESETS["design" if body.mode == "edit" else body.mode]:
            raise HTTPException(status_code=422, detail="Unsupported generation options")
        progress_key = secrets.token_urlsafe(24)
        await progress_store.put.aio(progress_key, {
            "stage": "queued", "message": "Waiting for a GPU worker", 
            "step": 0, "total": 0, "percent": None
        })
        if body.mode == "edit":
            if not body.source_url or not body.source_url.startswith("https://"):
                raise HTTPException(status_code=422, detail="Edit requires a reference image")
            handle = await generators["edit"].generate.spawn.aio(
                body.prompt, body.aspect, body.resolution, body.quality,
                body.source_url, progress_key
            )
        else:
            handle = await generators[body.mode].generate.spawn.aio(
                body.prompt, body.aspect, body.resolution, body.quality, progress_key
            )
        await progress_store.put.aio(handle.object_id, progress_key)
        return {"id": handle.object_id, "status": "queued"}

    @service.get("/status/{job_id}")
    async def status(job_id: str, authorization: str | None = Header(default=None)):
        authenticate(authorization)
        if not job_id.startswith("fc-") or len(job_id) > 100:
            raise HTTPException(status_code=400, detail="Invalid job ID")
        key = await progress_store.get.aio(job_id)
        if not key:
            raise HTTPException(status_code=404, detail="Job not found")
        snapshot = await progress_store.get.aio(key, {}) or {}
        handle = modal.FunctionCall.from_id(job_id)
        try:
            result = await handle.get.aio(timeout=0)
        except TimeoutError:
            return {"status": "processing", **snapshot}
        except Exception:
            print("GEN: worker failed for job", job_id, flush=True)
            return {"status": "failed", "error": "GPU generation failed. Check Modal logs.", **snapshot}
        return {"status": "completed", "stage": "complete", "message": "Image ready",
                "percent": 100, "step": snapshot.get("total", 0),
                "total": snapshot.get("total", 0), **result}

    # Keep previous clients operational.
    @service.post("/generate")
    async def legacy_generate(body: GenerateRequest, authorization: str | None = Header(default=None)):
        authenticate(authorization)
        if body.mode not in generators or body.aspect not in SIZES or body.resolution not in RESOLUTIONS or body.quality not in PRESETS[body.mode]:
            raise HTTPException(status_code=422, detail="Unsupported generation options")
        if body.mode == "edit":
            raise HTTPException(status_code=422, detail="Use /submit for image edits")
        return await generators[body.mode].generate.remote.aio(
            body.prompt, body.aspect, body.resolution, body.quality
        )

    return service
