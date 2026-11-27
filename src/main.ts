import "./style.css";

type Project = {
  sourceName: string;
  source: string;
  files: { name: string; content: string }[];
  starterImage: string;
};

type ToolStatus = { latex: boolean; biber: boolean };
type AttachedFile = { name: string; content: string };

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("App root element is missing.");

app.innerHTML = `
  <main class="shell">
    <header class="topbar">
      <a class="brand" href="/" aria-label="Typeset home">
        <span class="brand-mark">T</span>
        <span class="brand-name">typeset<span class="brand-dot">.</span></span>
      </a>
      <div class="topbar-center"><span class="live-dot"></span> LOCAL WORKSPACE</div>
      <div class="engine-status" id="engine-status" aria-live="polite"></div>
    </header>

    <section class="workspace">
      <aside class="sidebar">
        <div class="sidebar-label">PROJECT</div>
        <div class="project-card">
          <div class="file-icon tex-icon">T<sub>E</sub>X</div>
          <div class="project-copy">
            <strong id="project-name">Loading project…</strong>
            <span>LaTeX document</span>
          </div>
          <span class="project-menu" aria-hidden="true">···</span>
        </div>

        <div class="sidebar-label files-heading">
          <span>PROJECT FILES</span>
          <button class="icon-button" id="add-files" title="Add project files" aria-label="Add project files">+</button>
        </div>
        <div class="file-list" id="file-list"></div>
        <input id="file-input" type="file" accept=".tex,.bib,.png,.jpg,.jpeg,.pdf,.svg,.eps,.sty,.cls,.bst,.csv,.txt" multiple hidden />

        <div class="sidebar-bottom">
          <div class="compile-note">
            <span class="note-icon">i</span>
            <p>Compilation runs locally. Your source files stay on this machine.</p>
          </div>
          <a class="help-link" href="https://www.overleaf.com/learn" target="_blank" rel="noreferrer">LaTeX help <span>↗</span></a>
        </div>
      </aside>

      <section class="editor-panel">
        <div class="panel-toolbar">
          <div class="tab"><span class="tab-dot"></span><span id="tab-name"></span><span class="tab-close">×</span></div>
          <div class="editor-actions">
            <span class="autosave"><span class="save-check">✓</span> Editing locally</span>
            <button class="compile-button" id="compile-button">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 3.8v8.4L12 8 5 3.8Z" fill="currentColor"/></svg>
              <span>Compile</span><kbd>⌘ ↵</kbd>
            </button>
          </div>
        </div>
        <div class="editor-wrap">
          <div class="line-numbers" id="line-numbers" aria-hidden="true"></div>
          <textarea id="source-editor" aria-label="LaTeX source code" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea>
        </div>
        <div class="editor-footer">
          <span id="cursor-position">Ln 1, Col 1</span>
          <span id="source-stats">UTF-8&nbsp;&nbsp;·&nbsp;&nbsp;LaTeX</span>
        </div>
        <section class="log-panel" id="log-panel" aria-live="polite">
          <div class="log-title"><span class="terminal-icon">›_</span><span>COMPILER OUTPUT</span><span id="compile-time"></span></div>
          <pre id="compile-log">Ready when you are. Compile your document to see the output here.</pre>
        </section>
      </section>

      <section class="preview-panel">
        <div class="preview-toolbar">
          <div><span class="preview-title">PDF Preview</span><span class="preview-pages" id="preview-pages"></span></div>
          <div class="preview-actions">
            <button class="icon-button" id="download-button" title="Download PDF" aria-label="Download PDF" disabled>↓</button>
            <button class="icon-button" id="fullscreen-button" title="Toggle preview width" aria-label="Toggle preview width">↔</button>
          </div>
        </div>
        <div class="preview-content" id="preview-content">
          <div class="empty-preview">
            <div class="paper-placeholder">
              <div class="placeholder-line wide"></div><div class="placeholder-line medium"></div>
              <div class="placeholder-gap"></div>
              <div class="placeholder-line wide"></div><div class="placeholder-line short"></div>
              <div class="placeholder-line medium"></div><div class="placeholder-line wide"></div>
              <div class="placeholder-gap"></div>
              <div class="placeholder-line medium"></div><div class="placeholder-line wide"></div>
            </div>
            <strong>Your document, typeset.</strong>
            <span>Hit compile to see the finished PDF here.</span>
          </div>
        </div>
      </section>
    </section>
    <div class="toast" id="toast" role="status"></div>
  </main>
`;

