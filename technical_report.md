# Voicebot for Swiss Health Insurance Customers

**Team:** Ctrl + Alt + WIN

## 1. Introduction and goals

The voicebot helps people understand Swiss health insurance and use the public myCSS portal. The web chat accepts typed or spoken questions and attachments. With AR glasses, users speak their questions, read the answers and scan documents to attach to the chat.

## 2. Architecture constraints

- The backend uses Java 21 and Spring Boot. LangChain4j connects the search and answer steps.
- Apertus transcribes audio, reads text from images and answers questions.

## 3. Context and scope

| Interface | What it does |
| --- | --- |
| Browser and Spring Boot API | The browser sends questions and files to the backend and keeps the recent chat messages. |
| AR glasses | Users ask by voice, read text replies and attach document scans. |
| FOPH website and public myCSS page | The backend downloads text from the Federal Office of Public Health (FOPH) website and the public myCSS page. |
| Apertus API | Processes audio, images and text. |

`POST /api/transcribe` accepts WAV and MP3. `POST /api/extract` reads PDF, TXT, PNG and JPEG. Both accept files up to 5 MiB. `POST /api/ask` accepts a question and can include the previous turn or text from a file. The request limit is 128 KiB.

## 4. Solution strategy

The backend saves text from the FOPH and myCSS websites in a local file. For an insurance question, Apertus picks search terms. Apache Lucene ranks the matching passages. LangChain4j adds the top-ranked passages to the request sent to Apertus. For bill estimates, Java does the math using the checked amounts.

**Guardrails.** If the backend detects a labelled insurance number in the question, it asks the user to leave it out and stops before sending the text to Apertus. The bot can ask for clarification or decline an off-topic request. Java checks that citations point to passages found for the question. Apertus checks whether those passages support the answer and whether the reply uses the right language. The bot can try one rewrite or say it cannot answer.

## 5. Building block view

```mermaid
flowchart LR
    UI[Web chat] --> API[InsuranceApi]
    AR[AR glasses chat] --> API
    API --> Speech[ApertusTranscriber]
    API --> Extract[Document and image extraction]
    API --> Assistant[InsuranceAssistant]
    Assistant --> Screen[QuestionScreening]
    Assistant --> Search[InsuranceRetriever]
    Assistant --> Review[AnswerGuardrails]
```

| Building block | What it does |
| --- | --- |
| Angular `App` and `ChatApi` | Run the chat window, handle uploads and turn microphone recordings into WAV files. |
| `InsuranceApi` | Receive requests, check file sizes and return replies or errors. |
| `SourceIngestion` and `InsuranceRetriever` | Download the approved pages, save their text and make it searchable with Lucene. |
| `InsuranceAssistant` and `QuestionScreening` | Work out what the user is asking, use the previous turn when needed and choose the reply language. |
| `AnswerGuardrails` and `CostSharingEstimate` | Check draft answers and their sources, and calculate bill estimates. |
| `ApertusTranscriber`, `DocumentExtractor`, `ApertusImageReader` | Send audio and pictures to Apertus. Read PDF and TXT files on the backend. |

## 6. Runtime view

1. **Send a question.** Apertus turns a voice message into a transcript. In the browser, the user can edit it before sending it. In AR, the user speaks the question and can attach a document scanned with the glasses.
2. **Check the request.** The guardrails check for personal details and work out whether to answer, ask a follow-up question or decline.
3. **Find and check an answer.** The backend searches its saved website text for insurance questions. The guardrails check the draft and its sources.
4. **Show the reply.** The bot replies in the user's language, including Swiss German where possible. If a request fails, the chat keeps the draft so the user can retry.

## 7. Deployment view

Use Java 21 and Maven. Start the backend from the repository root.

```sh
cd backend
cp .env.example .env
# Set LLM_NAME, LLM_BASE_URL and LLM_API_KEY in .env
mvn package
java -jar target/insurance-assistant.jar ingest
java -jar target/insurance-assistant.jar
```

The model ID is `swiss-ai/Apertus-v1.5-8B`. The `ingest` command downloads the approved pages and updates the saved text.

In another terminal, start the chat from the repository root.

```sh
cd frontend
npm ci
npm start
```

Open [localhost:4200](http://127.0.0.1:4200). The chat sends requests to the backend on port 8080. The backend loads the saved website text from `backend/data/insurance_index.json` when it starts.

## 8. Crosscutting concepts

- **What Apertus does.** It turns audio and images into text, identifies the user's language, prepares search terms, and writes and checks answers.
- **What we send.** The app sends audio and pictures to Apertus as uploaded. The backend reads PDFs and text files locally. Apertus can receive the question, earlier messages, text from attachments with common personal details removed, website excerpts and draft answers.
- **What we keep.** The backend limits file sizes, checks for common personal details and does not log what it sends to the model. It handles uploads in memory and saves the public website text locally. Use public or made-up data with an external model server.
- **Search and test data.** The bot searches public FOPH and myCSS pages. We test with sample questions that have audio and transcripts in French and Swiss German, plus made-up insurance statements.

## 9. Architectural decisions

| Decision | Why we chose it |
| --- | --- |
| One Java backend | The browser sends the previous turn with a follow-up. Other apps can use the same API. |
| Local text search with Lucene | The chat searches saved pages, so it can still search if those websites are down. |
| Transcribe before answering | Users can correct the transcript before asking their question. |
| Check sources before replying | Links come from the pages found for that question. |
| Calculate bills in Java | The same numbers and rules give the same result. |

## 10. Quality requirements

| What we tried | What happened |
| --- | --- |
| CHF 1,000 covered bill, CHF 300 deductible left, room under the co-payment limit | The bot gave an estimate with an FOPH source. The patient pays CHF 370, including CHF 70 co-payment. The insurer pays CHF 630. |
| Question in French about sending a bill | The reply was in French and linked to myCSS. |
| “Explain the second one in French” | After a reply about the deductible and co-payment, the bot explained co-payment in French. In a new chat, it asked what the user meant. |
| Personal details or unknown sources | A local test checked how the bot handled an insurance number and a citation it could not match. |
| Audio and attachments | We checked upload limits, transcript editing and retrying after errors. One French transcript kept CHF 200 but got some words wrong. |

We tested selected cases with Apertus. Some API and browser tests used a stand-in server. More testing is needed across dialects and insurance questions.

## 11. Risks and technical debt

- **Guardrails.** They can miss mistakes. For example, the bot can overstate what the insurer pays after the co-payment limit is reached.
- **Speech and search.** The bot can mishear dialect words or amounts, and a search can miss useful text. Retrying an answer can take longer.
- **myCSS integration.** The prototype was built without access to a myCSS test environment. It still needs to be connected to CSS systems, including sign-in and access controls.
