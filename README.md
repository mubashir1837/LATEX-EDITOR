# Typeset — LaTeX Workbench

A local TypeScript editor for compiling LaTeX projects and previewing or downloading their PDFs.

## Run it

1. Install Node.js and a LaTeX distribution that provides `pdflatex`.
2. From this folder, run `npm install` once, then `npm run dev`.
3. Open the local URL printed by Vite (normally http://127.0.0.1:5173).

Documents using `biblatex` also need Biber installed and available on `PATH`. The starter proposal is loaded automatically. Use **+** to select a `.tex` file and its companion bibliography, images, and other resources; keep project files in the same folder when selecting them. Compilation runs locally with shell escape disabled.

Run `npm run build` to type-check and create the frontend production bundle.
