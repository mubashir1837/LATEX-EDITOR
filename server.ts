import { spawn } from "node:child_process";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join } from "node:path";

const PORT = 3001;
const ROOT = process.cwd();
const MAX_REQUEST_BYTES = 12 * 1024 * 1024;
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_LOG_BYTES = 1024 * 1024;
const MAX_LOG_RESPONSE = 60_000;
const STARTER_TEX = "Tsetlin-Med_Proposal.tex";
const STARTER_BIB = "Tsetlin-Med_Proposal.bib";
const STARTER_IMAGE_ON_DISK = "Navy Arabic Calligraphy Sunburst Seal (1).png";
const STARTER_IMAGE_IN_TEX = "Navy Arabic Calligraphy Sunburst Seal.png";

type UploadedFile = { name: string; content: string };
type CompileRequest = {
  sourceName: string;
  source: string;
  files: UploadedFile[];
};

class CompileError extends Error {
  constructor(
    message: string,
    readonly log: string,
  ) {
    super(message);
  }
}

function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
): void {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let length = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    length += buffer.length;
    if (length > MAX_REQUEST_BYTES) {
      throw new Error("Upload is too large. Keep the complete request under 12 MB.");
    }
    chunks.push(buffer);
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

function validateFilename(value: unknown): string {
  if (
    typeof value !== "string" ||
    value.length > 180 ||
    value !== basename(value) ||
    value === "." ||
    value === ".." ||
    /[\0/\\]/.test(value)
  ) {
    throw new Error("Use simple file names without folder paths.");
  }
  return value;
}

function parseCompileRequest(value: unknown): {
  sourceName: string;
  source: string;
  files: { name: string; content: Buffer }[];
} {
  if (typeof value !== "object" || value === null) {
    throw new Error("The compile request must be a JSON object.");
  }
  const data = value as Partial<CompileRequest>;
  const sourceName = validateFilename(data.sourceName);
  if (extname(sourceName).toLowerCase() !== ".tex") {
    throw new Error("The main document must have a .tex extension.");
  }
  if (typeof data.source !== "string" || Buffer.byteLength(data.source) > MAX_FILE_BYTES) {
    throw new Error("The LaTeX source is missing or larger than 8 MB.");
  }
  if (!Array.isArray(data.files) || data.files.length > 100) {
    throw new Error("Attach up to 100 project files.");
  }

  const seen = new Set([sourceName]);
  const files = data.files.map((file) => {
    if (typeof file !== "object" || file === null) {
      throw new Error("An uploaded file is invalid.");
    }
    const name = validateFilename(file.name);
    if (seen.has(name)) {
      throw new Error(`The project contains more than one file named "${name}".`);
    }
    seen.add(name);
    if (typeof file.content !== "string" || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(file.content)) {
      throw new Error(`The contents of "${name}" are invalid.`);
    }
    const content = Buffer.from(file.content, "base64");
    if (content.byteLength > MAX_FILE_BYTES) {
      throw new Error(`"${name}" is larger than 8 MB.`);
    }
    return { name, content };
  });

  return { sourceName, source: data.source, files };
}

function runCommand(
  command: string,
  args: string[],
  cwd: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, FORCE_COLOR: "0" },
    });
    const output: Buffer[] = [];
    let outputLength = 0;
    let failed = false;
    const timeout = setTimeout(() => {
      failed = true;
      child.kill("SIGKILL");
    }, 60_000);

    const collect = (chunk: Buffer): void => {
      outputLength += chunk.length;
      if (outputLength > MAX_LOG_BYTES) {
        failed = true;
        child.kill("SIGKILL");
        return;
      }
      output.push(chunk);
    };
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);
    child.on("error", (error) => {
      clearTimeout(timeout);
      const missingLatex = command === "pdflatex" &&
        (error as NodeJS.ErrnoException).code === "ENOENT";
      reject(new CompileError(
        missingLatex
          ? "pdflatex was not found. Install a LaTeX distribution and restart the app."
          : `Could not start ${command}: ${error.message}`,
        "",
      ));
    });
    child.on("close", (code) => {
      clearTimeout(timeout);
      const log = Buffer.concat(output).toString("utf8");
      if (failed) {
        reject(
          new CompileError(
            outputLength > MAX_LOG_BYTES
              ? `${command} produced too much output.`
              : `${command} exceeded the 60 second time limit.`,
            log,
          ),
        );
      } else if (code !== 0) {
        reject(new CompileError(`${command} exited with code ${code}.`, log));
      } else {
        resolve(log);
      }
    });
  });
}

