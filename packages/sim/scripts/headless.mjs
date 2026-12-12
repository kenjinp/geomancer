import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createInterface } from "node:readline";

const dir = await mkdtemp(join(tmpdir(), "geomancer-"));

try {
  if (process.argv[2] === "--browser-only") {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    await writeFile(join(dir, "replay.js"), Buffer.concat(chunks));
    await runBrowser(process.argv[3]);
  } else {
    const { build } = await import("esbuild");
    const checks = {
      "--scenarios": ["scenarios", "runScenarios"],
      "--surface": ["checkSurface", "checkSurface"],
      "--dynamics": ["dynamics", "checkDynamics"],
      "--matrix": ["matrix", "runMatrix"],
    };
    const selected = Object.entries(checks).filter(([flag]) => process.argv.includes(flag));
    if (selected.length + Number(process.argv.includes("--benchmark")) > 1)
      throw new Error("Select one GPU check per invocation");
    const [flag, [file, name]] = selected[0] ?? ["", ["", ""]];
    await build({
      stdin: {
        contents: file
          ? `import {run} from "./scripts/replay"; import {${name}} from "./scripts/${file}"; run(${name});`
          : 'import {run} from "./scripts/replay"; run();',
        resolveDir: process.cwd(),
      },
      bundle: true,
      loader: { ".i16": "binary" },
      define: {
        __DESKTOP__: JSON.stringify(
          process.argv.includes("--desktop") ||
            (flag === "--matrix" && !process.argv.includes("--eight")),
        ),
        __PROFILE__: JSON.stringify(process.argv.includes("--profile") || flag === "--dynamics"),
        __BENCHMARK__: JSON.stringify(process.argv.includes("--benchmark")),
      },
      outfile: join(dir, "replay.js"),
    });
    if (process.argv.includes("--wsl")) {
      // Send the bundled script over stdin. Chrome needs a Windows-local page,
      // profile and file origin, and esbuild must run on the install host.
      const runner = execFileSync("wslpath", ["-w", fileURLToPath(import.meta.url)], {
        encoding: "utf8",
      }).trim();
      execFileSync(
        "node.exe",
        [
          runner,
          "--browser-only",
          process.env.CHROME_WIN_BIN || "C:/Program Files/Google/Chrome/Application/chrome.exe",
        ],
        {
          input: await readFile(join(dir, "replay.js")),
          stdio: ["pipe", "inherit", "inherit"],
        },
      );
    } else {
      await runBrowser(process.env.CHROME_BIN || "google-chrome");
    }
  }
} finally {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 });
}

async function runBrowser(bin) {
  let child;
  let timer;
  try {
    const page = join(dir, "index.html");
    await writeFile(page, '<!doctype html><body><script src="replay.js"></script></body>');
    await new Promise((resolve, reject) => {
      let metrics = "";
      child = spawn(
        bin,
        [
          "--headless=new",
          "--no-first-run",
          "--disable-background-networking",
          "--enable-logging=stderr",
          "--user-data-dir=" + join(dir, "profile"),
          pathToFileURL(page).href,
        ],
        { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
      );
      child.on("error", reject);
      child.on("exit", (code) => reject(new Error("Browser exited early: " + code)));
      createInterface({ input: child.stderr }).on("line", (line) => {
        if (!line.includes("CONSOLE")) return;
        const part = line.match(/GEOMANCER_METRICS ([^"]+)/);
        if (part) metrics += part[1];
        const result = line.match(/GEOMANCER_RESULT (.*)/);
        if (!result) return;
        if (result[1].startsWith("PASS ")) {
          if (metrics) console.log(decodeURIComponent(metrics));
          console.error(result[1].split('"')[0]);
          resolve();
        } else reject(new Error(result[1]));
      });
      timer = setTimeout(() => reject(new Error("GPU replay timed out")), 300000);
    });
  } finally {
    clearTimeout(timer);
    if (child?.pid && child.exitCode === null && !child.signalCode) {
      await new Promise((resolve) => {
        child.once("exit", resolve);
        child.kill();
      });
    }
  }
}
