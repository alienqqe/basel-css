package ch.hackapertus.insurance;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;

record AudioRecording(byte[] bytes, String mediaType, String filename) {
    private static final Set<String> LANGUAGES = Set.of("de", "gsw", "fr", "it", "en");

    static AudioRecording parse(byte[] bytes) {
        if (hasSignature(bytes, 0, "RIFF") && hasSignature(bytes, 8, "WAVE")) {
            return new AudioRecording(bytes, "audio/wav", "recording.wav");
        }
        // MP3 may start with metadata or directly with an MPEG audio frame.
        boolean hasFrameSync = bytes.length > 1 && (bytes[0] & 0xFF) == 0xFF
                && (bytes[1] & 0xE0) == 0xE0;
        if (hasSignature(bytes, 0, "ID3") || hasFrameSync) {
            return new AudioRecording(bytes, "audio/mpeg", "recording.mp3");
        }
        throw new IllegalArgumentException("Choose a WAV or MP3 recording.");
    }

    static String languageHint(String language) {
        if (language == null || language.isBlank()) {
            return null;
        }
        String code = language.strip().toLowerCase(Locale.ROOT);
        if (!LANGUAGES.contains(code)) {
            throw new IllegalArgumentException("Use language de, gsw, fr, it or en, or omit it for automatic detection.");
        }
        return code;
    }

    private static boolean hasSignature(byte[] bytes, int offset, String prefix) {
        byte[] signature = prefix.getBytes(StandardCharsets.US_ASCII);
        return bytes.length >= offset + signature.length
                && Arrays.equals(bytes, offset, offset + signature.length, signature, 0, signature.length);
    }
}
