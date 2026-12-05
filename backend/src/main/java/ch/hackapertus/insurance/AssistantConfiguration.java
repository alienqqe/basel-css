package ch.hackapertus.insurance;

import dev.langchain4j.model.openai.OpenAiChatModel;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.env.Environment;
import org.springframework.core.type.AnnotatedTypeMetadata;

import java.io.IOException;
import java.nio.file.Files;
import java.time.Duration;

import static dev.langchain4j.model.chat.Capability.RESPONSE_FORMAT_JSON_SCHEMA;

@Configuration(proxyBeanMethods = false)
class AssistantConfiguration {
    @Bean
    @Conditional(ApertusKeyConfigured.class)
    OpenAiChatModel apertusModel(Environment environment) {
        return buildModel(environment, setting(environment, "LLM_NAME", "swiss-ai/Apertus-v1.5-8B"));
    }

    private static OpenAiChatModel buildModel(Environment environment, String modelName) {
        return OpenAiChatModel.builder()
                .apiKey(setting(environment, "LLM_API_KEY", ""))
                .baseUrl(setting(environment, "LLM_BASE_URL", "https://api.inference.cscs.ch/v1"))
                .modelName(modelName)
                .temperature(0.0)
                .maxTokens(650)
                .maxRetries(0)
                .timeout(Duration.ofSeconds(75))
                .supportedCapabilities(RESPONSE_FORMAT_JSON_SCHEMA)
                .strictJsonSchema(true)
                .logRequests(false)
                .logResponses(false)
                .build();
    }

    @Bean
    @Conditional(ApertusKeyConfigured.class)
    InsuranceAssistant insuranceAssistant(OpenAiChatModel model) throws IOException {
        if (!Files.isRegularFile(SourceIngestion.INDEX_PATH)) {
            throw new IOException("Run the ingest command to build the public-source index.");
        }
        return new InsuranceAssistant(model, new InsuranceRetriever(SourceIngestion.INDEX_PATH));
    }

    @Bean
    @Conditional(ApertusKeyConfigured.class)
    ApertusTranscriber apertusTranscriber(OpenAiChatModel model) {
        return new ApertusTranscriber(model);
    }

    @Bean
    @Conditional(ApertusKeyConfigured.class)
    ApertusTranscriber dialectFallbackTranscriber(Environment environment) {
        return new ApertusTranscriber(buildModel(environment,
                setting(environment, "STT_FALLBACK_MODEL", "swiss-ai/Apertus-v1.5-70B")));
    }

    private static String setting(Environment environment, String name, String defaultValue) {
        String value = environment.getProperty(name, defaultValue).strip();
        return value.isEmpty() ? defaultValue : value;
    }

    static class ApertusKeyConfigured implements Condition {
        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            return !setting(context.getEnvironment(), "LLM_API_KEY", "").isEmpty();
        }
    }
}
