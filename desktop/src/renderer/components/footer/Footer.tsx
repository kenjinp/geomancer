import { BUILD_INFO, COMMIT_INFO } from "@constants";

export function Footer() {
  return (
    <footer className="flex flex-wrap items-center justify-center gap-x-4 text-xs text-foreground/75">
      <a
        href={`https://github.com/kenjinp/geomancer/commit/${COMMIT_INFO.hash}`}
        title={`Built ${new Date(BUILD_INFO.buildTime).toLocaleDateString()}`}
        target="_blank"
        rel="noopener noreferrer"
      >
        Build {COMMIT_INFO.shortHash}
      </a>
      <a href="https://github.com/kenjinp/geomancer" target="_blank" rel="noopener noreferrer">
        GitHub
      </a>
      <a href="https://ko-fi.com/kennywtf" target="_blank" rel="noopener noreferrer">
        Buy me a coffee
      </a>
    </footer>
  );
}