const editor = document.querySelector<HTMLTextAreaElement>("#source-editor")!;
const fileInput = document.querySelector<HTMLInputElement>("#file-input")!;
const fileList = document.querySelector<HTMLDivElement>("#file-list")!;
const compileButton = document.querySelector<HTMLButtonElement>("#compile-button")!;
const compileLog = document.querySelector<HTMLPreElement>("#compile-log")!;
const previewContent = document.querySelector<HTMLDivElement>("#preview-content")!;
const downloadButton = document.querySelector<HTMLButtonElement>("#download-button")!;
let sourceName = "untitled.tex";
let files: AttachedFile[] = [];
let pdfUrl: string | null = null;
let starterImage: File | null = null;

function renderLineNumbers(): void {
  const count = editor.value.split("\n").length;
  document.querySelector("#line-numbers")!.textContent = Array.from(
    { length: count },
    (_, index) => String(index + 1),
  ).join("\n");
  document.querySelector("#source-stats")!.innerHTML =
    `UTF-8&nbsp;&nbsp;·&nbsp;&nbsp;LaTeX&nbsp;&nbsp;·&nbsp;&nbsp;${count} lines`;
}

function updateCursor(): void {
  const before = editor.value.slice(0, editor.selectionStart);
  const lines = before.split("\n");
  document.querySelector("#cursor-position")!.textContent =
    `Ln ${lines.length}, Col ${lines.at(-1)!.length + 1}`;
}

function renderFiles(): void {
  const items = [{ name: sourceName, kind: "tex" }, ...files.map(({ name }) => ({
    name,
    kind: name.split(".").at(-1)?.toLowerCase() ?? "file",
  }))];
  fileList.innerHTML = items.map(({ name, kind }) => `
    <div class="file-row">
      <span class="file-type ${kind === "tex" ? "tex-icon" : kind === "bib" ? "bib-icon" : "asset-icon"}">${kind === "tex" ? "T<sub>E</sub>X" : escapeHtml(kind)}</span>
      <span class="file-name" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
    </div>
  `).join("");
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]!);
}

function showToast(message: string): void {
  const toast = document.querySelector<HTMLDivElement>("#toast")!;
  toast.textContent = message;
  toast.classList.add("visible");
  window.setTimeout(() => toast.classList.remove("visible"), 3200);
}

function setEngineStatus(status: ToolStatus): void {
  const engineStatus = document.querySelector<HTMLDivElement>("#engine-status")!;
  engineStatus.innerHTML = `
    <span class="engine-chip ${status.latex ? "ready" : "missing"}"><span></span> ${status.latex ? "LaTeX ready" : "pdflatex missing"}</span>
    <span class="engine-chip ${status.biber ? "ready" : "optional"}"><span></span> ${status.biber ? "Biber ready" : "Biber not installed"}</span>
  `;
}

async function loadStarter(): Promise<void> {
  const [projectResponse, statusResponse] = await Promise.all([
    fetch("/api/project"),
    fetch("/api/status"),
  ]);
  if (statusResponse.ok) setEngineStatus(await statusResponse.json() as ToolStatus);
  if (!projectResponse.ok) {
    editor.value = "\\documentclass{article}\n\\begin{document}\nHello, LaTeX!\n\\end{document}\n";
    sourceName = "untitled.tex";
    renderLineNumbers();
    renderFiles();
    return;
  }

  const project = await projectResponse.json() as Project;
  sourceName = project.sourceName;
  editor.value = project.source;
  files = await Promise.all(project.files.map(async ({ name, content }) => ({
    name,
    content: await fileToBase64(new File([content], name, { type: "text/plain" })),
  })));
  const imageResponse = await fetch(project.starterImage);
  if (imageResponse.ok) {
    const image = await imageResponse.blob();
    starterImage = new File([image], "Navy Arabic Calligraphy Sunburst Seal.png", { type: "image/png" });
  }
  document.querySelector("#project-name")!.textContent = sourceName;
  document.querySelector("#tab-name")!.textContent = sourceName;
  renderLineNumbers();
  renderFiles();
}

