# Parle: Phase 1 feasibility test

A French voice-exchange prototype that runs entirely in the phone's browser: Whisper tiny (speech to
text), a small language model (reply), and the iOS built-in French voice. No server, API key or account.

**Status: not yet tested on an iPhone or with the real model files.** The app flow was tested in desktop
Chromium with a tiny stand-in language model and a stubbed speech recognizer.

## Publish (GitHub Pages)
1. Create a **public** repository (Pages is free for public repositories).
2. Upload everything in this folder, including `.github/workflows/deploy.yml`, to the `main` branch.
   If the upload skips the hidden `.github` folder, use "Add file > Create new file", type that path,
   and paste the file contents.
3. Repository Settings > Pages > Source: **GitHub Actions**.
4. Wait for the run under the Actions tab, then open the address it shows.

## Test on the iPhone
1. Update iOS. WebGPU needs iOS 26 or later. Install a French voice if none is listed:
   Settings > Accessibility > Spoken Content > Voices > French.
2. Open the address in Safari, Share > **Add to Home Screen**, then open the icon.
3. On Wi-Fi, keep the app open and tap **Download and start** (about 300 to 400 MB the first time).
4. Do ten exchanges. Then tap **Check offline readiness**.
5. Turn on Airplane Mode, close the app fully, reopen it, tap **Download and start**, and do one exchange.
6. If the model passed, tap **Try ... next** and repeat.
7. Tap **Copy test report** after each model and keep the text.

If the app closes by itself, reopen it. It records which model was busy and stops choosing it.

## Models
| Choice | Download | Notes |
|---|---|---|
| LFM2.5 350M | about 255 MB | fallback; expect weak French |
| LFM2.5 1.2B | about 760 MB | middle size, added to your list |
| Qwen3 1.7B | about 1.14 GB | third-party repackage, likely too large for an iPhone tab |

LFM models use Liquid AI's LFM 1.0 licence; read it before any commercial use. Qwen3 is Apache 2.0.

## Where this differs from the brief
- There is no CPU (WebAssembly) fallback for the language model: the q4 and q8 builds of LFM2.5 350M
  failed to start on CPU (no kernel for GatherBlockQuantized). Speech recognition does run on CPU.
- Model weights are stored in the browser's private file system, not Cache Storage: writing a very large
  file to Cache Storage holds it in memory and can get the iOS tab killed. Smaller files use Cache Storage.
- The weight-loading workaround depends on internals of ONNX Runtime, so `@huggingface/transformers` is
  pinned to 4.3.2.
- Sources: huggingface/transformers.js issue 1827; microsoft/onnxruntime issues 33754 and 33793.

## Developing
`npm install`, `npm test`, `npm run build`.
