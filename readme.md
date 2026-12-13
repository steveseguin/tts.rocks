# TTS.Rocks

Turn text into speech in your browser. Choose local AI voices, clone a reference voice locally, or use a cloud provider with your own API key.

**[Open TTS.Rocks](https://tts.rocks/)**

1. Type or paste your script.
2. Open **Browse voices** and filter by language or search by name. Play samples without downloading a model, star favorites, then click **Use**.
3. Click **Generate Speech** and download the recording. Local models download on first use and are cached when browser storage is available.

To try a line before recording, highlight it and click **Preview selection**. This uses the selected local narration model and keeps the finished recording intact. Choose **Advanced** to adjust speed and pauses.

To compare two voices, choose **Browse voices** and **Compare**. Add two voices, edit the test passage (up to 500 characters), then click **Generate both**. Play the results and choose **Use** to switch voices. The editor and your last recording stay intact.

Open **Pronunciation** to tell local narration models how to read a name or phrase. Enter the exact spelling under **As written** and a spoken version under **Say as**, then save. Entries follow the script in saved projects. Captions and script downloads keep your original spelling.

For other engines, choose **Engine**, then **Voice**. The **Hear** buttons in the Voice tab select a starter voice and play its sample.

## Save projects and download files

**Recent takes** lets you replay or download up to five studio recordings (128 MB total). Reloading or closing the tab clears this history.

Open **Projects** to save a script, voice settings and optionally the completed audio in this browser. **Save project** updates the open project. **Save as new project** makes a copy. Select reference recordings and music files again when reopening a project. API keys and unfinished document sections are excluded.

Use **Save & export** to name a recording or download a ZIP with its original script, timing JSON and any VTT and SRT captions. For audio over 128 MB, download it separately and save the project with **Include the last completed audio** unchecked. Keep downloaded copies of important work in case browser storage is cleared.

## Read a document

Choose a PDF, TXT, Markdown, Word (DOCX) or ODT file using **Upload file**. Review the extracted text, select voices, then click **Generate Episode**. Use **Single voice** for narration or **Alternate narrators** to share the reading. An existing **A:/B: script** can also use two voices. The document is read as written; edit or summarize it first if you want a shorter discussion.

Files are read locally. Document mode supports up to 100,000 characters and 25 MB per file. Try Kitten TTS 2 Mini for multilingual narration or Chatterbox for a single cloned voice. Choose **Long text** for longer pasted scripts. For scanned PDFs, run OCR first; for older `.doc` files, export as DOCX or text. Review PDF reading order and any pages reported as missing text.

For individual retakes, enable **By paragraph** before generating. Separate paragraphs with a blank line. Open **Review paragraphs** to play or regenerate one part, including changes to its text. For multiple edits, click **Generate Episode** to reuse unchanged parts with matching voice settings in this tab. Long paragraphs may be split into shorter parts.

Download the complete WAV, captions (VTT or SRT), or individual sections. **Stop** keeps completed sections in the current tab; **Generate Episode** resumes if the text and voice settings are unchanged. Keep the tab open until downloads are saved. Add music to the exported episode in your audio or video editor.

## Edit text locally

Choose **Local AI** to fix spelling and grammar or summarize a short passage. Select text first to edit just that passage (up to 3,000 characters). Review the editable draft, then choose **Use this text**.

Qwen3-0.6B uses Apache-2.0 and runs on your device with WebGPU. First use downloads about 0.6–1 GB from Hugging Face into the browser cache; no API key or server is needed. Check names, numbers and meaning before applying a draft. **Model & download** lets you clear its cached files.

## Choose an engine

| Engine | Runs in | Best fit |
| --- | --- | --- |
| Kokoro | Browser CPU or WebGPU | 41 voices in English, French, Hindi, Italian, Portuguese and Spanish, plus eight English blends |
| Kitten TTS 2 Mini | Browser CPU or WebGPU | 113 voices across 15 languages, about 85 MB |
| Kitten TTS 2 Pico | Browser CPU | Eight languages, about 10 MB per language |
| Paradee | Browser CPU | One 8.5 MB model for English, French, Hindi and Spanish |
| sanoTTS | Browser CPU | Small downloads per voice, including Heart Nano for English |
| MeloTTS | Browser CPU or WebGPU | Japanese, Korean and Mandarin, about 171 MB per language |
| Phonon 31M | Browser CPU | Streaming English speech with US, UK and character voices |
| mesm-tts | Browser CPU | Ten streaming English voices |
| Nano Edge | Browser CPU | Compact English model with 28 Kokoro voice choices |
| Kale Nano / Tiny | Browser CPU | Ten English voices. Tiny adds contextual pronunciation |
| Chatterbox | Browser CPU or WebGPU | Expressive English speech and reference-voice cloning; roughly 1.5 GB download |
| Kitten 0.8 | Browser CPU | Eight English voices; Nano (25 MB), Micro (41 MB), or Mini (80 MB) |
| Supertonic 3 | Browser CPU or WebGPU | Ten voices, 31 languages, adjustable generation steps |
| Pocket TTS | Browser CPU | Built-in voices and local reference-voice cloning; six language bundles |
| MusicGen Small | Browser CPU | Short instrumental clips; non-commercial model, roughly 660 MB download |
| Piper | Browser CPU | Bundled US and UK English voices, plus 35 downloadable voices under **Piper language packs** |
| eSpeak | Browser CPU | Lightweight multilingual synthesized speech |
| Kitten 0.1 | Browser CPU | Original Kitten model and voices |
| Browser Native | Browser/operating system | Immediate speech; no model download or audio export |
| ElevenLabs | Provider API | Flash v2.5, expressive v3/v4, and account voices |
| OpenAI | Provider API | GPT Realtime 2.1 mini, GPT-4o mini TTS, TTS-1 and TTS-1 HD |
| Google Cloud | Provider API | Standard, WaveNet, Neural2, Studio and available account voices |

Kokoro's automatic mode uses Q8 on CPU and selects FP16 or FP32 for your GPU. If the GPU fails during generation in automatic mode, the unfinished section retries on CPU. Supertonic defaults to CPU in automatic mode. Sizes exclude runtime and voice files.

Kokoro blends such as **Heart + Bella blend** mix the two named voices equally. The original voices remain available. Kokoro model and voice assets use Apache-2.0; Chatterbox model and default reference use MIT.

Choose **Chatterbox** for expression controls or to match a reference voice. It needs a desktop with room for the larger model; preparation and CPU generation can take several minutes. Try **WebGPU** for faster generation. Choose Subtle, Natural, Expressive or Dramatic under **Advanced > Expression**, and adjust playback speed in the player.

Choose **Advanced > Start playback > As audio arrives** to hear the first chunk while the rest is generated. This is selected for new users; saved playback preferences are preserved. Slower devices may pause between chunks. Choose complete-recording playback for uninterrupted listening. The download contains every generated chunk.

The display in **Advanced** reports the actual CPU or GPU after the model loads and updates generation speed as chunks finish. **2x real time** means ten seconds of audio generated in five seconds. This rate excludes model loading and added pauses; the first-chunk time includes loading. Playback has a short silent lead-in to give the audio output time to start; exported audio and caption timestamps are unchanged.

During early playback, use the live pause/resume and volume controls. Generation continues while playback is paused. To remove a local engine's cached downloads, select it and use **Advanced > Clear downloads for this engine**; it downloads again on next use.

In **Advanced**, choose **Mobile / low latency** for Kitten Nano and early playback, or **Quality narration** for Kokoro. **Advanced > Download / prepare model** loads the selected voice and warms up supported GPUs before recording. Keep the tab open to reuse the loaded model. **Check this device** reports WebGPU and FP16 availability; Advanced also offers lower-power and performance GPU preferences. The browser decides which hardware is available.

## Generate narration with an AI assistant

Open **Use with an AI assistant** to copy Markdown instructions, your current voice settings, or JavaScript and CLI examples into your coding agent. Agents can navigate the labelled controls or call `window.ttsRocks` inside the page.

The [CLI helper](tts-rocks.mjs) uses headless Chromium to save WAV audio, VTT captions and JSON timing metadata, including named batches for video narration. Use the live website or a local copy with `--local`. Run `node tts-rocks.mjs --local --voices --engine kittenmini` to find a voice ID. See the [automation guide](automation.md#run-locally-from-a-clone-or-zip) for Windows, macOS and Linux setup.

## Clone a voice locally

Select **Chatterbox** for English expression controls, or **Pocket TTS** for a smaller model with English, French, German, Italian, Portuguese and Spanish bundles. Upload a clear recording of your voice or one you have permission to use. A 5-10 second sample works well; the first 10 seconds are used. Leave the reference empty to use a built-in voice.

The reference is encoded in a browser worker and is not uploaded. To reuse it after closing the page, expand **Save or reuse a reference voice**, give it a name and choose **Save reference on this device**. Select it from **Saved reference** and click **Use reference** on your next visit. **Delete saved reference** removes the stored copy; clearing site data also removes it. Pocket English needs approximately 125 MB of model downloads, plus approximately 21 MB for the cloning encoder. Other language bundles can be larger. Chatterbox downloads approximately 1.5 GB, including its cloning encoder. Use a desktop browser if your device runs out of memory.

The same reference is reused for subsequent recordings. **Clear reference** removes the selected file and releases its encoded voice from memory.

## Make a two-speaker podcast

Choose **Two speakers (A:/B:)** under Text Input. Use Kokoro, Kitten 2 Mini or Pico, Kitten 0.8, Supertonic, Paradee, Phonon, Nano Edge or either Kale model. Select Speaker A in the main Voice selector and Speaker B in the podcast controls. Write each turn with a label:

```text
A: Welcome to our show. What are we talking about today?
B: How to make a podcast entirely in the browser.
A: Let's get started.
```

Set the pause between speakers, generate, then download the complete WAV and speaker captions (`.vtt` or `.srt`). Captions follow speaker turns. Labels are not spoken.

Expand **Music bed and intro / outro** to add a local track or the last MusicGen clip generated in this page. The music loops with fades and becomes quieter under speech. Music beds use complete-recording playback, and captions include the intro offset. Files remain local and must be selected again after reloading the page.

## Create an instrumental clip

Choose **MusicGen**, describe the instruments, mood and rhythm, and select a 3–15 second clip. Generation runs locally on CPU and can take minutes; use a desktop with room for the model. Download the WAV or select it as a podcast music bed.

MusicGen uses **CC BY-NC 4.0 (non-commercial)** model weights. Review the [model license](https://huggingface.co/Xenova/musicgen-small) before choosing it for a project. For lyric-based songs and larger local music models, see [ACE-Step 1.5](https://github.com/ace-step/ACE-Step-1.5), which runs in a separate native installation.

## Cloud voices and translation

For ElevenLabs, OpenAI Speech or Google Cloud, enter your own API key. Requests go directly from your browser to that provider. Keys are saved in this browser's local storage. Use a private browser profile. Provider charges and account limits apply.

[OpenAI retires TTS-1, TTS-1 HD and GPT-4o mini TTS on January 6, 2027](https://developers.openai.com/api/docs/deprecations). Switch to [OpenAI Realtime](#openai-realtime) or choose **Kokoro** or **Kitten 0.8** for local speech.

**Load my available voices** retrieves current ElevenLabs or Google voices, including voices available to your account. For GPT-4o mini TTS, add a direction such as "warm, calm narration" in the Voice tab. Older OpenAI models use their own supported voice list.

Voice choices are remembered per engine and language. Loaded account voice lists stay available while switching engines in the same page session.

GPT-4o mini TTS offers warm, calm, upbeat and newsreader direction presets. Edit the direction to suit your script. Local speech engines use their own voice and speed controls.

Eleven v4 accepts up to 2000 characters per recording here. Use the player's speed control for Eleven v3/v4; their synthesis speed controls are unavailable. Choose Flash v2.5 or another existing model for Caption.Ninja links.

On compatible desktop Chrome installations, the text toolbar offers local summarization, language detection, rewriting and translation. Choose the target language in **Voice**, then use **Translate**. Browser language models may need an initial download. Review edited text before generating speech.

## Run your own copy

Install Node.js 22.12 or newer. Clone the repository, or download and extract the [source ZIP](https://github.com/steveseguin/tts.rocks/archive/refs/heads/main.zip). No build or npm installation is needed to open the local studio:

```sh
git clone https://github.com/steveseguin/tts.rocks.git
cd tts.rocks
node local-server.mjs
```

Open `http://127.0.0.1:8844/`. The server listens only on this computer; stop it with Ctrl+C. Use `--port 8845` to choose another port. You can also serve the folder with your own HTTPS or localhost server. Use a current browser with WebAssembly and Web Workers. WebGPU requires a compatible browser, graphics driver and secure context. Models download from Hugging Face. Some engines also load runtime files from jsDelivr. Arabic sanoTTS downloads pronunciation data from GitHub. Local synthesis keeps your text and reference audio on your device; the source ZIP does not bundle model weights or guarantee offline use.

For command-line generation, run `npm run setup:cli` once in the extracted folder, create `narration.txt`, then run:

```sh
node tts-rocks.mjs --local --input narration.txt --output narration.wav
```

Local mode starts and stops its server automatically. See the [automation guide](automation.md) for voice selection, batches and JSON requests.

If your browser cannot preview audio, download the recording and play it in another app. Reference cloning requires a browser that can decode audio locally.

For the optional Vite workflow, use Node.js 22.12 or newer:

```sh
npm install
npm run dev
npm run build
npm run preview
```

The build writes a static site to `build/`, including the standalone TTS library and its assets. Serve the whole output folder.

## Caption.Ninja and embedding

Expand **Use with Caption.Ninja** to create speech-input, manual-input and output links for one room. For existing overlays, use an original English Kokoro voice, bundled Piper, eSpeak, legacy Kitten, browser speech or a cloud engine. Generated cloud-provider links include API keys: share them only with trusted recipients.

For a simple browser-speech integration:

```html
<script src="https://tts.rocks/tts.js"></script>
<button onclick="TTS.TTSProvider = 'system'; TTS.speak('Hello from TTS.Rocks', true)">
  Speak
</button>
```

The `tts.js` library and the studio UI are separate entry points. Embed the complete studio with an iframe when you need its model controls, cloning and waveform player.

### OpenAI Realtime

**On your computer**, set `OPENAI_API_KEY` in your terminal environment and start your [local copy](#run-your-own-copy) with this command.

```sh
node local-server.mjs --openai
```

Open [local Studio](http://127.0.0.1:8844/) and choose **OpenAI**. The local server keeps your API key and gets a fresh session when you generate speech. OpenAI usage charges apply. Stop the server with Ctrl+C.

For Caption.Ninja, choose **Use current TTS settings > Open Realtime speaker**. Check the room and click **Start TTS** to read new messages. **Stop TTS** stops playback and clears the queue.

**On the public site**, choose **OpenAI**, then **Voice > Speech model > GPT Realtime 2.1 mini**. Paste a [short-lived client secret](https://developers.openai.com/api/reference/resources/realtime/subresources/client_secrets/methods/create/) into **Realtime client secret**. Only the current tab uses it. Keep it private and replace it when it expires.

To get a 10-minute secret on a trusted computer with Node.js 18 or later and `OPENAI_API_KEY` set in the environment, run this command locally. Copy only the `ek_` value.

```sh
node -e "fetch('https://api.openai.com/v1/realtime/client_secrets',{method:'POST',headers:{Authorization:'Bearer '+process.env.OPENAI_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({session:{type:'realtime',model:'gpt-realtime-2.1-mini'}})}).then(r=>r.json()).then(r=>console.log(r.value || 'Check your OpenAI API key and Realtime access.'))"
```

For the **Caption.Ninja** speaker link, open the TTS bridge and enter a client secret in that tab too. For unattended playback, use a session provider.

### OpenAI Realtime for embeds

To keep using OpenAI with saved Speech presets or overlay links, have your server issue a [short-lived Realtime client secret](https://developers.openai.com/api/docs/guides/realtime-websocket) for `gpt-realtime-2.1-mini`. Keep the standard API key on your server. Connect the page to your own session provider after the library loads and before configuring the overlay.

```js
import { createRealtimeSpeechProvider } from './realtime-socket.mjs';

const provider = createRealtimeSpeechProvider(async ({ model, signal }) => {
    const response = await fetch('/speech-session', {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model })
    });
    if (!response.ok) throw new Error('Could not start speech');
    return response.json(); // The fresh client secret with value and expires_at
});
window.TTS.openAIRealtimePort = provider; // Overlay
if (window.ttsApp) window.ttsApp.openAIRealtimePort = provider; // Studio
```

Install the provider on each page that plays speech. The example `/speech-session` route belongs to your server. The static site does not include it. Realtime replaces official OpenAI Speech requests for the three models above and the March and December 2025 GPT-4o mini TTS snapshots. It keeps custom Speech endpoints on HTTP. Nova uses Coral, Onyx uses Cedar and Fable uses Ballad. Speed is limited to 1.5x. Studio exports a 24 kHz mono WAV with one caption for the passage.

## More voice model projects

These projects offer native runtimes, hosted demos or community browser ports. Use their linked setup instructions; they are not additional engines in the TTS.Rocks selector.

- [Chatterbox](https://github.com/resemble-ai/chatterbox): Nano, Turbo and multilingual models, cloning and expressive speech. [Community ONNX exports](https://huggingface.co/onnx-community/chatterbox-ONNX) offer a separate browser integration path.
- [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS): multilingual cloning, custom voices and voice design, with native model runtimes.
- [NeuTTS](https://github.com/neuphonic/neutts): Air and Nano cloning models, plus 2E expression controls. Choose the appropriate language, codec and model license.

## Licenses and support

TTS.Rocks application code is MIT-licensed. Third-party code, model weights and voice assets retain their own licenses. Disclose AI-generated speech when using Supertonic 3 under BigScience Open RAIL-M. Check the selected Piper or Pocket voice for its attribution terms. See [neural component notices](thirdparty/neural/NOTICE) and each bundled library's license before redistributing assets.

[Report an issue](https://github.com/steveseguin/tts.rocks/issues). Created by [Steve Seguin](https://github.com/steveseguin).
