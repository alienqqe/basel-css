package ch.hackapertus.insurance;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonProperty;
import org.springframework.core.env.Environment;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.util.Locale;

@Component
final class DialectTranscriber {
    private final Environment environment;
    private final RestClient client;

    DialectTranscriber(Environment environment) {
        this.environment = environment;
        var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        var requests = new JdkClientHttpRequestFactory(http);
        requests.setReadTimeout(Duration.ofSeconds(120));
        client = RestClient.builder().requestFactory(requests).build();
    }

    String transcribe(AudioRecording recording, String selection) {
        Dialect dialect = Dialect.parse(selection);
        String prefix = "STT_" + dialect.name();
        String url = environment.getProperty(prefix + "_URL", "").strip();
        if (url.isEmpty()) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    dialect.label + " transcription is not configured yet. Choose Automatic to use standard Apertus.");
        }
        URI endpoint;
        try {
            endpoint = URI.create(url);
        } catch (IllegalArgumentException exception) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    dialect.label + " transcription needs a valid HTTP or HTTPS endpoint.");
        }
        if (endpoint.getHost() == null
                || !("http".equalsIgnoreCase(endpoint.getScheme()) || "https".equalsIgnoreCase(endpoint.getScheme()))) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    dialect.label + " transcription needs a valid HTTP or HTTPS endpoint.");
        }

        var partHeaders = new HttpHeaders();
        partHeaders.setContentType(MediaType.parseMediaType(recording.mediaType()));
        partHeaders.setContentDispositionFormData("audio", recording.filename());
        var body = new LinkedMultiValueMap<String, Object>();
        body.add("audio", new HttpEntity<>(new ByteArrayResource(recording.bytes()), partHeaders));
        String token = environment.getProperty(prefix + "_TOKEN", "").strip();
        Transcription result;
        try {
            result = client.post().uri(endpoint)
                    .contentType(MediaType.MULTIPART_FORM_DATA)
                    .headers(headers -> {
                        if (!token.isEmpty()) {
                            headers.setBearerAuth(token);
                            if (dialect == Dialect.BASEL) headers.set("X-Apertus-Api-Token", token);
                        }
                    })
                    .body(body)
                    .retrieve()
                    .body(Transcription.class);
        } catch (RestClientResponseException exception) {
            int status = exception.getStatusCode().value();
            if (status == 400 || status == 413 || status == 415 || status == 422) {
                throw new IllegalArgumentException("Send a valid recording of up to 30 seconds.");
            }
            throw exception;
        }
        if (result == null || result.text() == null || result.text().isBlank() || result.tokenCapReached()) {
            throw new IllegalArgumentException("No complete transcript was produced. Try a shorter recording.");
        }
        return result.text().strip();
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    private record Transcription(String text, @JsonProperty("token_cap_reached") boolean tokenCapReached) {}

    private enum Dialect {
        BASEL("Basel"), INNERSCHWEIZ("Innerschweiz"), BERN("Bern"), WALLIS("Wallis");

        final String label;

        Dialect(String label) {
            this.label = label;
        }

        static Dialect parse(String selection) {
            try {
                return valueOf(selection.strip().toUpperCase(Locale.ROOT));
            } catch (IllegalArgumentException exception) {
                throw new IllegalArgumentException("Choose Basel, Innerschweiz, Bern, Wallis or Automatic.");
            }
        }
    }
}