function needsBiber(source: string): boolean {
  return /\\usepackage(?:\[[^\]]*\])?\{[^}]*biblatex[^}]*\}|\\addbibresource\b/.test(source);
}

async function compile(data: {
  sourceName: string;
  source: string;
  files: { name: string; content: Buffer }[];
}): Promise<{ pdf: string; log: string }> {
  const folder = await mkdtemp(join(tmpdir(), "latex-workbench-"));
  const log: string[] = [];
  try {
    await writeFile(join(folder, data.sourceName), data.source);
    for (const file of data.files) {
      await writeFile(join(folder, file.name), file.content);
    }

    if (needsBiber(data.source) && !(await probe("biber"))) {
      throw new CompileError(
        "This document uses biblatex and needs Biber. Install Biber, then restart the app.",
        "",
      );
    }

    const engineArgs = [
      "-interaction=nonstopmode",
      "-halt-on-error",
      "-file-line-error",
      "-no-shell-escape",
      "-synctex=0",
      data.sourceName,
    ];
    const jobName = basename(data.sourceName, extname(data.sourceName));
    log.push(await runCommand("pdflatex", engineArgs, folder));

    if (needsBiber(data.source)) {
      log.push(await runCommand("biber", [jobName], folder));
      log.push(await runCommand("pdflatex", engineArgs, folder));
    }
    log.push(await runCommand("pdflatex", engineArgs, folder));

    const pdf = await readFile(join(folder, `${jobName}.pdf`));
    if (pdf.byteLength > MAX_FILE_BYTES * 3) {
      throw new CompileError("The generated PDF is larger than 24 MB.", log.join("\n"));
    }
    return { pdf: pdf.toString("base64"), log: log.join("\n").slice(-MAX_LOG_RESPONSE) };
  } catch (error) {
    if (error instanceof CompileError) {
      throw new CompileError(error.message, `${log.join("\n")}\n${error.log}`.slice(-MAX_LOG_RESPONSE));
    }
    throw error;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

function probe(command: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, ["--version"], { stdio: "ignore" });
    child.once("error", () => resolve(false));
    child.once("close", (code) => resolve(code === 0));
  });
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);
  if (request.method === "GET" && url.pathname === "/api/project") {
    try {
      const [source, bibliography] = await Promise.all([
        readFile(join(ROOT, STARTER_TEX), "utf8"),
        readFile(join(ROOT, STARTER_BIB), "utf8"),
      ]);
      sendJson(response, 200, {
        sourceName: STARTER_TEX,
        source,
        files: [{ name: STARTER_BIB, content: bibliography }],
        starterImage: "/api/starter-image",
      });
    } catch {
      sendJson(response, 404, { error: "No starter LaTeX project was found." });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/starter-image") {
    try {
      const image = await readFile(join(ROOT, STARTER_IMAGE_ON_DISK));
      response.writeHead(200, {
        "content-type": "image/png",
        "content-disposition": `attachment; filename="${STARTER_IMAGE_IN_TEX}"`,
      });
      response.end(image);
    } catch {
      sendJson(response, 404, { error: "The starter image could not be found." });
    }
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/status") {
    const [latex, biber] = await Promise.all([probe("pdflatex"), probe("biber")]);
    sendJson(response, 200, { latex, biber });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/compile") {
    try {
      const data = parseCompileRequest(await readJson(request));
      const result = await compile(data);
      sendJson(response, 200, result);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Compilation failed.";
      const log = error instanceof CompileError ? error.log : "";
      sendJson(response, error instanceof CompileError ? 422 : 400, { error: message, log });
    }
    return;
  }

  sendJson(response, 404, { error: "Not found." });
}

createServer((request, response) => {
  void handle(request, response).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    if (!response.headersSent) {
      sendJson(response, 500, { error: message });
    } else {
      response.destroy();
    }
  });
}).listen(PORT, "127.0.0.1", () => {
  console.log(`LaTeX compiler API listening on http://127.0.0.1:${PORT}`);
});
