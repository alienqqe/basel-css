package ch.hackapertus.insurance;

import org.apache.pdfbox.Loader;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.text.PDFTextStripper;

import java.io.IOException;
import java.io.Writer;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

final class DocumentExtractor {
    static final int MAX_TEXT_CHARACTERS = 12_000;
    private static final int MAX_PAGES = 20;

    private DocumentExtractor() {}

    static String mediaType(String contentType) {
        return contentType == null ? "" : contentType.split(";", 2)[0].strip().toLowerCase(Locale.ROOT);
    }

    static String extract(byte[] bytes, String type) {
        String text;
        if (type.equals("application/pdf")) {
            try (PDDocument document = Loader.loadPDF(bytes)) {
                if (document.isEncrypted() || !document.getCurrentAccessPermission().canExtractContent()) {
                    throw new IllegalArgumentException("Use an unencrypted PDF that allows text extraction.");
                }
                if (document.getNumberOfPages() > MAX_PAGES) {
                    throw new IllegalArgumentException("Use a PDF with at most 20 pages.");
                }
                var writer = new LimitedTextWriter();
                new PDFTextStripper().writeText(document, writer);
                text = writer.text.toString();
            } catch (IOException exception) {
                throw new IllegalArgumentException("Cannot read this PDF. Use an unencrypted, text-based PDF.");
            }
        } else if (type.equals("text/plain")) {
            if (bytes.length > MAX_TEXT_CHARACTERS * 3 + 3) {
                throw new IllegalArgumentException("Use a document with at most 12,000 characters.");
            }
            try {
                text = StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes)).toString();
            } catch (CharacterCodingException exception) {
                throw new IllegalArgumentException("Save the text file as UTF-8 and upload it again.");
            }
            if (text.startsWith("\uFEFF")) text = text.substring(1);
        } else {
            throw new IllegalArgumentException("Choose a PDF, UTF-8 TXT, PNG or JPEG file.");
        }
        return validateText(text, "No readable text found. Scanned PDFs need a text-based version.");
    }

    static String validateText(String text, String emptyMessage) {
        text = text.strip();
        if (text.isEmpty()) {
            throw new IllegalArgumentException(emptyMessage);
        }
        if (text.length() > MAX_TEXT_CHARACTERS) {
            throw new IllegalArgumentException("Use a document with at most 12,000 characters.");
        }
        if (text.codePoints().anyMatch(character -> Character.isISOControl(character) && !Character.isWhitespace(character))) {
            throw new IllegalArgumentException("The document contains non-text data. Choose a PDF or UTF-8 TXT file.");
        }
        return text;
    }

    private static final class LimitedTextWriter extends Writer {
        private final StringBuilder text = new StringBuilder();

        @Override
        public void write(char[] characters, int offset, int length) {
            if (text.length() + length > MAX_TEXT_CHARACTERS) {
                throw new IllegalArgumentException("Use a document with at most 12,000 characters.");
            }
            text.append(characters, offset, length);
        }

        @Override
        public void flush() { /* In-memory text has no buffered output to flush. */ }

        @Override
        public void close() { /* No external resources are owned by this writer. */ }
    }
}
