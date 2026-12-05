package ch.hackapertus.insurance;

import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;

final class WhisperTranscriber implements SpeechTranscriber {
    private final RestClient client;
    private final URI endpoint;
    private final String model;

    WhisperTranscriber(String baseUrl, String apiKey, String model) {
        URI base = URI.create(baseUrl.endsWith("/") ? baseUrl : baseUrl + "/");
        if (base.getHost() == null || !("http".equalsIgnoreCase(base.getScheme())
                || "https".equalsIgnoreCase(base.getScheme())) || base.getUserInfo() != null
                || base.getQuery() != null || base.getFragment() != null) {
            throw new IllegalArgumentException("Set STT_WHISPER_BASE_URL to an HTTP or HTTPS API base URL.");
        }
        this.endpoint = base.resolve("audio/transcriptions");
        this.model = model;
        var requests = new JdkClientHttpRequestFactory(HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(10))
                .build());
        requests.setReadTimeout(Duration.ofSeconds(75));
        var builder = RestClient.builder().requestFactory(requests);
        if (!apiKey.isEmpty()) {
            builder.defaultHeaders(headers -> headers.setBearerAuth(apiKey));
        }
        client = builder.build();
    }

    @Override
    public String transcribe(AudioRecording recording, String language) {
        var fileHeaders = new HttpHeaders();
        fileHeaders.setContentType(MediaType.parseMediaType(recording.mediaType()));
        fileHeaders.setContentDisposition(ContentDisposition.formData()
                .name("file").filename(recording.filename()).build());
        var parts = new LinkedMultiValueMap<String, Object>();
        parts.add("file", new HttpEntity<>(new ByteArrayResource(recording.bytes()), fileHeaders));
        parts.add("model", model);
        parts.add("response_format", "json");
        if (language != null) {
            parts.add("language", language.equals("gsw") ? "de" : language);
        }
        WhisperResponse response = client.post().uri(endpoint)
                .contentType(MediaType.MULTIPART_FORM_DATA)
                .body(parts)
                .retrieve()
                .body(WhisperResponse.class);
        if (response == null || response.text() == null || response.text().isBlank()) {
            throw new IllegalArgumentException("No complete transcript was produced. Try a shorter recording.");
        }
        return response.text().strip();
    }

    private record WhisperResponse(String text) {}
}
