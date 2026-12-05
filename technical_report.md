# Swiss Insurance Assistant

**Team:** Ctrl + Alt + WIN

**Report:** arc42 technical architecture

## 1. Introduction and goals

The assistant helps people understand Swiss basic health insurance and navigate the public myCSS portal. Users can type a question, review a speech transcript, or attach a document. The Angular widget returns text and official source links. Quality goals include traceable answers, focused clarification, and clear handling of missing evidence.

## 2. Architecture constraints

- Java 21 and Spring Boot provide the HTTP API. LangChain4j coordinates search and answer validation.
- Apertus v1.5 8B handles transcription, image text extraction and answers.
- The service binds to loopback by default. It downloads only approved public pages. Use public or synthetic inputs with external inference.

## 3. Context and scope

| Interface | Interaction |
| --- | --- |
| Browser and Spring Boot API | The browser sends text or attachments and keeps transient conversation state. The API provides transcription, text extraction, and question answering. |
| FOPH website and public myCSS page | The backend fetches content from both sites and saves the relevant text locally. |
| Apertus API | Processes audio, images and text. |

`POST /api/transcribe` accepts WAV or MP3. `POST /api/extract` accepts PDF, TXT, PNG or JPEG. Both limit uploads to 5 MiB. `POST /api/ask` accepts JSON up to 128 KiB with a question and optional language, prior turn or extracted document text. Replies include mode, text, language and source links.

## 4. Solution strategy

The backend downloads approved FOPH and myCSS pages, extracts their text and saves it in a local JSON file. For an insurance question, Apertus identifies the topic and prepares search terms. Apache Lucene, a text search library, ranks passages in the local copy. LangChain4j sends the best matches to Apertus to use in its answer. Java verifies that each citation refers to a retrieved passage. Apertus reviews whether the answer addresses the question, uses the right language and is supported by the cited text. For bill estimates, Java calculates the amounts from the reviewed inputs.

## 5. Building block view

```mermaid
flowchart LR
    UI[Angular App and ChatApi] --> API[InsuranceApi]
    API --> Speech[ApertusTranscriber]
    API --> Extract[Document and image extraction]
    API --> Assistant[InsuranceAssistant]
    Assistant --> Screen[QuestionScreening]
    Assistant --> Search[InsuranceRetriever]
    Assistant --> Review[AnswerGuardrails]
```

| Building block | Responsibility |
| --- | --- |
| Angular `App` and `ChatApi` | Manage the draft, attachments, history and source links. Convert browser recordings to mono PCM WAV. |
| `InsuranceApi` | Expose the three operations, bound request sizes and map failures to HTTP responses. |
| `SourceIngestion` and `InsuranceRetriever` | Fetch eight allowlisted pages, write the snapshot atomically and build the in-memory Lucene index. |
| `InsuranceAssistant` and `QuestionScreening` | Resolve follow-up references, select the reply language and route requests for conversation, documents, or official insurance guidance. |
| `AnswerGuardrails` and `CostSharingEstimate` | Check draft format, citations and claims, and calculate bill estimates from reviewed inputs. |
| `ApertusTranscriber`, `DocumentExtractor`, `ApertusImageReader` | Use Apertus for speech transcription and image text extraction. Extract PDF and TXT locally. |

## 6. Runtime view

1. **Prepare input.** Users can edit a transcript. The widget attaches extracted document text or sends recent context for a follow-up.
2. **Screen.** Java checks for identifiers. Apertus classifies the latest message. An unclear reference can receive a localized clarification. The interface language is independent of the detected reply language, including Swiss German.
3. **Retrieve and answer.** Insurance questions use the local index. The answer review checks grounding and citations. The service can revise a prose draft once after failed review or an unsupported link.
4. **Return a result.** The widget displays a sourced reply, clarification or localized fallback. A failed HTTP request leaves the user able to retry with their draft.

## 7. Deployment view

Use Java 21 and Maven. From the repository root, run:

```sh
cd backend
cp .env.example .env
# Set LLM_NAME, LLM_BASE_URL and LLM_API_KEY in .env
mvn package
java -jar target/insurance-assistant.jar ingest
java -jar target/insurance-assistant.jar
```

The `ingest` command downloads the approved pages and refreshes the local copy.

In another terminal, start the client from the repository root:

```sh
cd frontend
npm ci
npm start
```

