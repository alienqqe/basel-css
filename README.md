# Hack Apertus Basel — Challenge Partner: CSS

`team name`

Template repository for [Hack Apertus](https://hackapertus.ch/) submissions.
Every project keeps the same layout, so organizers and judges find the same
things in the same place.

Submissions must use the v1.5 Apertus model family.
The submission must comply with the [HackApertus T&C](https://hackapertus.ch/terms-and-conditions) and the [model and challenge requirements](https://hackapertus.notion.site/basel-challenges-model-requirements)

## 🎯 The Challenge

Voicebot for Swiss Health Insurance Customers

The voicebot that helps customers understand the Swiss health insurance system, with sources and clarifying questions.

## 🔧 Resources & Tools

Check our resources & tools page for detailed information:
[Resources & Tools](https://hackapertus.notion.site/basel-resources-tools)

| Models           | URL                                      |
|------------------|------------------------------------------|
| Apertus v1.5 8B  | [huggingface.co/swiss-ai/Apertus-v1.5-8B](https://huggingface.co/swiss-ai/Apertus-v1.5-8B)  |
| Apertus v1.5 70B | [huggingface.co/swiss-ai/Apertus-v1.5-70B](https://huggingface.co/swiss-ai/Apertus-v1.5-70B) |

## The structure

Keep the files and directories as shown below — don't rename or move them.

| Path | What it is |
| --- | --- |
| `README.md` | The submission requirements |
| `technical_report.md` | The deeper write-up: architecture, evaluation, limitations |
| `challenge_description.md` | Complete Challenge description incl. deliverables 
| `LICENSE` | Apache-2.0 |
| `src/` | Your code |

## Environment

- Include instructions for running the project in your technical report.
- Use the following environment variables:
```
LLM_NAME — name and version of the model
LLM_BASE_URL — endpoint base URL
LLM_API_KEY — your API key
```

## 📦 Submission Requirements & Deliverables

The submission must:
1. follow the template repo and include all prerequisite files and definitions
2. run end-to-end when judges try to run it

### Git repo (URL)
- Create your repo from this template (**Use this template**).
- Keep the layout as it is: don't rename or move its files.
- Set the repo to PUBLIC (Settings --> Collaborators --> Manage Visibility)
- Submit the URL of YOUR Git repo.

### Technical Report (pdf)
- Update [technical_report.md](technical_report.md) in this repository with all the details for your submission.
- Upload a pdf of your technical report to the root of the repo, named as `TeamName_Report.pdf`.
- Format: pdf, max. 6 pages w/o references
- Submit the pdf of the technical report.

### Demo video (URL)
- Max. 2 min demo video of your prototype
- Add the link to the **Demo** field at the top of [technical_report.md](technical_report.md)
- Submit the URL of the video.

### Pitch deck (pdf)
- Max. 10 slides

## Getting started

The service runs on Java 21 and Spring Boot. Apertus 1.5 generates text answers
and is the default transcription model. Apertus routes greetings to brief conversational
replies and prepares English search terms only for actual insurance questions.
Lucene searches the local FOPH and myCSS index, and LangChain4j supplies the
matching passages and validates the draft.

Install Java 21 or newer and Maven. The Java application lives in `backend/`;
the Angular application lives in `frontend/`. From the repository root:

```sh
cd backend
cp .env.example .env
mvn package
java -jar target/insurance-assistant.jar ingest
```

Set `LLM_API_KEY` in `backend/.env` (relative to the repository root). If the hackathon provides a Keera URL,
set `LLM_BASE_URL` to the OpenAI-compatible base, including `/v1` when specified.
Set `LLM_NAME` to the Apertus 1.5 model ID advertised by that endpoint. The endpoint
must support image input for picture uploads, audio input when Apertus is used
for transcription, and JSON Schema response formatting on its chat completions route.

Start the API service from `backend/`:

```sh
java -jar target/insurance-assistant.jar
```

Start the Angular support widget in a second terminal from the repository root (Node.js 22.12+ or 24.x):

```sh
cd frontend
npm ci
npm start
```

Open http://127.0.0.1:4200. The development server forwards `/api` to the
Java backend on port 8080. Typed questions and reviewed voice transcripts use
the same answer endpoint. Select the language in the panel to change widget
labels, suggested questions and future replies. Existing messages are not translated.
See [frontend setup and arc42 architecture](frontend/README.md) for production
reverse-proxy requirements and microphone/privacy details.

Use the paperclip to load PDF/TXT documents, PNG/JPEG pictures (`.png`, `.jpeg`, `.jpg`), or WAV/MP3 audio (maximum 5 MiB).
The backend sends pictures to the configured Apertus endpoint to read their text.
Picture uploads require the endpoint to accept image input.
Pictures are limited to 20 megapixels. PDFs must contain extractable text and
are limited to 20 unencrypted pages. Extracted text is limited to 12,000 characters.
Use only public or fictional content without identifying data.

Transcribe the bundled Basel recording from a second terminal:

```sh
curl -fsS --data-binary @data/02_basel_frage02.wav \
  -H 'Content-Type: audio/wav' \
  http://127.0.0.1:8080/api/transcribe
```

Transcription detects the spoken language by default. If you know it, add
`?language=gsw` for Swiss German dialect, or `de`, `fr`, `it`, or `en` as a hint. For the fourth recording,
send `data/04_french_frage04.wav` to `/api/transcribe?language=fr`.

For a transcription comparison, point the backend to an existing Whisper
server that exposes the OpenAI-compatible `/audio/transcriptions` route. Example
settings in `backend/.env`:

```dotenv
STT_PROVIDER=whisper
STT_WHISPER_BASE_URL=http://127.0.0.1:8001/v1
STT_WHISPER_MODEL=whisper-1
STT_WHISPER_API_KEY=
```

Use the model ID configured on that server and leave the key blank if the server
does not require authentication. Set `STT_PROVIDER=apertus` to switch back.
Restart the backend after changing the setting. The switch applies to microphone
recordings and audio file uploads. Whisper receives `de` for a `gsw` hint.

Send a transcript or a typed question to the answer endpoint:

```sh
curl -fsS -H 'Content-Type: application/json' \
  -d '{"question":"Wie funktioniert der Selbstbehalt?","language":"de"}' \
  http://127.0.0.1:8080/api/ask
```

The response includes the answer and source links. Omit `language` to reply in
the question’s detected language, including Swiss German dialect (`gsw`).
The API also accepts an explicit language code. English is the fallback if the language
cannot be determined.

Use only public or synthetic data when using external inference. Audio goes to
the selected transcription provider. Images go to Apertus for text extraction.
The checked transcript, chat context, document text, public excerpts and draft can
go to Apertus to answer and review the question. The app does not save recordings
or conversations. Review the transcript before sending it as a question.

Re-run the `ingest` command to refresh the local index and restart the app to
load it. The index is excluded from Git. The integrated frontend uses the
HTTP endpoints documented in [the technical report](technical_report.md).

## License

All Hack Apertus projects are open-sourced. Please check our Terms & Conditions for specific licensing details (6. What you build is open source): https://hackapertus.ch/terms-and-conditions

## Support

### FAQ
💡 https://hackapertus.ch/faq

### Contact

💬 In case you have questions, join the conversation on Discord. Alternatively, send an email to “hello@hackapertus.ch”.
