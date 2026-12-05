package ch.hackapertus.insurance;

import com.fasterxml.jackson.databind.ObjectMapper;
import dev.langchain4j.data.document.Metadata;
import dev.langchain4j.data.segment.TextSegment;
import dev.langchain4j.rag.content.Content;
import dev.langchain4j.rag.content.retriever.ContentRetriever;
import dev.langchain4j.rag.query.Query;
import org.apache.lucene.analysis.en.EnglishAnalyzer;
import org.apache.lucene.document.Document;
import org.apache.lucene.document.Field;
import org.apache.lucene.document.StoredField;
import org.apache.lucene.document.TextField;
import org.apache.lucene.index.DirectoryReader;
import org.apache.lucene.index.IndexWriter;
import org.apache.lucene.index.IndexWriterConfig;
import org.apache.lucene.search.IndexSearcher;
import org.apache.lucene.search.ScoreDoc;
import org.apache.lucene.store.ByteBuffersDirectory;
import org.apache.lucene.util.QueryBuilder;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

final class InsuranceRetriever implements ContentRetriever {
    private static final int MAX_PASSAGES = 7;
    private static final String SEARCH_TEXT = "text";
    private static final String PASSAGE_ID = "passageId";

    private final List<Content> passages;
    private final IndexSearcher searcher;
    private final QueryBuilder queryBuilder;

    InsuranceRetriever(Path indexPath) throws IOException {
        SourceIngestion.Snapshot snapshot = new ObjectMapper().readValue(
                indexPath.toFile(), SourceIngestion.Snapshot.class);
        if (snapshot.passages().isEmpty()) {
            throw new IOException("Insurance index is empty. Run ingestion first.");
        }

        // The search index lives in memory for the lifetime of the service.
        var directory = new ByteBuffersDirectory();
        var analyzer = new EnglishAnalyzer();
        List<Content> indexedPassages = new ArrayList<>();
        try (var writer = new IndexWriter(directory, new IndexWriterConfig(analyzer))) {
            for (SourceIngestion.Passage passage : snapshot.passages()) {
                int id = indexedPassages.size() + 1;
                Document document = new Document();
                document.add(new StoredField(PASSAGE_ID, id));
                document.add(new TextField(SEARCH_TEXT,
                        passage.section() + "\n" + passage.text(), Field.Store.NO));
                writer.addDocument(document);
                indexedPassages.add(toContent(passage, id));
            }
        }
        passages = List.copyOf(indexedPassages);
        searcher = new IndexSearcher(DirectoryReader.open(directory));
        queryBuilder = new QueryBuilder(analyzer);
    }

    @Override
    public List<Content> retrieve(Query query) {
        var searchQuery = queryBuilder.createBooleanQuery(SEARCH_TEXT, query.text());
        if (searchQuery == null) {
            return List.of();
        }

        try {
            var storedFields = searcher.storedFields();
            List<Content> results = new ArrayList<>();
            for (ScoreDoc hit : searcher.search(searchQuery, MAX_PASSAGES).scoreDocs) {
                int id = storedFields.document(hit.doc).getField(PASSAGE_ID).numericValue().intValue();
                results.add(passages.get(id - 1));
            }
            return results;
        } catch (IOException exception) {
            throw new UncheckedIOException("Could not search the insurance index.", exception);
        }
    }

    private static Content toContent(SourceIngestion.Passage passage, int id) {
        Metadata metadata = Metadata.from(Map.of(
                "id", id, "url", passage.url(), "title", passage.title(), "publisher", passage.publisher()));
        String text = "[%d] %s / %s%n%s".formatted(id, passage.title(), passage.section(), passage.text());
        return Content.from(TextSegment.from(text, metadata));
    }
}