Open [localhost:4200](http://127.0.0.1:4200). The Angular development proxy forwards `/api` to `127.0.0.1:8080`. Use `npm run build` for static production files and serve them over HTTPS with a same-origin API proxy. Microphone capture requires a secure context such as HTTPS or localhost. The backend loads `backend/data/insurance_index.json` at startup. Refreshing it requires public-site access.

Swiss-hosted inference targets the CSCS gateway. A disconnected deployment would require staged software dependencies and source snapshot, plus locally served multimodal inference. Disconnected deployment remains unverified.

## 8. Crosscutting concepts

- **Model roles.** Apertus v1.5 8B handles transcription, image text extraction, language detection, routing, search queries, answer generation and review.
- **Inference boundary.** Audio and pictures go to inference before text redaction. PDF and TXT extraction stays local. Answer requests can include the current question, prior turns, redacted document text, official excerpts and drafts.
- **Application controls.** Java bounds requests and documents, checks common identifiers, disables model payload logging, and processes uploads in memory. The public source snapshot stays on disk and is excluded from Git.
- **Data.** The corpus contains seven public FOPH pages and the public myCSS page. Publisher terms apply. The challenge set contains ten scripted insurance questions with audio and transcripts in French and Swiss German dialects, and synthetic statement PDFs serve as document inputs. Evaluation files stay out of the search corpus.
- **Licences.** Repository code uses Apache 2.0. The Apertus model card lists Apache 2.0 and an acceptable use policy. This report uses CC BY 4.0.

## 9. Architectural decisions

| Decision | Consequence |
| --- | --- |
| Single Java service and stateless HTTP API | The UI supplies follow-up context, and future clients can use the same API. |
| Local Lucene index | Retrieval uses a reproducible snapshot. Coverage depends on the allowlist, and ranking depends on query wording. |
| Separate transcription and answering | Users can correct recognition errors. Audio requires a separate inference call. |
| Structured drafts and validated citations | Only retrieved passage IDs produce source links. Model review remains probabilistic. |
| Java calculates payment shares | Arithmetic is reproducible. The result still depends on extracted amounts and whether the standard rule applies. |

## 10. Quality requirements

| Scenario | Verification |
| --- | --- |
| Covered CHF 1,000 bill, CHF 300 deductible left, room under the cap | Live verification returned CHF 70 co-payment, CHF 370 patient share and CHF 630 insurer share with FOPH citations. |
| Invoicing question in French | Live verification returned a French reply with a myCSS citation. |
| “Explain the second one in French” after deductible and co-payment definitions | Live verification resolved co-payment and replied in French. Without prior context it asked for clarification. An unrelated recipe request received a scope reply. |
| Identifiers or citation IDs absent from retrieval | A local smoke test exercised the identifier handoff and rejection of an unknown citation ID. |
| Audio and attachment workflow | Integration checks exercised limits, transcript review and client error recovery. A live French sample preserved the CHF 200 amount despite wording errors. |

Maven verification and the Angular production build passed during development. Some integration checks used local fixtures for gateway paths. Live checks covered selected cases. Full dialect recognition and end-to-end factual accuracy remain open.

## 11. Risks and technical debt

- **Grounding.** Model review can miss unsupported generalizations or irrelevant guidance. For example, a reply can overstate what happens after reaching the annual co-payment cap.
- **Speech and retrieval.** Dialect transcription can change intent or amounts. English query preparation and keyword search can miss relevant passages. Draft revision adds latency.
- **Public deployment.** Identifier matching is incomplete and raw media can reach inference before filtering. Public deployment needs authentication, rate limits, reviewed gateway retention settings and resource isolation for PDF parsing. Scanned-only and encrypted PDFs are unsupported.

## 12. Glossary

| Term | Meaning |
| --- | --- |
| FOPH / BAG | Swiss Federal Office of Public Health |
| Franchise | Deductible applied to covered costs before standard co-payment |
| Selbstbehalt / quote-part | Co-payment above the deductible, subject to the applicable cap |
| RAG | Retrieval-augmented generation |
| myCSS | CSS customer portal |

## References

- [arc42 architecture template](https://arc42.org/overview/) and [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- [Apertus v1.5 8B model card](https://huggingface.co/swiss-ai/Apertus-v1.5-8B) and [CSCS inference API](https://docs.cscs.ch/services/inference/api/).
- [FOPH health insurance](https://www.bag.admin.ch/en/health-insurance), [FOPH premiums and co-payment](https://www.bag.admin.ch/en/health-insurance-premiums-and-co-payment), and [myCSS portal](https://www.css.ch/en/private-customers/quick-easy/mycss-client-portal.html).
- [LangChain4j](https://github.com/langchain4j/langchain4j) 1.23.0, [Apache Lucene](https://lucene.apache.org/core/10_3_2/) 10.3.2, and [Apache PDFBox](https://pdfbox.apache.org/) 3.0.8.
