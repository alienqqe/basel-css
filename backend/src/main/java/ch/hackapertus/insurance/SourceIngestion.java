package ch.hackapertus.insurance;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Element;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;

final class SourceIngestion {
    static final Path INDEX_PATH = Path.of("data", "insurance_index.json");
    private static final int MAX_PASSAGE_CHARACTERS = 1450;
    private static final String FOPH = "https://www.bag.admin.ch/en/";
    private static final String CSS =
            "https://www.css.ch/en/private-customers/quick-easy/mycss-client-portal.html";
    private static final List<Page> PAGES = List.of(
            new Page("FOPH", FOPH + "health-insurance"),
            new Page("FOPH", FOPH + "health-insurance-for-people-resident-in-switzerland"),
            new Page("FOPH", FOPH + "health-insurance-requirement-to-obtain-insurance-for-persons-resident-in-switzerland"),
            new Page("FOPH", FOPH + "health-insurance-requirement-to-obtain-insurance"),
            new Page("FOPH", FOPH + "health-insurance-premiums-and-co-payment"),
            new Page("FOPH", FOPH + "health-insurance-optional-deductibles"),
            new Page("FOPH", FOPH + "premiums-and-costs-answers-to-frequently-asked-questions"),
            new Page("CSS", CSS)
    );
    record Page(String publisher, String url) {}
    record Passage(String publisher, String url, String title, String section, String text) {}
    record Snapshot(String retrieved, List<Passage> passages) {}

    private SourceIngestion() {}

    static void run() throws IOException {
        List<Passage> passages = new ArrayList<>();
        for (var page : PAGES) {
            var response = Jsoup.connect(page.url())
                    .timeout(20_000)
                    .followRedirects(false)
                    .userAgent("HackApertusBaselInsurance/1.0")
                    .execute();
            if (response.statusCode() != 200) {
                throw new IOException("Unexpected status " + response.statusCode() + " for " + page.url());
            }
            List<Passage> pagePassages = extract(page, response.parse().selectFirst("main"));
            passages.addAll(pagePassages);
            System.out.printf("%s · %s · %d passages%n",
                    page.publisher(), pagePassages.getFirst().title(), pagePassages.size());
        }

        Files.createDirectories(INDEX_PATH.getParent());
        Path temporaryIndex = Files.createTempFile(INDEX_PATH.getParent(), "insurance-index-", ".tmp");
        try {
            new ObjectMapper().writerWithDefaultPrettyPrinter().writeValue(
                    temporaryIndex.toFile(), new Snapshot(LocalDate.now().toString(), passages));
            Files.move(temporaryIndex, INDEX_PATH, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(temporaryIndex);
        }
    }

    static List<Passage> extract(Page page, Element main) throws IOException {
        if (main == null || main.selectFirst("h1") == null) {
            throw new IOException("Missing main content or title for " + page.url());
        }
        main.select("nav, footer, script, style, .sr-only, [role=dialog]").remove();
        String title = main.selectFirst("h1").text();
        String section = title;
        List<Passage> passages = new ArrayList<>();
        StringBuilder text = new StringBuilder();
        for (Element element : main.select("h2,h3,h4,h5,p,li,tr")) {
            String tag = element.normalName();
            if (tag.startsWith("h")) {
                flush(passages, page, title, section, text);
                section = element.text();
                continue;
            }
            boolean tableRow = tag.equals("tr");
            boolean listItemWithBlocks = tag.equals("li")
                    && element.selectFirst("p,li li,table,h2,h3,h4,h5") != null;
            if (listItemWithBlocks || (!tableRow && element.closest("tr") != null)) {
                continue;
            }
            String line = tableRow ? String.join(" | ", element.select("th,td").eachText()) : element.text();
            for (String word : line.split("\\s+")) {
                if (word.isBlank()) {
                    continue;
                }
                if (text.length() + word.length() > MAX_PASSAGE_CHARACTERS) {
                    flush(passages, page, title, section, text);
                }
                if (!text.isEmpty() && text.charAt(text.length() - 1) != '\n') {
                    text.append(' ');
                }
                text.append(word);
            }
            if (!text.isEmpty() && text.charAt(text.length() - 1) != '\n') {
                text.append('\n');
            }
        }
        flush(passages, page, title, section, text);
        if (passages.isEmpty()) {
            throw new IOException("No passages found at " + page.url());
        }
        return passages;
    }

    private static void flush(List<Passage> output, Page page, String title, String section, StringBuilder text) {
        if (!text.isEmpty()) {
            output.add(new Passage(page.publisher(), page.url(), title, section, text.toString().strip()));
            text.setLength(0);
        }
    }
}