async function fileToBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary);
}

async function compileDocument(): Promise<void> {
  compileButton.disabled = true;
  compileButton.classList.add("compiling");
  compileButton.querySelector("span")!.textContent = "Compiling…";
  compileLog.textContent = "Running pdflatex…";
  const start = performance.now();

  try {
    const attached = [...files];
    if (starterImage && !attached.some(({ name }) => name === starterImage!.name)) {
      attached.push({ name: starterImage.name, content: await fileToBase64(starterImage) });
    }
    const encoded = await Promise.all(attached.map(async ({ name, content }) => ({
      name,
      content: content || await fileToBase64(
        new File([new TextEncoder().encode(content)], name, { type: "text/plain" }),
      ),
    })));
    const response = await fetch("/api/compile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sourceName, source: editor.value, files: encoded }),
    });
    const result = await response.json() as { pdf?: string; log?: string; error?: string };
    const elapsed = ((performance.now() - start) / 1000).toFixed(1);
    document.querySelector("#compile-time")!.textContent = `${elapsed}s`;
    if (!response.ok || !result.pdf) {
      compileLog.textContent = [result.error ?? "Compilation failed.", result.log].filter(Boolean).join("\n\n");
      document.querySelector("#log-panel")!.classList.add("has-error");
      showToast(result.error ?? "Compilation failed");
      return;
    }

    const bytes = Uint8Array.from(atob(result.pdf), (char) => char.charCodeAt(0));
    if (pdfUrl) URL.revokeObjectURL(pdfUrl);
    pdfUrl = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    previewContent.innerHTML = `<iframe class="pdf-frame" title="Compiled PDF preview" src="${pdfUrl}#toolbar=0"></iframe>`;
    downloadButton.disabled = false;
    compileLog.textContent = result.log || "Compilation completed successfully.";
    document.querySelector("#log-panel")!.classList.remove("has-error");
    document.querySelector("#preview-pages")!.textContent = "Compiled";
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not reach the compiler.";
    compileLog.textContent = message;
    document.querySelector("#log-panel")!.classList.add("has-error");
    showToast(message);
  } finally {
    compileButton.disabled = false;
    compileButton.classList.remove("compiling");
    compileButton.querySelector("span")!.textContent = "Compile";
  }
}

editor.addEventListener("input", renderLineNumbers);
editor.addEventListener("click", updateCursor);
editor.addEventListener("keyup", updateCursor);
editor.addEventListener("scroll", () => {
  document.querySelector<HTMLDivElement>("#line-numbers")!.scrollTop = editor.scrollTop;
});

document.querySelector("#add-files")!.addEventListener("click", () => fileInput.click());
fileInput.addEventListener("change", async () => {
  const selected = Array.from(fileInput.files ?? []);
  const texFile = selected.find(({ name }) => name.toLowerCase().endsWith(".tex"));
  if (texFile) {
    starterImage = null;
    sourceName = texFile.name;
    editor.value = await texFile.text();
    document.querySelector("#project-name")!.textContent = sourceName;
    document.querySelector("#tab-name")!.textContent = sourceName;
  }
  files = await Promise.all(selected.filter((file) => file !== texFile).map(async (file) => ({
    name: file.name,
    content: await fileToBase64(file),
  })));
  renderLineNumbers();
  renderFiles();
  fileInput.value = "";
});

compileButton.addEventListener("click", () => void compileDocument());
editor.addEventListener("keydown", (event) => {
  if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
    event.preventDefault();
    void compileDocument();
  }
});
downloadButton.addEventListener("click", () => {
  if (!pdfUrl) return;
  const link = document.createElement("a");
  link.href = pdfUrl;
  link.download = `${sourceName.replace(/\.tex$/i, "")}.pdf`;
  link.click();
});
document.querySelector("#fullscreen-button")!.addEventListener("click", () => {
  document.querySelector(".workspace")!.classList.toggle("preview-wide");
});

void loadStarter().catch((error: unknown) => {
  compileLog.textContent = error instanceof Error ? error.message : "Could not load the starter project.";
});
