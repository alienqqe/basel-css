"""Local inference integration: one base model, two selectable PEFT adapters."""
import json
import re
import threading
from pathlib import Path
from tempfile import TemporaryDirectory
from math import gcd

ROOT = Path(__file__).resolve().parent
CONFIG = json.loads((ROOT / 'dialects.json').read_text(encoding='utf-8'))
DIALECT_PROMPT = 'Transkribiere die gesamte Aufnahme wortgetreu im gesprochenen Schweizerdeutschen Dialekt. Gib nur die Transkription aus.'
STANDARD_PROMPT = 'Transkribiere die gesamte Schweizerdeutsche Aufnahme sinngemäss und vollständig in Schweizer Standarddeutsch. Gib nur den Text aus.'

class ApertusDialects:
    def __init__(self, root=ROOT):
        import torch
        from transformers import AutoProcessor, AutoModelForMultimodalLM
        from peft import PeftModel
        self.root = Path(root)
        self.lock = threading.Lock()
        self.torch = torch
        profiles = CONFIG['profiles']
        paths = {name: self.root / p['adapter'] for name,p in profiles.items()}
        for name, path in paths.items():
            for filename in ('adapter_config.json', 'adapter_model.safetensors', 'run.json'):
                if not (path / filename).is_file():
                    raise FileNotFoundError(path / filename)
            meta = json.loads((path / 'run.json').read_text(encoding='utf-8'))
            if meta.get('revision') != CONFIG['base_revision'] or meta.get('base_model') != CONFIG['base_model']:
                raise RuntimeError(f'{name}: adapter/base provenance mismatch')
        if torch.cuda.device_count() < 2:
            raise RuntimeError('Tested BF16 setup requires two GPUs (H200 x2).')
        model_id, rev = CONFIG['base_model'], CONFIG['base_revision']
        self.processor = AutoProcessor.from_pretrained(model_id, revision=rev)
        self.processor.tokenizer.padding_side = 'left'
        base, info = AutoModelForMultimodalLM.from_pretrained(model_id, revision=rev,
            dtype=torch.bfloat16, device_map='balanced', max_memory={0:'112GiB',1:'112GiB'},
            attn_implementation='eager', output_loading_info=True)
        if any('audio_tokenizer' in str(k) for group in ('missing_keys','mismatched_keys') for k in info.get(group,())):
            raise RuntimeError('Missing audio weights')
        if any(str(v) in ('cpu','disk') for v in getattr(base,'hf_device_map',{}).values()):
            raise RuntimeError('Unexpected CPU/disk offload')
        media = [p for n,p in base.named_parameters() if 'audio_tokenizer' in n and p.is_floating_point()]
        if not media or any(p.dtype != torch.float32 for p in media):
            raise RuntimeError('Native audio tokenizer must be FP32')
        self.device = base.get_input_embeddings().weight.device
        self.model = PeftModel.from_pretrained(base, str(paths['walliserdeutsch']), adapter_name='walliserdeutsch', is_trainable=False)
        self.model.load_adapter(str(paths['innerschweizerdeutsch']), adapter_name='innerschweizerdeutsch', is_trainable=False)
        self.model.eval().requires_grad_(False)

    def transcribe(self, audio_path, dialect, standard=False):
        import soundfile as sf
        from scipy.signal import resample_poly
        if dialect not in CONFIG['profiles']:
            raise ValueError(f'Unknown dialect: {dialect}')
        samples, rate = sf.read(str(audio_path), dtype='float32', always_2d=True)
        samples = samples.mean(axis=1)
        target = CONFIG['sample_rate']
        if rate != target:
            factor = gcd(rate, target)
            samples = resample_poly(samples, target//factor, rate//factor)
        with TemporaryDirectory() as tmp:
            wav = Path(tmp) / 'audio.wav'
            sf.write(wav, samples, target, subtype='PCM_16')
            with self.lock, self.torch.inference_mode():
                self.model.set_adapter(dialect)
                self.model.requires_grad_(False)
                prompt = STANDARD_PROMPT if standard else DIALECT_PROMPT
                msgs = [[{'role':'user','content':[{'type':'audio','path':str(wav)},{'type':'text','text':prompt}]}]]
                x = self.processor.apply_chat_template(msgs, tokenize=True, return_dict=True,
                    return_tensors='pt', add_generation_prompt=True, enable_thinking=False, padding=True)
                x = {k:v.to(self.device) if self.torch.is_tensor(v) else v for k,v in x.items()}
                ids = self.model.generate(**x, max_new_tokens=CONFIG['max_new_tokens'],
                    num_beams=CONFIG['profiles'][dialect]['num_beams'], do_sample=False, use_cache=True)
                raw = self.processor.tokenizer.decode(ids[0,x['input_ids'].shape[1]:], skip_special_tokens=False)
                if '<|inner_suffix|>' in raw:
                    raw = raw.rsplit('<|inner_suffix|>',1)[1]
                elif '<|inner_prefix|>' in raw:
                    raise RuntimeError('Incomplete model output')
                return re.sub(r'<\|[^>]+\|>|<pad>|</?s>','',raw).strip()

if __name__ == '__main__':
    import argparse
    p=argparse.ArgumentParser()
    p.add_argument('audio'); p.add_argument('--dialect', choices=list(CONFIG['profiles']), required=True)
    p.add_argument('--standard',action='store_true')
    a=p.parse_args()
    print(ApertusDialects().transcribe(a.audio,a.dialect,a.standard))
