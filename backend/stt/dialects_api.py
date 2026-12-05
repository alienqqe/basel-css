"""Serve the supplied Wallis and Innerschweiz adapters through one API."""

import argparse
import hmac
import os
from contextlib import asynccontextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Literal

import soundfile as sf
import uvicorn
from fastapi import FastAPI, File, Header, HTTPException, UploadFile
from starlette.concurrency import run_in_threadpool

from apertus_basel_stt import MAX_BYTES, SAMPLE_RATE, decode_audio
from dialects.apertus_dialects import ROOT, ApertusDialects

DIALECT_PROFILES = {
    "wallis": "walliserdeutsch",
    "innerschweiz": "innerschweizerdeutsch",
}


def create_app(adapter_root, api_token, engine_factory=ApertusDialects):
    @asynccontextmanager
    async def lifespan(app):
        app.state.engine = await run_in_threadpool(engine_factory, adapter_root)
        yield

    app = FastAPI(title="Apertus dialect transcription", lifespan=lifespan)

    @app.get("/health")
    def health():
        return {"ready": True}

    @app.post("/transcribe/{dialect}")
    def transcribe(
        dialect: Literal["wallis", "innerschweiz"],
        audio: UploadFile = File(...),
        authorization: str | None = Header(default=None),
    ):
        if api_token and not hmac.compare_digest(authorization or "", "Bearer " + api_token):
            raise HTTPException(401, "Invalid API token")
        raw = audio.file.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise HTTPException(413, "Audio exceeds 25 MiB")
        try:
            samples = decode_audio(raw)
        except ValueError as error:
            raise HTTPException(400, str(error)) from error

        with TemporaryDirectory() as directory:
            wav = Path(directory) / "recording.wav"
            sf.write(wav, samples, SAMPLE_RATE)
            text = app.state.engine.transcribe(wav, DIALECT_PROFILES[dialect])
        if not text:
            raise HTTPException(400, "No transcript was produced")
        return {"text": text}

    return app


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--adapter-root", type=Path, default=ROOT)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    api_token = os.environ.get("APERTUS_API_TOKEN", "")
    if args.host not in {"127.0.0.1", "localhost", "::1"} and not api_token:
        parser.error("Set APERTUS_API_TOKEN before listening on a non-loopback interface.")
    uvicorn.run(create_app(args.adapter_root, api_token), host=args.host, port=args.port, workers=1)


if __name__ == "__main__":
    main()
