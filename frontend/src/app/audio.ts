const MAX_AUDIO_BYTES = 5 * 1024 * 1024;

// The backend accepts WAV/MP3, not the browser's WebM/MP4 recording container.
export async function recordingToWav(recording: Blob): Promise<Blob> {
  if (!recording.size) throw new Error('The recording is empty. Please record again.');
  const context = new AudioContext();
  try {
    const decoded = await context.decodeAudioData(await recording.arrayBuffer());
    return encodeWav(decoded);
  } finally {
    await context.close();
  }
}

export function encodeWav(audio: AudioBuffer): Blob {
  const dataBytes = audio.length * 2;
  if (dataBytes === 0) throw new Error('The recording is empty. Please record again.');
  if (44 + dataBytes > MAX_AUDIO_BYTES) {
    throw new Error('The recording exceeds 5 MiB. Please record a shorter question.');
  }
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const text = (offset: number, value: string): void => {
    for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i));
  };
  text(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  text(8, 'WAVE');
  text(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, audio.sampleRate, true);
  view.setUint32(28, audio.sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, dataBytes, true);
  const channels = Array.from({ length: audio.numberOfChannels }, (_, channel) => audio.getChannelData(channel));
  for (let i = 0; i < audio.length; i++) {
    let sample = 0;
    for (const channel of channels) sample += channel[i];
    sample = Math.max(-1, Math.min(1, sample / channels.length));
    view.setInt16(44 + i * 2, Math.round(sample * (sample < 0 ? 32768 : 32767)), true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}
