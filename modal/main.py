"""Gen / Modal GPU workers. Modal deployment: modal deploy modal/main.py --env Trading"""
import base64
import io
import os
import secrets
import modal

app = modal.App("gen-flux")
cache = modal.Volume.from_name("gen-hf-cache", create_if_missing=True)
runtime = (
    modal.Image.debian_slim(python_version="3.11")
    .apt_install("git")
    .pip_install(
        "torch", "git+https://github.com/huggingface/diffusers.git",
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
RESOLUTIONS = {"small": 640, "medium": 896, "large": 1152}

def dimensions(aspect: str, resolution: str):
    import math
    ratio = SIZES[aspect][0] / SIZES[aspect][1]
    area = RESOLUTIONS[resolution] ** 2
    width = round(math.sqrt(area * ratio) / 16) * 16
    height = round(math.sqrt(area / ratio) / 16) * 16
    return max(256, width), max(256, height)

def encode(picture, seed: int, model: str, width: int, height: int):
    buffer = io.BytesIO()
    picture.save(buffer, format="JPEG", quality=92, optimize=True)
    return {
        "image": base64.b64encode(buffer.getvalue()).decode("ascii"),
        "mime": "image/jpeg",
        "seed": seed, "model": model,
        "width": width, "height": height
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
    def generate(self, prompt: str, aspect: str, resolution: str, quality: str):
        import torch
        width, height = dimensions(aspect, resolution)
        seed = secrets.randbelow(2**31)
        result = self.pipe(
            prompt=prompt, width=width, height=height,
            num_inference_steps=PRESETS["fast"][quality], guidance_scale=0.0,
            generator=torch.Generator(device="cuda").manual_seed(seed)
        ).images[0]
        return encode(result, seed, "FLUX.1 Schnell", width, height)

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
    def generate(self, prompt: str, aspect: str, resolution: str, quality: str):
        import torch
        width, height = dimensions(aspect, resolution)
        seed = secrets.randbelow(2**31)
        final_prompt = (
            "Photorealistic image with natural lighting, coherent materials, "
            "lifelike texture and professional photographic composition. " + prompt
        )
        result = self.pipe(
            prompt=final_prompt, width=width, height=height,
            num_inference_steps=PRESETS["photography"][quality], guidance_scale=1.0,
            generator=torch.Generator(device="cuda").manual_seed(seed)
        ).images[0]
        return encode(result, seed, "FLUX.2 Klein 4B", width, height)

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
    def generate(self, prompt: str, aspect: str, resolution: str, quality: str):
        import torch
        width, height = dimensions(aspect, resolution)
        seed = secrets.randbelow(2**31)
        result = self.pipe(
            prompt=prompt, width=width, height=height,
            num_inference_steps=PRESETS["design"][quality], true_cfg_scale=4.0,
            generator=torch.Generator(device="cuda").manual_seed(seed)
        ).images[0]
        return encode(result, seed, "Qwen-Image-2512", width, height)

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
        "design": DesignGenerator()
    }

    class GenerateRequest(BaseModel):
        prompt: str = Field(min_length=1, max_length=2000)
        mode: str = "fast"
        aspect: str = "square"
        resolution: str = "medium"
        quality: str = "standard"

    def authenticate(authorization: str | None):
        if not secrets.compare_digest(
            authorization or "", "Bearer " + os.environ["GEN_MODAL_TOKEN"]
        ):
            raise HTTPException(status_code=401, detail="Unauthorized")

    @service.post("/submit")
    async def submit(body: GenerateRequest, authorization: str | None = Header(default=None)):
        authenticate(authorization)
        if body.mode not in generators or body.aspect not in SIZES or body.resolution not in RESOLUTIONS or body.quality not in PRESETS[body.mode]:
            raise HTTPException(status_code=422, detail="Unsupported generation options")
        handle = await generators[body.mode].generate.spawn.aio(
            body.prompt, body.aspect, body.resolution, body.quality
        )
        return {"id": handle.object_id, "status": "queued"}

    @service.get("/status/{job_id}")
    async def status(job_id: str, authorization: str | None = Header(default=None)):
        authenticate(authorization)
        if not job_id.startswith("fc-") or len(job_id) > 100:
            raise HTTPException(status_code=400, detail="Invalid job ID")
        handle = modal.FunctionCall.from_id(job_id)
        try:
            result = await handle.get.aio(timeout=0)
        except TimeoutError:
            return {"status": "processing"}
        except Exception:
            print("GEN: worker failed for job", job_id, flush=True)
            return {"status": "failed", "error": "GPU generation failed. Check Modal logs."}
        return {"status": "completed", **result}

    # Keep previous clients operational.
    @service.post("/generate")
    async def legacy_generate(body: GenerateRequest, authorization: str | None = Header(default=None)):
        authenticate(authorization)
        if body.mode not in generators or body.aspect not in SIZES or body.resolution not in RESOLUTIONS or body.quality not in PRESETS[body.mode]:
            raise HTTPException(status_code=422, detail="Unsupported generation options")
        return await generators[body.mode].generate.remote.aio(
            body.prompt, body.aspect, body.resolution, body.quality
        )

    return service
