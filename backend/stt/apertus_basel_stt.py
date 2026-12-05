# /// script
# requires-python = ">=3.11,<3.13"
# dependencies = ["torch", "torchvision", "torchaudio", "transformers[torch,vision,audio] @ git+https://github.com/swiss-ai/transformers.git@3797303dda74844e3d1f8977ff5518bb91f818b4", "accelerate", "peft", "huggingface_hub", "numpy==1.26.4", "soundfile>=0.13", "scipy", "imageio-ffmpeg==0.6.0", "fastapi", "uvicorn", "python-multipart"]
# ///
"""Apertus Basel STT — final F (full audio), read-only.
Run on GPU server: uv run apertus_basel_stt.py
POST /transcribe with multipart field audio; GET /health.
Python: ApertusSTT().load().transcribe_file(path)
Requires HF_TOKEN with read access to the private adapter. No external AI models.
"""
import argparse
import hmac
import io
import json
import math
import subprocess
import tempfile
import os
import threading
import time
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

BASE = 'cpral/Apertus-V1.5-70B-ungated'
BASE_REVISION = '69b7e9278266a1b24271901be00d99b28e38db6a'
ADAPTER = 'jekaxhd/apertus-basel-70b-lora'
# Set this to the exact commit SHA of the verified copy after uploading.
ADAPTER_REVISION = '6d89b93aef607bd4b338f3218f753549fe1ababb'
PROMPT = 'Transkribiere diese Schweizerdeutsch-Aufnahme vollständig in Schweizer Standarddeutsch. Gib nur die Transkription aus.'
SAMPLE_RATE = 24000
BEAMS = 8
MAX_BYTES = 25 * 1024 * 1024
MAX_SECONDS = 30
MAX_NEW_TOKENS = 512


def make_device_map(config):
    n = config.text_config.num_hidden_layers
    cut = n // 2 - 2
    if n != 80:
        raise ValueError('Unexpected decoder depth')
    m = {'model.audio_tokenizer': 0, 'model.vision_tokenizer': 0,
         'model.language_model.embed_tokens': 0, 'model.language_model.rotary_emb': 0,
         'model.language_model.norm': 1, 'lm_head': 0}
    m.update({f'model.language_model.layers.{i}': int(i >= cut) for i in range(n)})
    return m


