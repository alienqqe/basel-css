package ch.hackapertus.insurance;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.client.RestClientException;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;

import static org.springframework.http.MediaType.APPLICATION_JSON_VALUE;

@RestController
@RequestMapping(path = "/api", produces = APPLICATION_JSON_VALUE)
final class InsuranceApi {
    private static final int MAX_FILE_BYTES = 5 * 1024 * 1024;
    private static final int MAX_QUESTION_BYTES = 128 * 1024 + ApertusImageReader.MAX_IMAGE_BASE64_CHARACTERS;
    private static final ObjectMapper JSON = new ObjectMapper()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final System.Logger LOGGER = System.getLogger(InsuranceApi.class.getName());

    private final ObjectProvider<InsuranceAssistant> assistants;
    private final ObjectProvider<ApertusTranscriber> transcribers;
    private final ObjectProvider<ApertusTranscriber> fallbackTranscribers;
    private final DialectTranscriber dialectTranscriber;

    InsuranceApi(ObjectProvider<InsuranceAssistant> assistants,
                 @Qualifier("apertusTranscriber") ObjectProvider<ApertusTranscriber> transcribers,
                 @Qualifier("dialectFallbackTranscriber") ObjectProvider<ApertusTranscriber> fallbackTranscribers,
                 DialectTranscriber dialectTranscriber) {
        this.assistants = assistants;
        this.transcribers = transcribers;
        this.fallbackTranscribers = fallbackTranscribers;
        this.dialectTranscriber = dialectTranscriber;
    }

    @PostMapping("/transcribe")
    ResponseEntity<TranscriptResponse> transcribe(
            HttpServletRequest request, @RequestParam(name = "language", required = false) String language,
            @RequestParam(name = "dialect", defaultValue = "auto") String dialect)
            throws IOException {
        var recording = AudioRecording.parse(readBody(request, MAX_FILE_BYTES));
        String languageHint = AudioRecording.languageHint(language);
        if (dialect.strip().equalsIgnoreCase("auto")) {
            return response(HttpStatus.OK,
                    new TranscriptResponse(requireConfigured(transcribers).transcribe(recording, languageHint)));
        }
        try {
            return response(HttpStatus.OK, new TranscriptResponse(dialectTranscriber.transcribe(recording, dialect)));
        } catch (ResponseStatusException | RestClientException exception) {
            LOGGER.log(System.Logger.Level.INFO, "Dialect transcription unavailable. Using standard Apertus.");
            String transcript = requireConfigured(fallbackTranscribers).transcribe(recording, "gsw");
            return response(HttpStatus.OK, new TranscriptResponse(transcript, true));
        }
    }

    @PostMapping("/extract")
    ResponseEntity<DocumentResponse> extract(HttpServletRequest request) throws IOException {
        byte[] document = readBody(request, MAX_FILE_BYTES);
        String mediaType = DocumentExtractor.mediaType(request.getContentType());
        String text = switch (mediaType) {
            case "image/png", "image/jpeg" -> requireConfigured(assistants).readImage(document, mediaType);
            default -> DocumentExtractor.extract(document, mediaType);
        };
        return response(HttpStatus.OK, new DocumentResponse(text));
    }

    @PostMapping("/ask")
    ResponseEntity<InsuranceAssistant.Reply> ask(HttpServletRequest request) throws IOException {
        InsuranceAssistant assistant = requireConfigured(assistants);
        byte[] body = readBody(request, MAX_QUESTION_BYTES);
        InsuranceAssistant.Question question;
        try {
            question = JSON.readValue(body, InsuranceAssistant.Question.class);
        } catch (JsonProcessingException exception) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Send valid question JSON.");
        }
        if (question == null) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Enter a question.");
        }
        return response(HttpStatus.OK, assistant.answer(question));
    }

    private static <T> T requireConfigured(ObjectProvider<T> provider) {
        T component = provider.getIfAvailable();
        if (component == null) {
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Set LLM_API_KEY in .env and restart the app.");
        }
        return component;
    }

    private static byte[] readBody(HttpServletRequest request, int limit) throws IOException {
        byte[] body = request.getInputStream().readNBytes(limit + 1);
        if (body.length == 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Send a non-empty file or question.");
        }
        if (body.length > limit) {
            throw new ResponseStatusException(HttpStatus.CONTENT_TOO_LARGE, "The file or question exceeds the size limit.");
        }
        return body;
    }

    @ExceptionHandler(ResponseStatusException.class)
    ResponseEntity<ErrorResponse> requestError(ResponseStatusException exception) {
        return response(exception.getStatusCode(), new ErrorResponse(exception.getReason()));
    }

    @ExceptionHandler(IllegalArgumentException.class)
    ResponseEntity<ErrorResponse> invalidInput(IllegalArgumentException exception) {
        return response(HttpStatus.BAD_REQUEST, new ErrorResponse(exception.getMessage()));
    }

    @ExceptionHandler(RuntimeException.class)
    ResponseEntity<ErrorResponse> gatewayError(RuntimeException exception) {
        LOGGER.log(System.Logger.Level.WARNING, "Inference request failed ({0}).", exception.getClass().getSimpleName());
        return response(HttpStatus.BAD_GATEWAY,
                new ErrorResponse("The assistant could not complete the request. Check the gateway, key and model."));
    }

    private static <T> ResponseEntity<T> response(HttpStatusCode status, T body) {
        return ResponseEntity.status(status)
                .cacheControl(CacheControl.noStore())
                .header("X-Content-Type-Options", "nosniff")
                .body(body);
    }

    record TranscriptResponse(String transcript, boolean fallback) {
        TranscriptResponse(String transcript) {
            this(transcript, false);
        }
    }
    record DocumentResponse(String text) {}
    record ErrorResponse(String error) {}
}
