package ch.hackapertus.insurance;

interface SpeechTranscriber {
    String transcribe(AudioRecording recording, String language);
}