def decode_audio(raw: bytes):
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError('Audio must be nonempty and at most 25 MiB')
    if raw[4:8] == b'ftyp':
        return decode_compressed(raw)
    try:
        with sf.SoundFile(io.BytesIO(raw)) as f:
            sr = f.samplerate
            if sr <= 0 or f.frames <= 0 or f.frames / sr > MAX_SECONDS:
                raise ValueError('Audio duration must be between 0 and 30 seconds')
            x = f.read(dtype='float32', always_2d=True)
    except (sf.LibsndfileError, RuntimeError) as e:
        return decode_compressed(raw)
    x = x.mean(axis=1)
    if sr != SAMPLE_RATE:
        g = math.gcd(sr, SAMPLE_RATE)
        x = resample_poly(x, SAMPLE_RATE // g, sr // g)
    if not 0 < len(x) <= MAX_SECONDS * SAMPLE_RATE or not np.isfinite(x).all():
        raise ValueError('Invalid audio samples')
    return np.asarray(x, dtype=np.float32)


def decode_compressed(raw):
    import imageio_ffmpeg
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / 'audio.input'
        p.write_bytes(raw)
        cmd = [imageio_ffmpeg.get_ffmpeg_exe(), '-nostdin', '-hide_banner',
               '-loglevel', 'error', '-i', str(p), '-map', '0:a:0', '-vn',
               '-t', str(MAX_SECONDS + 1), '-ac', '1', '-ar', str(SAMPLE_RATE),
               '-f', 'f32le', 'pipe:1']
        try:
            r = subprocess.run(cmd, capture_output=True, check=True, timeout=60)
        except (subprocess.SubprocessError, OSError) as e:
            raise ValueError('Unsupported or corrupt audio') from e
    x = np.frombuffer(r.stdout, dtype='<f4').astype(np.float32, copy=True)
    if not 0 < len(x) <= MAX_SECONDS * SAMPLE_RATE or not np.isfinite(x).all():
        raise ValueError('Audio must be nonempty, valid and at most 30 seconds')
    return x


def make_inputs(processor, x, device):
    msg = [{'role': 'user', 'content': [{'type': 'audio'}, {'type': 'text', 'text': PROMPT}]}]
    prompt = processor.apply_chat_template(msg, tokenize=False, add_generation_prompt=True, enable_thinking=False)
    if isinstance(prompt, list):
        prompt = prompt[0]
    batch = processor(text=prompt, audio=x, sampling_rate=SAMPLE_RATE,
                      return_tensors='pt', add_special_tokens=False)
    keys = ('input_ids', 'attention_mask', 'input_features', 'feature_attention_mask')
    assert all(k in batch for k in keys), list(batch.keys())
    assert batch['feature_attention_mask'].sum().item() == len(x), 'Unexpected audio length'
    return {k: batch[k].to(device) for k in keys}


class ApertusSTT:
    def __init__(self):
        self.model = None
        self.processor = None
        self._lock = threading.Lock()

    def load(self):
        if len(ADAPTER_REVISION) != 40 or any(c not in '0123456789abcdef' for c in ADAPTER_REVISION):
            raise RuntimeError('Set APERTUS_ADAPTER_REVISION to the 40-character SHA of the uploaded adapter before starting')
        import torch
        from huggingface_hub import hf_hub_download
        from transformers import AutoConfig, AutoModelForMultimodalLM, AutoProcessor
        from peft import PeftModel

        with self._lock:
            if self.model is not None:
                return self
            if not torch.cuda.is_available() or torch.cuda.device_count() != 2 or not torch.cuda.is_bf16_supported():
                raise RuntimeError('Expose exactly two BF16 CUDA GPUs (tested on 2 x H200)')
            if any(torch.cuda.get_device_properties(i).total_memory < 125 * 2**30 for i in range(2)):
                raise RuntimeError('This deployment reproduces the 2 x H200 benchmark; >=125 GiB per GPU required')
            meta = json.loads(Path(hf_hub_download(ADAPTER, 'validation.json', revision=ADAPTER_REVISION)).read_text(encoding='utf8'))
            ac = json.loads(Path(hf_hub_download(ADAPTER, 'adapter_config.json', revision=ADAPTER_REVISION)).read_text(encoding='utf8'))
            if (meta['base_revision'] != BASE_REVISION or meta['best_epoch'] != 2
                    or ac.get('base_model_name_or_path') != BASE or ac.get('revision') != BASE_REVISION):
                raise RuntimeError('Unexpected adapter/base configuration')
            config = AutoConfig.from_pretrained(BASE, revision=BASE_REVISION)
            if config.text_config.num_hidden_layers != 80 or config.audio_tokenizer_config.codebook_size != 4096:
                raise RuntimeError('Unexpected Apertus architecture')
            processor = AutoProcessor.from_pretrained(BASE, revision=BASE_REVISION)
            base, info = AutoModelForMultimodalLM.from_pretrained(
                BASE, revision=BASE_REVISION, dtype=torch.bfloat16,
                device_map=make_device_map(config), output_loading_info=True, attn_implementation='eager')
            if info.get('missing_keys') or info.get('mismatched_keys'):
                raise RuntimeError('Unexpected model weights: ' + str(info))
            assert {p.device.type for p in base.parameters()} == {'cuda'}
            assert {p.device.index for p in base.parameters()} == {0, 1}
            assert base.model.audio_tokenizer.dtype == torch.float32
            base.requires_grad_(False); base.eval()
            model = PeftModel.from_pretrained(base, ADAPTER, revision=ADAPTER_REVISION, is_trainable=False)
            model.requires_grad_(False); model.eval()
            assert not any(p.requires_grad for p in model.parameters())
            self.processor = processor
            self.model = model
            print('APERTUS READY; MODE F; FULL AUDIO; BEAM 8; PINNED ATTENTION LORA', flush=True)
        return self

    def _part(self, x, cap):
        import torch
        inputs = make_inputs(self.processor, x, 'cuda:0')
        n = inputs['input_ids'].shape[1]
        decoding = dict(do_sample=False, num_beams=BEAMS, length_penalty=1.0, early_stopping=False)
        with torch.inference_mode():
            out = self.model.generate(**inputs, max_new_tokens=cap, num_return_sequences=1,
                                      use_cache=True, return_dict_in_generate=False, **decoding)
        assert out.ndim == 2 and out.shape[0] == 1 and out.shape[1] >= n
        if not torch.equal(out[0, :n].cpu(), inputs['input_ids'][0].cpu()):
            raise RuntimeError('Generated prefix mismatch')
        ids = out[0, n:]
        return self.processor.tokenizer.decode(ids, skip_special_tokens=True).strip(), ids.numel() >= cap

    def transcribe_bytes(self, raw: bytes):
        return self.transcribe_waveform(decode_audio(raw))

    def transcribe_waveform(self, x):
        # Input must already be mono float PCM at 24 kHz.
        x = np.asarray(x, dtype=np.float32)
        if x.ndim != 1 or not 0 < len(x) <= MAX_SECONDS * SAMPLE_RATE or not np.isfinite(x).all():
            raise ValueError('Expected mono 24 kHz audio, 0–30 seconds')
        if self.model is None:
            raise RuntimeError('Call load() first')
        start = time.monotonic()
        with self._lock:
            text, truncated = self._part(x, MAX_NEW_TOKENS)
        seconds = len(x) / SAMPLE_RATE
        return {'text': text, 'language': 'de-CH', 'mode': 'F', 'method': 'full_audio',
                'num_beams': BEAMS, 'do_sample': False, 'audio_seconds': seconds,
                'processing_seconds': time.monotonic() - start,
                'model': BASE, 'base_revision': BASE_REVISION,
                'adapter': ADAPTER, 'adapter_revision': ADAPTER_REVISION,
                'segments': [{'start': 0.0, 'end': seconds, 'text': text, 'token_cap_reached': truncated}],
                'token_cap_reached': truncated}

    def transcribe_file(self, path):
        with open(path, 'rb') as f:
            return self.transcribe_bytes(f.read(MAX_BYTES + 1))


def create_app(stt=None):
    from contextlib import asynccontextmanager
    from fastapi import FastAPI, File, Header, HTTPException, UploadFile
    from starlette.concurrency import run_in_threadpool

    stt = stt if stt is not None else ApertusSTT()
    api_token = os.environ.get('APERTUS_API_TOKEN', '')

    @asynccontextmanager
    async def lifespan(app):
        await run_in_threadpool(stt.load)
        yield

    app = FastAPI(title='Apertus Basel STT', lifespan=lifespan)

    @app.get('/health')
    def health():
        return {'ready': stt.model is not None, 'mode': 'F', 'num_beams': BEAMS, 'adapter_revision': ADAPTER_REVISION}

    @app.post('/transcribe')
    def transcribe(audio: UploadFile = File(...),
                   authorization: str | None = Header(default=None),
                   x_apertus_api_token: str | None = Header(default=None)):
        if api_token:
            supplied_token = x_apertus_api_token or (authorization or '').removeprefix('Bearer ')
            if not hmac.compare_digest(supplied_token.encode(), api_token.encode()):
                raise HTTPException(401, 'Invalid API token')
        try:
            raw = audio.file.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                raise HTTPException(413, 'Audio exceeds 25 MiB')
            return stt.transcribe_bytes(raw)
        except ValueError as e:
            raise HTTPException(400, str(e)) from e
        finally:
            audio.file.close()

    return app


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('--audio', type=Path, help='Transcribe a local audio file instead of serving HTTP')
    p.add_argument('--host', default='127.0.0.1')
    p.add_argument('--port', type=int, default=8000)
    args = p.parse_args()
    if args.audio:
        result = ApertusSTT().load().transcribe_file(args.audio)
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return
    if args.host not in ('127.0.0.1', 'localhost', '::1') and not os.environ.get('APERTUS_API_TOKEN'):
        p.error('Set APERTUS_API_TOKEN before listening on a non-loopback interface; use HTTPS at the proxy')
    import uvicorn
    uvicorn.run(create_app(), host=args.host, port=args.port, workers=1)


if __name__ == '__main__':
    main()
