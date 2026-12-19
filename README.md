# Local Minecraft Java 26.3 / 26.4 RAG Assistant

Offline terminal assistant powered by Ollama (`ornith-1.5:9b` + `nomic-embed-text`) and zero-dependency Node.js hybrid search (vector similarity + Reciprocal Rank Fusion).

## Requirements
- Windows with [Ollama](https://ollama.com) installed and running
- [Node.js](https://nodejs.org) 18 or newer

## Quick Start
1. Unzip this folder anywhere on your PC.
2. Double-click `start.bat`.
   - Automatically pulls `ornith-1.5:9b` and `nomic-embed-text` if you do not already have them.
   - Checks `docs/` for new or edited files and updates `index.json` incrementally.
   - Opens the interactive prompt with live character-by-character terminal Markdown.
3. To skip live reasoning output for faster replies, run `start.bat nothink` from Command Prompt.

## Adding Your Own Docs
- Drop any `.md`, `.txt`, or `.json` files into `docs/` and run `start.bat` again. Unchanged files stay cached by modification time, so only new or edited files are embedded.
- Prefix high-priority reference sheets with `00\\\_` (for example `00\\\_custom\\\_notes.md`) to give them priority ranking during search.
- Run `node rag.mjs index --force` if you want to rebuild all chunks from scratch.

## Prompt Commands
- `clear` — resets rolling conversation memory
- `exit` — closes the prompt
- `Ctrl+C` — cancels an active reply without crashing (at least it should)
