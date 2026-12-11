"""Modal GPU inference. Deploy with: modal deploy modal/main.py"""
import base64
import io
import os
import secrets
import modal

app = modal.App("gen-flux")
image = modal.Image.debian_slim(python_version="3.11").pip_install("torch", "diffusers>=0.35", "transformers", "accelerate", "safetensors", "fastapi", "pydantic", "pillow").env({"HF_HOME":"/cache/huggingface"})
cache = modal.Volume.from_name("gen-hf-cache", create_if_missing=True)

@app.cls(image=image, gpu="L40S", volumes={"/cache":cache}, secrets=[modal.Secret.from_name("gen-huggingface")], timeout=300, scaledown_window=120)
class Generator:
    @modal.enter()
    def load(self):
        import torch
        from diffusers import FluxPipeline
        self.torch = torch
        self.pipe = FluxPipeline.from_pretrained("black-forest-labs/FLUX.1-schnell", dtype=torch.bfloat16).to("cuda")

    @modal.method()
    def generate(self, prompt: str, aspect: str):
        import torch
        sizes = {"square":(768,768),"landscape":(896,672),"portrait":(672,896)}
        width,height = sizes[aspect]
        seed = secrets.randbelow(2**31)
        output = self.pipe(prompt=prompt,width=width,height=height,guidance_scale=0.0,num_inference_steps=4,generator=torch.Generator(device="cuda").manual_seed(seed)).images[0]
        buffer = io.BytesIO()
        output.save(buffer,format="JPEG",quality=85,optimize=True)
        return {"image":base64.b64encode(buffer.getvalue()).decode("ascii"),"seed":seed}

@app.function(image=image, secrets=[modal.Secret.from_name("gen-api")], timeout=300)
@modal.asgi_app()
def api():
    from fastapi import FastAPI, Header, HTTPException
    from pydantic import BaseModel, Field

    class GenerateRequest(BaseModel):
        prompt: str = Field(min_length=1, max_length=2000)
        aspect: str = "square"

    service = FastAPI()
    worker = Generator()
    @service.post("/generate")
    async def generate(body:GenerateRequest, authorization:str|None=Header(default=None)):
        if not secrets.compare_digest(authorization or "", "Bearer "+os.environ["GEN_MODAL_TOKEN"]):
            raise HTTPException(status_code=401,detail="Unauthorized")
        if body.aspect not in ("square","portrait","landscape"):
            raise HTTPException(status_code=422,detail="Unsupported aspect")
        return await worker.generate.remote.aio(body.prompt,body.aspect)
    return service
